from __future__ import annotations

import threading
import time
from typing import Any

from backend.app.capabilities.integrity import DeployedToolPackage, PackageIntegrityError
from backend.app.capabilities.runtime_store import SlotNotFoundError, SqliteRuntimeStore
from backend.app.connectors.models import ConnectorResponse, OperationalConnectorBinding
from backend.app.connectors.ports import CustomerConnectorPort

from .auth import RuntimeAuthContext
from .cache import PartitionedReadCache, build_partition_cache_key
from .config import RuntimePolicyConfig
from .content_guard import UntrustedDataGuard
from .contracts import enforce_payload_bounds, project_and_validate_output, validate_input_arguments
from .errors import RuntimeErrorException, SemanticRuntimeError, make_tool_unavailable_error
from .guards import MultiScopeRateLimiter, TraceLoopGuard, canonical_args_hash
from .ports import ToolExecutorPort
from .subprocess_executor import SubprocessToolExecutor


class GovernedMCPRuntime:
    """Transport-neutral governed MCP runtime supporting discovery, isolated execution, lifecycle, and audit."""

    def __init__(
        self,
        *,
        store: SqliteRuntimeStore,
        connector: CustomerConnectorPort,
        config: RuntimePolicyConfig | None = None,
        executor: ToolExecutorPort | None = None,
        cache: PartitionedReadCache | None = None,
        rate_limiter: MultiScopeRateLimiter | None = None,
        loop_guard: TraceLoopGuard | None = None,
        content_guard: UntrustedDataGuard | None = None,
    ) -> None:
        self.store = store
        self.connector = connector
        self.config = config or RuntimePolicyConfig()
        self.executor = executor or SubprocessToolExecutor()
        self.cache = cache or PartitionedReadCache(max_entries=self.config.cache_max_entries)
        self.rate_limiter = rate_limiter or MultiScopeRateLimiter()
        self.loop_guard = loop_guard or TraceLoopGuard()
        self.content_guard = content_guard or UntrustedDataGuard()

    def _emit_audit(
        self,
        *,
        auth: RuntimeAuthContext,
        action: str,
        outcome: str,
        tool_name: str = "",
        tool_version: str = "",
        source: str = "",
        latency_ms: float | None = None,
        payload_bytes: int | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "customer_id": auth.customer_id,
                "product_id": auth.product_id,
                "environment": auth.environment,
                "actor_id": auth.actor_id,
                "agent_id": auth.agent_id,
                "action": action,
                "tool_name": tool_name,
                "tool_version": tool_version,
                "outcome": outcome,
                "source": source,
                "latency_ms": round(latency_ms, 3) if latency_ms is not None else None,
                "payload_bytes": payload_bytes,
                "metadata": metadata or {},
            }
        )

    def health(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "runtime_id": self.config.runtime_id,
            "control_plane_dependency": False,
        }

    def list_tools(self, auth: RuntimeAuthContext) -> list[dict[str, Any]]:
        started = time.monotonic()
        try:
            packages = self.store.discover_active_tools(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                permissions=auth.permissions,
            )
        except PackageIntegrityError as exc:
            self._emit_audit(
                auth=auth,
                action="discover",
                outcome="integrity_violation",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"reason": str(exc)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="integrity_violation",
                    retryable=False,
                    safe_message="Deployed tool failed integrity verification during discovery.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc

        descriptors: list[dict[str, Any]] = []
        metadata_signals: dict[str, list[str]] = {}
        for pkg in packages:
            desc = pkg.to_descriptor(
                default_max_items=self.config.default_max_items,
                default_max_payload_bytes=self.config.default_max_payload_bytes,
                default_timeout_seconds=self.config.tool_timeout_seconds,
                default_cache_ttl=self.config.cache_ttl_seconds,
            )
            signals = self.content_guard.scan_text(desc["description"])
            if signals:
                metadata_signals[pkg.name] = signals
            descriptors.append(desc)

        self._emit_audit(
            auth=auth,
            action="discover",
            outcome="allowed",
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "tool_count": len(descriptors),
                "tool_names": [d["name"] for d in descriptors],
                "metadata_injection_signals": metadata_signals,
            },
        )
        return descriptors

    def _resolve_binding_for_method(
        self,
        *,
        auth: RuntimeAuthContext,
        package: DeployedToolPackage,
        method_name: str,
    ) -> OperationalConnectorBinding:
        candidate_interfaces: list[str] = []
        for ds in package.data_sources:
            for key in ("interface", "interface_name", "name", "id"):
                val = str(ds.get(key, "")).strip()
                if val and val not in candidate_interfaces:
                    candidate_interfaces.append(val)

        fallback_binding: OperationalConnectorBinding | None = None
        for iface in candidate_interfaces:
            binding = self.store.get_connector_binding(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                interface_name=iface,
            )
            if binding is None:
                continue
            if method_name in binding.allowed_methods:
                return binding
            if fallback_binding is None:
                fallback_binding = binding

        if fallback_binding is not None:
            return fallback_binding

        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="connector_error",
                retryable=False,
                safe_message="No approved operational connector binding is configured for this capability.",
                trace_id=auth.trace_id,
            ),
            internal_reason=f"missing_connector_binding:{package.name}:{method_name}",
        )

    def _enforce_rate_limit(self, scope_key: str, *, limit_rpm: int, trace_id: str, label: str) -> None:
        retry_after = self.rate_limiter.check_and_consume(scope_key, limit_rpm=limit_rpm)
        if retry_after is not None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="rate_limited",
                    retryable=True,
                    safe_message=f"Rate limit exceeded for {label}; retry after cooldown.",
                    trace_id=trace_id,
                    retry_after_seconds=retry_after,
                    hint={"scope": label, "retry_after_seconds": round(retry_after, 3)},
                ),
                internal_reason=f"rate_limited:{label}:{scope_key}",
            )

    def call_tool(
        self,
        auth: RuntimeAuthContext,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        timeout_seconds: float | None = None,
        cancel_event: threading.Event | None = None,
    ) -> dict[str, Any]:
        started = time.monotonic()
        tool_version = ""
        connector_target = ""
        args_hash = ""
        pkg: DeployedToolPackage | None = None

        try:
            # 1. Snapshot active verified package strictly within caller scope
            try:
                pkg = self.store.get_active_package(
                    customer_id=auth.customer_id,
                    product_id=auth.product_id,
                    environment=auth.environment,
                    tool_name=tool_name,
                )
            except PackageIntegrityError as exc:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="integrity_violation",
                        retryable=False,
                        safe_message="Active tool package failed cryptographic integrity verification.",
                        trace_id=auth.trace_id,
                    ),
                    internal_reason=f"active_package_tampered:{exc}",
                ) from exc

            if pkg is None:
                raise make_tool_unavailable_error(
                    auth.trace_id,
                    internal_reason=f"tool_not_active_in_scope:{tool_name}",
                )

            tool_version = pkg.version

            # 2. Enforce least-privilege caller permissions (indistinguishable from unavailable tool)
            if not set(pkg.permissions).issubset(auth.permissions):
                raise make_tool_unavailable_error(
                    auth.trace_id,
                    internal_reason=f"missing_tool_permissions:{tool_name}",
                )

            # 3. Validate input arguments strictly BEFORE touching connectors or subprocess (FR-009)
            validated_args = validate_input_arguments(
                arguments,
                pkg.manifest["input_schema"],
                trace_id=auth.trace_id,
            )
            args_hash = canonical_args_hash(validated_args)

            # 4. Enforce per-trace invocation & repeated-failure loop guard (FR-008)
            self.loop_guard.check_and_consume_call(
                trace_id=auth.trace_id,
                tool_name=pkg.name,
                args_hash=args_hash,
                max_calls_per_trace=self.config.max_calls_per_trace,
                max_identical_failures=self.config.max_identical_failures,
            )

            # 5. Enforce caller/session & customer+tool rate limits (FR-013)
            caller_scope = f"caller:{auth.customer_id}:{auth.actor_id}:{auth.session_id or auth.trace_id}"
            self._enforce_rate_limit(
                caller_scope,
                limit_rpm=self.config.caller_rate_limit_rpm,
                trace_id=auth.trace_id,
                label="caller",
            )
            cust_tool_scope = f"tool:{auth.customer_id}:{auth.product_id}:{auth.environment}:{pkg.name}"
            self._enforce_rate_limit(
                cust_tool_scope,
                limit_rpm=self.config.customer_tool_rate_limit_rpm,
                trace_id=auth.trace_id,
                label="customer_tool",
            )

            # 6. Check strictly partitioned opt-in read cache (FR-014)
            cache_enabled, pkg_cache_ttl = pkg.effective_cache_policy(default_ttl=self.config.cache_ttl_seconds)
            cache_key = build_partition_cache_key(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                permissions=auth.permissions,
                tool_name=pkg.name,
                tool_version=pkg.version,
                arguments=validated_args,
            )
            if cache_enabled:
                cached = self.cache.get(cache_key)
                if cached is not None:
                    latency_ms = (time.monotonic() - started) * 1000.0
                    self.loop_guard.record_success(
                        trace_id=auth.trace_id, tool_name=pkg.name, args_hash=args_hash
                    )
                    self._emit_audit(
                        auth=auth,
                        action="invoke",
                        outcome="allowed",
                        tool_name=pkg.name,
                        tool_version=pkg.version,
                        source="cache",
                        latency_ms=latency_ms,
                        payload_bytes=int(cached["payload_bytes"]),
                        metadata={
                            "cache_hit": True,
                            "injection_signals_detected": list(cached.get("injection_signals_detected", [])),
                        },
                    )
                    return {
                        "status": "ok",
                        "tool_name": pkg.name,
                        "tool_version": pkg.version,
                        "trace_id": auth.trace_id,
                        "content_trust": "untrusted_external_data",
                        "source": "cache",
                        "cache_hit": True,
                        "latency_ms": round(latency_ms, 3),
                        "payload_bytes": int(cached["payload_bytes"]),
                        "injection_signals_detected": list(cached.get("injection_signals_detected", [])),
                        "data": cached["data"],
                        "framed_text": cached["framed_text"],
                    }

            # 7. Execute inside isolated clean-environment subprocess with host-mediated connector RPC
            effective_timeout = min(
                float(timeout_seconds) if timeout_seconds is not None else self.config.tool_timeout_seconds,
                pkg.effective_timeout_seconds(default=self.config.tool_timeout_seconds),
                self.config.tool_timeout_seconds,
            )
            any_no_store = False
            observed_total_available: int | None = None

            def _dispatch_connector(method_name: str, call_kwargs: dict[str, Any], remaining: float) -> Any:
                nonlocal any_no_store, observed_total_available, connector_target
                assert pkg is not None
                binding = self._resolve_binding_for_method(
                    auth=auth,
                    package=pkg,
                    method_name=method_name,
                )
                connector_target = binding.binding_id
                conn_scope = f"conn:{auth.customer_id}:{auth.product_id}:{auth.environment}:{binding.binding_id}"
                self._enforce_rate_limit(
                    conn_scope,
                    limit_rpm=min(binding.rate_limit_rpm, self.config.connector_rate_limit_rpm),
                    trace_id=auth.trace_id,
                    label="connector",
                )
                resp: ConnectorResponse = self.connector.invoke_method(
                    binding=binding,
                    method_name=method_name,
                    kwargs=call_kwargs,
                    timeout_seconds=min(remaining, binding.timeout_seconds),
                    trace_id=auth.trace_id,
                    cancel_event=cancel_event,
                )
                if resp.no_store:
                    any_no_store = True
                if resp.total_available is not None:
                    observed_total_available = (
                        resp.total_available
                        if observed_total_available is None
                        else max(observed_total_available, resp.total_available)
                    )
                return resp.data

            raw_output = self.executor.execute(
                package=pkg,
                auth_context=auth,
                arguments=validated_args,
                connector_dispatch=_dispatch_connector,
                timeout_seconds=effective_timeout,
                cancel_event=cancel_event,
            )

            # 8. Project output to declared contract & enforce non-truncating size bounds (FR-010)
            projected = project_and_validate_output(
                raw_output,
                pkg.manifest["output_schema"],
                trace_id=auth.trace_id,
            )
            payload_bytes = enforce_payload_bounds(
                projected_output=projected,
                arguments=validated_args,
                max_items=pkg.effective_max_items(default=self.config.default_max_items),
                max_payload_bytes=pkg.effective_max_payload_bytes(default=self.config.default_max_payload_bytes),
                total_available=observed_total_available,
                trace_id=auth.trace_id,
            )

            # 9. Redact secrets/PII, detect indirect prompt injection & frame untrusted output (FR-012)
            safe_data, injection_signals, framed_text, secrets_redacted = self.content_guard.sanitize_and_frame(
                tool_name=pkg.name,
                tool_version=pkg.version,
                payload=projected,
            )

            # 10. Populate partitioned read cache only when explicitly opted-in, read_only, and cacheable
            if cache_enabled and not any_no_store:
                self.cache.put(
                    cache_key,
                    {
                        "data": safe_data,
                        "framed_text": framed_text,
                        "payload_bytes": payload_bytes,
                        "injection_signals_detected": injection_signals,
                    },
                    ttl_seconds=min(pkg_cache_ttl, self.config.cache_ttl_seconds),
                    payload_bytes=payload_bytes,
                )

            latency_ms = (time.monotonic() - started) * 1000.0
            self.loop_guard.record_success(trace_id=auth.trace_id, tool_name=pkg.name, args_hash=args_hash)
            self._emit_audit(
                auth=auth,
                action="invoke",
                outcome="allowed",
                tool_name=pkg.name,
                tool_version=pkg.version,
                source="connector",
                latency_ms=latency_ms,
                payload_bytes=payload_bytes,
                metadata={
                    "cache_hit": False,
                    "connector_target": connector_target,
                    "no_store": any_no_store,
                    "secrets_redacted": secrets_redacted,
                    "injection_signals_detected": injection_signals,
                    "arguments": validated_args,
                },
            )
            return {
                "status": "ok",
                "tool_name": pkg.name,
                "tool_version": pkg.version,
                "trace_id": auth.trace_id,
                "content_trust": "untrusted_external_data",
                "source": "connector",
                "cache_hit": False,
                "latency_ms": round(latency_ms, 3),
                "payload_bytes": payload_bytes,
                "injection_signals_detected": injection_signals,
                "data": safe_data,
                "framed_text": framed_text,
            }

        except RuntimeErrorException as exc:
            latency_ms = (time.monotonic() - started) * 1000.0
            if args_hash and exc.error.category != "quota_exceeded":
                self.loop_guard.record_failure(trace_id=auth.trace_id, tool_name=tool_name, args_hash=args_hash)
            outcome_map = {
                "cancelled": "cancelled",
                "timeout": "timeout",
                "permission_denied": "denied",
                "tool_unavailable": "denied",
                "egress_blocked": "denied",
                "integrity_violation": "integrity_violation",
            }
            self._emit_audit(
                auth=auth,
                action="invoke",
                outcome=outcome_map.get(exc.error.category, "error"),
                tool_name=tool_name,
                tool_version=tool_version,
                source="connector" if connector_target else "",
                latency_ms=latency_ms,
                metadata={
                    "error_category": exc.error.category,
                    "retryable": exc.error.retryable,
                    "internal_reason": exc.internal_reason,
                    "connector_target": connector_target,
                    "arguments": arguments if isinstance(arguments, dict) else {},
                },
            )
            raise

    def _require_lifecycle_role(self, auth: RuntimeAuthContext, *, action: str, tool_name: str) -> None:
        if not auth.has_lifecycle_operator_role():
            self._emit_audit(
                auth=auth,
                action=action,
                outcome="denied",
                tool_name=tool_name,
                metadata={"reason": "missing_lifecycle_operator_role", "roles": sorted(auth.roles)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Lifecycle control requires runtime_operator or approver role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="missing_lifecycle_operator_role",
            )

    def activate_deployment(
        self,
        auth: RuntimeAuthContext,
        package_payload: dict[str, Any],
        *,
        reason: str = "Activated verified tool package.",
    ) -> dict[str, Any]:
        started = time.monotonic()
        tool_name = str(package_payload.get("name", "")) if isinstance(package_payload, dict) else ""
        self._require_lifecycle_role(auth, action="activate", tool_name=tool_name)

        try:
            package = DeployedToolPackage.from_dict(package_payload)
        except PackageIntegrityError as exc:
            self._emit_audit(
                auth=auth,
                action="activate",
                outcome="integrity_violation",
                tool_name=tool_name,
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"reason": str(exc)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="integrity_violation",
                    retryable=False,
                    safe_message="Tool package failed structural or integrity verification.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc

        if (
            package.customer_id != auth.customer_id
            or package.product_id != auth.product_id
            or package.environment != auth.environment
        ):
            self._emit_audit(
                auth=auth,
                action="activate",
                outcome="denied",
                tool_name=package.name,
                tool_version=package.version,
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"reason": "cross_scope_activation_denied"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Operator scope does not match target package customer/product/environment.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="cross_scope_activation_denied",
            )

        try:
            result = self.store.activate_package(
                package,
                actor_id=auth.actor_id,
                actor_roles=tuple(sorted(auth.roles)),
                trace_id=auth.trace_id,
                reason=reason,
            )
        except PackageIntegrityError as exc:
            self._emit_audit(
                auth=auth,
                action="activate",
                outcome="integrity_violation",
                tool_name=package.name,
                tool_version=package.version,
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"reason": str(exc)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="integrity_violation",
                    retryable=False,
                    safe_message="Tool package failed cryptographic digest or human approval verification.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc

        purged = self.cache.invalidate_slot(auth.customer_id, auth.product_id, auth.environment, package.name)
        self._emit_audit(
            auth=auth,
            action="activate",
            outcome="activated",
            tool_name=package.name,
            tool_version=package.version,
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "previous_version": result["previous_version"],
                "package_digest": package.package_digest,
                "cache_entries_purged": purged,
                "reason": reason,
            },
        )
        return result

    def revoke_deployment(
        self,
        auth: RuntimeAuthContext,
        tool_name: str,
        *,
        reason: str,
    ) -> dict[str, Any]:
        started = time.monotonic()
        self._require_lifecycle_role(auth, action="revoke", tool_name=tool_name)
        try:
            result = self.store.revoke_tool(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                tool_name=tool_name,
                actor_id=auth.actor_id,
                actor_roles=tuple(sorted(auth.roles)),
                trace_id=auth.trace_id,
                reason=reason,
            )
        except SlotNotFoundError as exc:
            raise make_tool_unavailable_error(auth.trace_id, internal_reason=str(exc)) from exc

        purged = self.cache.invalidate_slot(auth.customer_id, auth.product_id, auth.environment, tool_name)
        self._emit_audit(
            auth=auth,
            action="revoke",
            outcome="revoked",
            tool_name=tool_name,
            tool_version=str(result.get("previous_version") or ""),
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"cache_entries_purged": purged, "reason": reason},
        )
        return result

    def deprecate_deployment(
        self,
        auth: RuntimeAuthContext,
        tool_name: str,
        *,
        reason: str,
    ) -> dict[str, Any]:
        started = time.monotonic()
        self._require_lifecycle_role(auth, action="deprecate", tool_name=tool_name)
        try:
            result = self.store.deprecate_tool(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                tool_name=tool_name,
                actor_id=auth.actor_id,
                actor_roles=tuple(sorted(auth.roles)),
                trace_id=auth.trace_id,
                reason=reason,
            )
        except SlotNotFoundError as exc:
            raise make_tool_unavailable_error(auth.trace_id, internal_reason=str(exc)) from exc

        purged = self.cache.invalidate_slot(auth.customer_id, auth.product_id, auth.environment, tool_name)
        self._emit_audit(
            auth=auth,
            action="deprecate",
            outcome="deprecated",
            tool_name=tool_name,
            tool_version=str(result.get("previous_version") or ""),
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"cache_entries_purged": purged, "reason": reason},
        )
        return result

    def rollback_deployment(
        self,
        auth: RuntimeAuthContext,
        tool_name: str,
        *,
        target_version: str,
        reason: str,
    ) -> dict[str, Any]:
        started = time.monotonic()
        self._require_lifecycle_role(auth, action="rollback", tool_name=tool_name)
        try:
            result = self.store.rollback_tool(
                customer_id=auth.customer_id,
                product_id=auth.product_id,
                environment=auth.environment,
                tool_name=tool_name,
                target_version=target_version,
                actor_id=auth.actor_id,
                actor_roles=tuple(sorted(auth.roles)),
                trace_id=auth.trace_id,
                reason=reason,
            )
        except SlotNotFoundError as exc:
            raise make_tool_unavailable_error(auth.trace_id, internal_reason=str(exc)) from exc
        except PackageIntegrityError as exc:
            self._emit_audit(
                auth=auth,
                action="rollback",
                outcome="integrity_violation",
                tool_name=tool_name,
                tool_version=target_version,
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={"reason": str(exc)},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="integrity_violation",
                    retryable=False,
                    safe_message="Target rollback version failed cryptographic integrity re-verification.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc

        purged = self.cache.invalidate_slot(auth.customer_id, auth.product_id, auth.environment, tool_name)
        self._emit_audit(
            auth=auth,
            action="rollback",
            outcome="rolled_back",
            tool_name=tool_name,
            tool_version=target_version,
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={
                "previous_version": result.get("previous_version"),
                "package_digest": result.get("package_digest"),
                "cache_entries_purged": purged,
                "reason": reason,
            },
        )
        return result

    def enqueue_capability_request(
        self,
        auth: RuntimeAuthContext,
        *,
        requested_capability: str,
        reason: str,
    ) -> dict[str, Any]:
        started = time.monotonic()
        record = self.store.enqueue_capability_request(
            trace_id=auth.trace_id,
            actor_id=auth.actor_id,
            agent_id=auth.agent_id,
            customer_id=auth.customer_id,
            product_id=auth.product_id,
            environment=auth.environment,
            requested_capability=requested_capability,
            reason=reason,
        )
        self._emit_audit(
            auth=auth,
            action="enqueue_capability_request",
            outcome="queued",
            tool_name=requested_capability,
            latency_ms=(time.monotonic() - started) * 1000.0,
            metadata={"request_id": record["request_id"], "reason": reason},
        )
        return {
            "status": "pending_provisioning",
            "request_id": record["request_id"],
            "trace_id": auth.trace_id,
        }

    def get_audit_by_trace(self, auth: RuntimeAuthContext, trace_id: str) -> dict[str, Any]:
        events = self.store.query_audit_by_trace(
            customer_id=auth.customer_id,
            product_id=auth.product_id,
            environment=auth.environment,
            trace_id=trace_id,
        )
        invoke_events = [e for e in events if e.get("action") == "invoke"]
        cache_hits = sum(1 for e in invoke_events if e.get("source") == "cache")
        latencies = [float(e["latency_ms"]) for e in invoke_events if isinstance(e.get("latency_ms"), (int, float))]
        avg_latency = round(sum(latencies) / len(latencies), 3) if latencies else 0.0
        return {
            "trace_id": trace_id,
            "events": events,
            "metrics": {
                "total_events": len(events),
                "total_calls": len(invoke_events),
                "cache_hits": cache_hits,
                "avg_latency_ms": avg_latency,
            },
        }

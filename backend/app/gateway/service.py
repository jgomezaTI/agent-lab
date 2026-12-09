from __future__ import annotations

import time
from typing import Any, Mapping
import urllib.parse

from backend.app.connectors.circuit_breaker import ConnectorCircuitBreaker
from backend.app.knowledge.models import resolve_product_role
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.observability.metrics import MetricsRegistry
from backend.app.observability.siem import AsyncBoundedSiemDispatcher

from .adapters import (
    InternalPythonTransportAdapter,
    McpHttpTransportAdapter,
    RestTransportAdapter,
    UpstreamTransportError,
)
from .models import (
    GatewayCapability,
    GatewayInvocationResult,
    GatewayQuotaPolicy,
    RegisteredUpstreamServer,
)
from .ports import DownstreamTokenIssuerPort, UpstreamTransportAdapterPort
from .quotas import GatewayQuotaManager, QuotaExceededError
from .store import SqliteGatewayStore, VersionConflictError


class McpGatewayService:
    """Unified MCP Gateway & Tool Registry with allowlist, quotas, CB, scoped token exchange, and immediate revocation."""

    def __init__(
        self,
        *,
        store: SqliteGatewayStore,
        token_issuer: DownstreamTokenIssuerPort,
        transports: Mapping[str, UpstreamTransportAdapterPort] | None = None,
        quota_manager: GatewayQuotaManager | None = None,
        circuit_breaker: ConnectorCircuitBreaker | None = None,
        metrics: MetricsRegistry | None = None,
        siem: AsyncBoundedSiemDispatcher | None = None,
        production_mode: bool = False,
    ) -> None:
        self.store = store
        self.token_issuer = token_issuer
        self.production_mode = production_mode
        self.transports: dict[str, UpstreamTransportAdapterPort] = dict(
            transports
            or {
                "mcp_http": McpHttpTransportAdapter(production_mode=production_mode),
                "rest": RestTransportAdapter(production_mode=production_mode, allow_loopback_dev=not production_mode),
                "internal": InternalPythonTransportAdapter(),
            }
        )
        self.quota_manager = quota_manager or GatewayQuotaManager(store=store)
        self.circuit_breaker = circuit_breaker or ConnectorCircuitBreaker()
        self.metrics = metrics or MetricsRegistry(service_name="mcp-gateway")
        self.siem = siem

    @staticmethod
    def _effective_role(auth: RuntimeAuthContext) -> str:
        if "operator" in auth.roles or "runtime_operator" in auth.roles:
            return "operator"
        return resolve_product_role(auth.roles)

    def _require_operator(self, auth: RuntimeAuthContext, *, action: str) -> str:
        role = self._effective_role(auth)
        if role != "operator":
            self._audit(
                auth=auth,
                role=role,
                action=action,
                outcome="denied",
                metadata={"reason": "operator_role_required"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"Gateway action '{action}' is restricted strictly to operator role.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"{action}_operator_required:{role}",
            )
        return role

    def _audit(
        self,
        *,
        auth: RuntimeAuthContext,
        role: str,
        action: str,
        outcome: str,
        server_id: str = "",
        tool_name: str = "",
        latency_ms: float | None = None,
        estimated_cost_usd: float = 0.0,
        metadata: Mapping[str, Any] | None = None,
    ) -> None:
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "agent_id": auth.agent_id,
                "action": action,
                "server_id": server_id,
                "tool_name": tool_name,
                "outcome": outcome,
                "latency_ms": round(latency_ms, 3) if latency_ms is not None else None,
                "estimated_cost_usd": round(estimated_cost_usd, 6),
                "metadata": dict(metadata or {}),
            }
        )

    def _emit_siem(
        self,
        *,
        severity: str,
        category: str,
        auth: RuntimeAuthContext,
        summary: str,
        metadata: Mapping[str, Any] | None = None,
    ) -> None:
        if self.siem is not None:
            self.siem.emit_event(
                severity=severity,
                category=category,
                plane="mcp_gateway",
                trace_id=auth.trace_id,
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                actor_id=auth.actor_id,
                summary=summary,
                metadata=metadata,
            )

    @staticmethod
    def _server_allows_caller(server: RegisteredUpstreamServer, auth: RuntimeAuthContext) -> bool:
        t_ok = "*" in server.allowed_tenants or auth.customer_id in server.allowed_tenants
        p_ok = "*" in server.allowed_products or auth.product_id in server.allowed_products
        return t_ok and p_ok

    def register_server(
        self,
        auth: RuntimeAuthContext,
        *,
        server_id: str,
        display_name: str,
        transport_type: str,
        target_audience: str,
        allowed_tenants: list[str] | tuple[str, ...],
        allowed_products: list[str] | tuple[str, ...],
        allowed_tools: list[str] | tuple[str, ...],
        endpoint_url: str | None = None,
        timeout_seconds: float = 5.0,
        cb_failure_threshold: int = 3,
        cb_cooldown_seconds: float = 30.0,
    ) -> RegisteredUpstreamServer:
        role = self._require_operator(auth, action="register_server")
        if self.production_mode and endpoint_url:
            if urllib.parse.urlsplit(endpoint_url).scheme.lower() != "https":
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=False,
                        safe_message="production_mode requires HTTPS endpoint_url for remote upstream servers.",
                        trace_id=auth.trace_id,
                    ),
                    internal_reason="plaintext_upstream_endpoint_in_production",
                )
        server = RegisteredUpstreamServer(
            server_id=server_id,
            display_name=display_name,
            transport_type=transport_type,
            endpoint_url=endpoint_url,
            target_audience=target_audience,
            allowed_tenants=tuple(allowed_tenants),
            allowed_products=tuple(allowed_products),
            allowed_tools=tuple(allowed_tools),
            status="active",
            timeout_seconds=timeout_seconds,
            cb_failure_threshold=cb_failure_threshold,
            cb_cooldown_seconds=cb_cooldown_seconds,
            updated_by=auth.actor_id,
        )
        stored = self.store.upsert_server(server)
        self._audit(
            auth=auth,
            role=role,
            action="register_server",
            outcome="allowed",
            server_id=stored.server_id,
            metadata={"transport_type": stored.transport_type, "allowed_tools": list(stored.allowed_tools)},
        )
        return stored

    def register_capability(
        self,
        auth: RuntimeAuthContext,
        *,
        server_id: str,
        tool_name: str,
        description: str,
        input_schema: Mapping[str, Any],
        required_permissions: list[str] | tuple[str, ...] = (),
        allowed_roles: list[str] | tuple[str, ...] = ("end_user", "customer_admin", "operator"),
        estimated_cost_usd: float = 0.0,
    ) -> GatewayCapability:
        role = self._require_operator(auth, action="register_capability")
        server = self.store.get_server(server_id)
        if server is None:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Upstream server '{server_id}' is not registered.",
                    trace_id=auth.trace_id,
                )
            )
        if tool_name not in server.allowed_tools:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message=f"Tool '{tool_name}' is not in server '{server_id}' allowlist.",
                    trace_id=auth.trace_id,
                )
            )
        cap = GatewayCapability(
            capability_id=f"{server_id}:{tool_name}",
            server_id=server_id,
            tool_name=tool_name,
            transport_type=server.transport_type,
            description=description,
            input_schema=dict(input_schema),
            required_permissions=tuple(required_permissions),
            allowed_roles=tuple(allowed_roles),
            estimated_cost_usd=estimated_cost_usd,
            status="active",
        )
        stored = self.store.upsert_capability(cap)
        self._audit(
            auth=auth,
            role=role,
            action="register_capability",
            outcome="allowed",
            server_id=server_id,
            tool_name=tool_name,
        )
        return stored

    def list_servers(self, auth: RuntimeAuthContext) -> list[dict[str, Any]]:
        role = self._effective_role(auth)
        if role not in {"operator", "customer_admin"}:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Listing Gateway servers requires customer_admin or operator role.",
                    trace_id=auth.trace_id,
                )
            )
        servers = self.store.list_servers(tenant_id=None if role == "operator" else auth.customer_id)
        return [s.to_dict() for s in servers]

    def update_server_status(
        self,
        auth: RuntimeAuthContext,
        *,
        server_id: str,
        new_status: str,
        expected_version_token: str,
        reason: str,
    ) -> RegisteredUpstreamServer:
        role = self._require_operator(auth, action="update_server_status")
        if len(reason.strip()) < 3:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Server status change requires a reason (min length 3).",
                    trace_id=auth.trace_id,
                )
            )
        try:
            updated = self.store.update_server_status(
                server_id=server_id,
                new_status=new_status,
                expected_version_token=expected_version_token,
                updated_by=auth.actor_id,
            )
        except KeyError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Server '{server_id}' not found.",
                    trace_id=auth.trace_id,
                )
            ) from exc
        except VersionConflictError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message=str(exc),
                    trace_id=auth.trace_id,
                ),
                internal_reason="stale_state_conflict",
            ) from exc

        self._audit(
            auth=auth,
            role=role,
            action="update_server_status",
            outcome=new_status,
            server_id=server_id,
            metadata={"reason": reason.strip(), "version_token": updated.version_token},
        )
        if new_status in {"revoked", "disabled"}:
            self._emit_siem(
                severity="high" if new_status == "revoked" else "medium",
                category="server_revoked",
                auth=auth,
                summary=f"Gateway server {server_id} set to {new_status}: {reason.strip()}",
                metadata={"server_id": server_id, "status": new_status},
            )
        return updated

    def update_capability_status(
        self,
        auth: RuntimeAuthContext,
        *,
        capability_id: str,
        new_status: str,
        expected_version_token: str,
        reason: str,
    ) -> GatewayCapability:
        role = self._require_operator(auth, action="update_capability_status")
        if len(reason.strip()) < 3:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="Capability status change requires a reason (min length 3).",
                    trace_id=auth.trace_id,
                )
            )
        try:
            updated = self.store.update_capability_status(
                capability_id=capability_id,
                new_status=new_status,
                expected_version_token=expected_version_token,
            )
        except KeyError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Capability '{capability_id}' not found.",
                    trace_id=auth.trace_id,
                )
            ) from exc
        except VersionConflictError as exc:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message=str(exc),
                    trace_id=auth.trace_id,
                ),
                internal_reason="stale_state_conflict",
            ) from exc

        self._audit(
            auth=auth,
            role=role,
            action="update_capability_status",
            outcome=new_status,
            server_id=updated.server_id,
            tool_name=updated.tool_name,
            metadata={"capability_id": capability_id, "reason": reason.strip(), "version_token": updated.version_token},
        )
        if new_status in {"revoked", "disabled"}:
            self._emit_siem(
                severity="high" if new_status == "revoked" else "medium",
                category="server_revoked",
                auth=auth,
                summary=f"Gateway capability {capability_id} set to {new_status}: {reason.strip()}",
                metadata={"capability_id": capability_id, "status": new_status},
            )
        return updated

    def upsert_quota_policy(
        self,
        auth: RuntimeAuthContext,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        role: str,
        max_requests_per_minute: int,
        max_concurrent_requests: int,
        max_daily_calls: int,
        max_daily_cost_usd: float,
        actor_id: str = "*",
        max_daily_tokens: int | None = None,
    ) -> GatewayQuotaPolicy:
        caller_role = self._require_operator(auth, action="upsert_quota_policy")
        pol = self.store.upsert_quota_policy(
            tenant_id=tenant_id,
            product_id=product_id,
            agent_id=agent_id,
            actor_id=actor_id,
            role=role,
            max_requests_per_minute=max_requests_per_minute,
            max_concurrent_requests=max_concurrent_requests,
            max_daily_calls=max_daily_calls,
            max_daily_tokens=max_daily_tokens,
            max_daily_cost_usd=max_daily_cost_usd,
        )
        self._audit(
            auth=auth,
            role=caller_role,
            action="upsert_quota_policy",
            outcome="allowed",
            metadata={"policy_id": pol.policy_id, "target_tenant": tenant_id, "actor_id": actor_id},
        )
        return pol

    def discover_capabilities(self, auth: RuntimeAuthContext) -> list[dict[str, Any]]:
        started = time.monotonic()
        role = self._effective_role(auth)
        servers_by_id = {s.server_id: s for s in self.store.list_servers()}
        visible: list[dict[str, Any]] = []
        for cap in self.store.list_capabilities():
            if cap.status != "active":
                continue
            srv = servers_by_id.get(cap.server_id)
            if srv is None or srv.status not in {"active", "degraded"}:
                continue
            if cap.tool_name not in srv.allowed_tools:
                continue
            if not self._server_allows_caller(srv, auth):
                continue
            if role not in cap.allowed_roles:
                continue
            if cap.required_permissions and not set(cap.required_permissions).issubset(auth.permissions):
                continue
            visible.append(cap.to_dict())

        latency_ms = (time.monotonic() - started) * 1000.0
        self.metrics.record_request(
            plane="mcp_gateway",
            action="discover_capabilities",
            outcome="allowed",
            latency_ms=latency_ms,
            tenant_id=auth.customer_id,
        )
        self._audit(
            auth=auth,
            role=role,
            action="discover_capabilities",
            outcome="allowed",
            latency_ms=latency_ms,
            metadata={"capability_count": len(visible)},
        )
        return visible

    def invoke_capability(
        self,
        auth: RuntimeAuthContext,
        *,
        tool_name: str,
        arguments: Mapping[str, Any],
        server_id: str | None = None,
        timeout_seconds: float | None = None,
        estimated_tokens: int = 0,
    ) -> GatewayInvocationResult:
        started = time.monotonic()
        role = self._effective_role(auth)

        # 1. Resolve allowlisted server + capability strictly pre-connection (FR-002)
        if server_id:
            server = self.store.get_server(server_id)
            if server is None:
                self._deny_pre_connection(
                    auth=auth,
                    role=role,
                    server_id=server_id,
                    tool_name=tool_name,
                    reason="unregistered_shadow_server",
                    siem_category="shadow_server_blocked",
                )
            cap = self.store.get_capability(f"{server_id}:{tool_name}")
        else:
            candidates = self.store.list_capabilities(tool_name=tool_name)
            cap = None
            server = None
            for cand in candidates:
                srv = self.store.get_server(cand.server_id)
                if srv is not None and self._server_allows_caller(srv, auth):
                    cap = cand
                    server = srv
                    break
            if cap is None or server is None:
                self._deny_pre_connection(
                    auth=auth,
                    role=role,
                    server_id=server_id or "_unknown",
                    tool_name=tool_name,
                    reason="unapproved_or_unregistered_tool",
                    siem_category="shadow_server_blocked",
                )

        assert server is not None
        if not self._server_allows_caller(server, auth):
            self._deny_pre_connection(
                auth=auth,
                role=role,
                server_id=server.server_id,
                tool_name=tool_name,
                reason="cross_tenant_or_product_server_denied",
                siem_category="cross_tenant_denied",
            )
        if server.status in {"disabled", "revoked"}:
            self._audit(
                auth=auth,
                role=role,
                action="invoke_capability",
                outcome="denied",
                server_id=server.server_id,
                tool_name=tool_name,
                metadata={"reason": f"server_{server.status}"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Gateway server '{server.server_id}' is currently {server.status}.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"server_{server.status}",
            )
        if tool_name not in server.allowed_tools or cap is None:
            self._deny_pre_connection(
                auth=auth,
                role=role,
                server_id=server.server_id,
                tool_name=tool_name,
                reason="tool_not_in_server_allowlist",
                siem_category="shadow_server_blocked",
            )
        if cap.status in {"disabled", "revoked"}:
            self._audit(
                auth=auth,
                role=role,
                action="invoke_capability",
                outcome="denied",
                server_id=server.server_id,
                tool_name=tool_name,
                metadata={"reason": f"capability_{cap.status}"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="tool_unavailable",
                    retryable=False,
                    safe_message=f"Capability '{cap.capability_id}' is currently {cap.status}.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=f"capability_{cap.status}",
            )
        if role not in cap.allowed_roles or (
            cap.required_permissions and not set(cap.required_permissions).issubset(auth.permissions)
        ):
            self._audit(
                auth=auth,
                role=role,
                action="invoke_capability",
                outcome="denied",
                server_id=server.server_id,
                tool_name=tool_name,
                metadata={"reason": "insufficient_role_or_permissions"},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Caller lacks role or permissions required for this capability.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="capability_permission_denied",
            )

        # 2. Circuit breaker check per independent upstream server (FR-004, SC-002)
        cb_key = ("gateway", server.server_id)
        retry_after = self.circuit_breaker.before_call(cb_key, cooldown_seconds=server.cb_cooldown_seconds)
        if retry_after is not None:
            self.metrics.set_gauge("agentlab_gateway_cb_open", 1.0, labels={"server_id": server.server_id})
            self.metrics.record_request(
                plane="mcp_gateway",
                action=f"invoke:{tool_name}",
                outcome="circuit_open",
                latency_ms=(time.monotonic() - started) * 1000.0,
                tenant_id=auth.customer_id,
            )
            self._audit(
                auth=auth,
                role=role,
                action="invoke_capability",
                outcome="circuit_open",
                server_id=server.server_id,
                tool_name=tool_name,
                metadata={"retry_after_seconds": retry_after},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="circuit_open",
                    retryable=False,
                    safe_message=f"Upstream server '{server.server_id}' circuit breaker is open.",
                    trace_id=auth.trace_id,
                    retry_after_seconds=retry_after,
                ),
                internal_reason=f"gateway_circuit_open:{server.server_id}",
            )

        # 3. Quota enforcement (rate, concurrency, daily calls, tokens, cost) (FR-004, SC-002)
        try:
            quota_ctx = self.quota_manager.acquire(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                agent_id=auth.agent_id,
                actor_id=auth.actor_id,
                role=role,
                estimated_cost_usd=cap.estimated_cost_usd,
                estimated_tokens=estimated_tokens,
            )
            with quota_ctx:
                self.metrics.set_gauge("agentlab_gateway_active_concurrency", float(self.quota_manager.active_concurrency()))
                adapter = self.transports.get(server.transport_type)
                if adapter is None:
                    raise UpstreamTransportError(
                        f"no transport adapter configured for '{server.transport_type}'",
                        category="tool_unavailable",
                        retryable=False,
                    )

                # 4. Scoped downstream token exchange (never forward raw caller token, FR-003)
                downstream_tok: str | None = None
                if server.transport_type in {"mcp_http", "rest"}:
                    downstream_tok = self.token_issuer.issue_downstream_token(
                        caller=auth,
                        target_audience=server.target_audience,
                        target_server_id=server.server_id,
                    )

                eff_timeout = min(
                    float(timeout_seconds) if timeout_seconds is not None else server.timeout_seconds,
                    server.timeout_seconds,
                )
                try:
                    raw_result = adapter.invoke(
                        server=server,
                        capability=cap,
                        caller=auth,
                        arguments=arguments,
                        timeout_seconds=eff_timeout,
                        downstream_token=downstream_tok,
                    )
                except UpstreamTransportError as exc:
                    opened = self.circuit_breaker.record_failure(cb_key, failure_threshold=server.cb_failure_threshold)
                    latency_ms = (time.monotonic() - started) * 1000.0
                    self.metrics.record_request(
                        plane="mcp_gateway",
                        action=f"invoke:{tool_name}",
                        outcome=exc.category,
                        latency_ms=latency_ms,
                        tenant_id=auth.customer_id,
                    )
                    if opened:
                        self.metrics.set_gauge("agentlab_gateway_cb_open", 1.0, labels={"server_id": server.server_id})
                        self._emit_siem(
                            severity="high",
                            category="circuit_breaker_open",
                            auth=auth,
                            summary=f"Circuit breaker opened for Gateway upstream server {server.server_id}",
                            metadata={"server_id": server.server_id, "threshold": server.cb_failure_threshold},
                        )
                    self._audit(
                        auth=auth,
                        role=role,
                        action="invoke_capability",
                        outcome="error",
                        server_id=server.server_id,
                        tool_name=tool_name,
                        latency_ms=latency_ms,
                        metadata={"error_category": exc.category, "cb_opened": opened},
                    )
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category=exc.category,
                            retryable=exc.retryable,
                            safe_message=str(exc),
                            trace_id=auth.trace_id,
                        ),
                        internal_reason=f"upstream_error:{server.server_id}:{exc.category}",
                    ) from exc

                self.circuit_breaker.record_success(cb_key)
                self.metrics.set_gauge("agentlab_gateway_cb_open", 0.0, labels={"server_id": server.server_id})
                latency_ms = (time.monotonic() - started) * 1000.0
                self.metrics.record_request(
                    plane="mcp_gateway",
                    action=f"invoke:{tool_name}",
                    outcome="allowed",
                    latency_ms=latency_ms,
                    tenant_id=auth.customer_id,
                    estimated_cost_usd=cap.estimated_cost_usd,
                )
                self._audit(
                    auth=auth,
                    role=role,
                    action="invoke_capability",
                    outcome="allowed",
                    server_id=server.server_id,
                    tool_name=tool_name,
                    latency_ms=latency_ms,
                    estimated_cost_usd=cap.estimated_cost_usd,
                    metadata={"transport_type": server.transport_type, "capability_id": cap.capability_id},
                )
                return GatewayInvocationResult(
                    trace_id=auth.trace_id,
                    server_id=server.server_id,
                    capability_id=cap.capability_id,
                    tool_name=tool_name,
                    transport_type=server.transport_type,
                    outcome="allowed",
                    latency_ms=latency_ms,
                    estimated_cost_usd=cap.estimated_cost_usd,
                    result=raw_result,
                )
        except QuotaExceededError as exc:
            latency_ms = (time.monotonic() - started) * 1000.0
            self.metrics.record_request(
                plane="mcp_gateway",
                action=f"invoke:{tool_name}",
                outcome="rate_limited",
                latency_ms=latency_ms,
                tenant_id=auth.customer_id,
            )
            self._audit(
                auth=auth,
                role=role,
                action="invoke_capability",
                outcome="rate_limited",
                server_id=server.server_id,
                tool_name=tool_name,
                latency_ms=latency_ms,
                metadata={"quota_dimension": exc.quota_dimension, "retry_after_seconds": exc.retry_after_seconds},
            )
            self._emit_siem(
                severity="medium",
                category="quota_exceeded",
                auth=auth,
                summary=f"Gateway quota ({exc.quota_dimension}) exceeded for tenant {auth.customer_id}",
                metadata={"quota_dimension": exc.quota_dimension, "tool_name": tool_name},
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="rate_limited",
                    retryable=True,
                    safe_message=str(exc),
                    trace_id=auth.trace_id,
                    retry_after_seconds=exc.retry_after_seconds,
                ),
                internal_reason=f"quota_exceeded:{exc.quota_dimension}",
            ) from exc

    def _deny_pre_connection(
        self,
        *,
        auth: RuntimeAuthContext,
        role: str,
        server_id: str,
        tool_name: str,
        reason: str,
        siem_category: str,
    ) -> None:
        self._audit(
            auth=auth,
            role=role,
            action="invoke_capability",
            outcome="denied",
            server_id=server_id,
            tool_name=tool_name,
            metadata={"reason": reason},
        )
        self._emit_siem(
            severity="high",
            category=siem_category,
            auth=auth,
            summary=f"Gateway blocked {tool_name} on server {server_id} ({reason})",
            metadata={"server_id": server_id, "tool_name": tool_name, "reason": reason},
        )
        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="permission_denied",
                retryable=False,
                safe_message=f"Capability '{tool_name}' on server '{server_id}' is not allowlisted for caller scope.",
                trace_id=auth.trace_id,
            ),
            internal_reason=reason,
        )

from __future__ import annotations

from http import HTTPStatus
import json
import re
import threading
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.observability.health import HealthProbeEvaluator
from backend.app.observability.metrics import MetricsRegistry

from .auth import JwtRuntimeTokenVerifier
from .errors import RuntimeErrorException, SemanticRuntimeError
from .jsonrpc import MCPJsonRpcHandler
from .ports import RuntimeTokenVerifierPort
from .runtime import GovernedMCPRuntime

_INVOKE_RE = re.compile(r"^/v1/runtime/tools/([^/]+)/invoke$")
_DEPLOY_ACTION_RE = re.compile(r"^/v1/runtime/deployments/([^/]+)/(revoke|rollback|deprecate)$")
_AUDIT_RE = re.compile(r"^/v1/runtime/audit/([^/]+)$")


class RuntimeHTTPApp:
    """Zero-dependency stdlib WSGI application exposing MCP Streamable HTTP and REST runtime routes."""

    def __init__(
        self,
        *,
        runtime: GovernedMCPRuntime,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        secret_provider: Any | None = None,
        metrics: MetricsRegistry | None = None,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        self.runtime = runtime
        self.verifier = verifier
        self.secret_provider = secret_provider or getattr(runtime.connector, "secret_provider", None)
        self.metrics = metrics or MetricsRegistry(service_name="operational-mcp-runtime")
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="operational_mcp",
            checks={"runtime": lambda: (True, self.runtime.health().get("status", "ok"))},
        )
        self.jsonrpc = MCPJsonRpcHandler(runtime)

    @staticmethod
    def _decode_body(body: bytes | str | dict[str, Any] | None) -> Any:
        if body is None:
            return None
        if isinstance(body, dict):
            return body
        raw = body.decode("utf-8") if isinstance(body, bytes) else body
        if not raw.strip():
            return None
        return json.loads(raw)

    @staticmethod
    def _reject_extra_fields(
        parsed: dict[str, Any],
        allowed: frozenset[str],
        *,
        trace_id: str,
        schema_name: str,
    ) -> None:
        extra = sorted(set(parsed.keys()) - allowed)
        if extra:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"{schema_name} contains unexpected properties: {', '.join(extra)}.",
                    trace_id=trace_id,
                    hint={"invalid_fields": extra},
                ),
                internal_reason=f"unexpected_fields:{schema_name}:{','.join(extra)}",
            )

    def handle_request(
        self,
        method: str,
        raw_path: str,
        *,
        headers: Mapping[str, str] | None = None,
        body: bytes | str | dict[str, Any] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        resp_headers = {"Content-Type": "application/json; charset=utf-8"}
        verb = method.upper()
        parsed_url = urlsplit(raw_path)
        path = parsed_url.path.rstrip("/") or "/"
        query = parse_qs(parsed_url.query)
        hdrs = headers or {}

        # Unauthenticated health & observability endpoints (FR-011, FR-012)
        if path == "/v1/runtime/health" and verb == "GET":
            return 200, resp_headers, self.runtime.health()
        if path == "/health/live" and verb == "GET":
            st, payload = self.health_evaluator.liveness()
            return st, resp_headers, payload
        if path == "/health/ready" and verb == "GET":
            st, payload = self.health_evaluator.readiness()
            return st, resp_headers, payload
        if path == "/metrics" and verb == "GET":
            if query.get("format", [""])[0].lower() == "json":
                return 200, resp_headers, self.metrics.snapshot_json()
            return 200, {"Content-Type": "text/plain; version=0.0.4; charset=utf-8"}, self.metrics.export_prometheus()

        trace_fallback = next((v.strip() for k, v in hdrs.items() if k.lower() == "x-trace-id"), "") or "trc_unknown"

        try:
            try:
                auth = self.verifier.verify_headers(hdrs)
            except RuntimeErrorException as auth_exc:
                # Persist secret-redacted 401 authentication denial for trace auditability (FR-019, SC-008)
                self.runtime.store.append_audit_event(
                    {
                        "trace_id": auth_exc.error.trace_id,
                        "customer_id": "_unauthenticated",
                        "product_id": "_unauthenticated",
                        "environment": "_unauthenticated",
                        "actor_id": "unauthenticated",
                        "agent_id": next((v.strip() for k, v in hdrs.items() if k.lower() == "x-agent-id"), ""),
                        "action": "authenticate",
                        "tool_name": "",
                        "tool_version": "",
                        "outcome": "denied",
                        "source": "",
                        "metadata": {
                            "error_category": auth_exc.error.category,
                            "internal_reason": auth_exc.internal_reason,
                            "http_method": verb,
                            "path": path,
                        },
                    }
                )
                raise

            resp_headers["X-Trace-Id"] = auth.trace_id

            if path == "/mcp":
                if verb == "POST":
                    parsed = self._decode_body(body)
                    status, extra_hdrs, resp_body = self.jsonrpc.handle_payload(
                        auth,
                        parsed,
                        cancel_event=cancel_event,
                    )
                    resp_headers.update(extra_hdrs)
                    return status, resp_headers, resp_body
                if verb == "DELETE":
                    if auth.session_id:
                        self.jsonrpc.close_session(auth.session_id)
                    return 204, resp_headers, None
                return 405, resp_headers, SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message=f"Method {verb} not allowed on /mcp.",
                    trace_id=auth.trace_id,
                ).to_dict()

            if path == "/v1/runtime/tools" and verb == "GET":
                return 200, resp_headers, {
                    "trace_id": auth.trace_id,
                    "tools": self.runtime.list_tools(auth),
                }

            m_invoke = _INVOKE_RE.match(path)
            if m_invoke and verb == "POST":
                tool_name = m_invoke.group(1)
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict) or "arguments" not in parsed:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Invocation payload must contain an 'arguments' object.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="missing_arguments_wrapper",
                    )
                self._reject_extra_fields(
                    parsed,
                    frozenset({"arguments", "timeout_seconds"}),
                    trace_id=auth.trace_id,
                    schema_name="InvokeToolRequest",
                )
                req_timeout = parsed.get("timeout_seconds")
                if req_timeout is not None:
                    if (
                        isinstance(req_timeout, bool)
                        or not isinstance(req_timeout, (int, float))
                        or float(req_timeout) <= 0
                        or float(req_timeout) > 30.0
                    ):
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="validation_error",
                                retryable=True,
                                safe_message="timeout_seconds must be a number within (0, 30].",
                                trace_id=auth.trace_id,
                                hint={"invalid_fields": ["timeout_seconds"]},
                            ),
                            internal_reason="invalid_timeout_seconds",
                        )
                result = self.runtime.call_tool(
                    auth,
                    tool_name,
                    parsed["arguments"],
                    timeout_seconds=float(req_timeout) if req_timeout is not None else None,
                    cancel_event=cancel_event,
                )
                result_public = {k: v for k, v in result.items() if k != "framed_text"}
                return 200, resp_headers, result_public

            if path == "/v1/runtime/capabilities/requests" and verb == "POST":
                parsed = self._decode_body(body)
                if (
                    not isinstance(parsed, dict)
                    or not str(parsed.get("requested_capability", "")).strip()
                    or not str(parsed.get("reason", "")).strip()
                ):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Capability request requires 'requested_capability' and 'reason'.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="invalid_capability_request_body",
                    )
                self._reject_extra_fields(
                    parsed,
                    frozenset({"requested_capability", "reason"}),
                    trace_id=auth.trace_id,
                    schema_name="CapabilityRequestPayload",
                )
                queued = self.runtime.enqueue_capability_request(
                    auth,
                    requested_capability=str(parsed["requested_capability"]).strip(),
                    reason=str(parsed["reason"]).strip(),
                )
                return 202, resp_headers, queued

            if path == "/v1/runtime/deployments/activate" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict) or not isinstance(parsed.get("package"), dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Activation request requires a 'package' object.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="missing_package_object",
                    )
                self._reject_extra_fields(
                    parsed,
                    frozenset({"package", "reason"}),
                    trace_id=auth.trace_id,
                    schema_name="ActivateDeploymentRequest",
                )
                res = self.runtime.activate_deployment(
                    auth,
                    parsed["package"],
                    reason=str(parsed.get("reason") or "Activated verified tool package."),
                )
                return 200, resp_headers, res

            m_deploy = _DEPLOY_ACTION_RE.match(path)
            if m_deploy and verb == "POST":
                tool_name, action = m_deploy.group(1), m_deploy.group(2)
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict) or not str(parsed.get("reason", "")).strip():
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message=f"{action} request requires a non-empty 'reason'.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason=f"missing_{action}_reason",
                    )
                reason = str(parsed["reason"]).strip()
                if action == "revoke":
                    self._reject_extra_fields(
                        parsed,
                        frozenset({"reason"}),
                        trace_id=auth.trace_id,
                        schema_name="RevokeDeploymentRequest",
                    )
                    return 200, resp_headers, self.runtime.revoke_deployment(auth, tool_name, reason=reason)
                if action == "deprecate":
                    self._reject_extra_fields(
                        parsed,
                        frozenset({"reason"}),
                        trace_id=auth.trace_id,
                        schema_name="DeprecateDeploymentRequest",
                    )
                    return 200, resp_headers, self.runtime.deprecate_deployment(auth, tool_name, reason=reason)
                self._reject_extra_fields(
                    parsed,
                    frozenset({"target_version", "reason"}),
                    trace_id=auth.trace_id,
                    schema_name="RollbackDeploymentRequest",
                )
                target_version = str(parsed.get("target_version", "")).strip()
                if not target_version:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Rollback request requires a non-empty 'target_version'.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="missing_rollback_target_version",
                    )
                return 200, resp_headers, self.runtime.rollback_deployment(
                    auth,
                    tool_name,
                    target_version=target_version,
                    reason=reason,
                )

            if path == "/v1/runtime/secrets/invalidate" and verb == "POST":
                if not (auth.has_lifecycle_operator_role() or "operator" in auth.roles):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Secret cache invalidation requires operator or runtime_operator role.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="secret_invalidate_role_denied",
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Secret invalidation request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra_fields(
                    parsed,
                    frozenset({"secret_ref", "tenant_id", "reason"}),
                    trace_id=auth.trace_id,
                    schema_name="SecretCacheInvalidateRequest",
                )
                reason = str(parsed.get("reason", "")).strip()
                if not reason:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Secret invalidation requires a non-empty 'reason'.",
                            trace_id=auth.trace_id,
                        )
                    )
                provider = self.secret_provider
                invalidated = 0
                if provider is not None:
                    sec_ref = parsed.get("secret_ref")
                    tid = parsed.get("tenant_id")
                    if sec_ref and hasattr(provider, "invalidate"):
                        invalidated = int(provider.invalidate(str(sec_ref)))
                    elif tid and hasattr(provider, "invalidate_tenant"):
                        invalidated = int(provider.invalidate_tenant(str(tid)))
                    elif hasattr(provider, "invalidate_all"):
                        invalidated = int(provider.invalidate_all())
                self.runtime.store.append_audit_event(
                    {
                        "trace_id": auth.trace_id,
                        "customer_id": auth.customer_id,
                        "product_id": auth.product_id,
                        "environment": auth.environment,
                        "actor_id": auth.actor_id,
                        "action": "secret_cache_invalidate",
                        "outcome": "invalidated",
                        "metadata": {"invalidated_entries": invalidated, "reason": reason},
                    }
                )
                return 200, resp_headers, {
                    "status": "invalidated",
                    "invalidated_entries": invalidated,
                    "trace_id": auth.trace_id,
                }

            m_audit = _AUDIT_RE.match(path)
            if m_audit and verb == "GET":
                trace_id = m_audit.group(1)
                return 200, resp_headers, self.runtime.get_audit_by_trace(auth, trace_id)

            return 404, resp_headers, SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Route '{path}' not found.",
                trace_id=auth.trace_id,
            ).to_dict()

        except RuntimeErrorException as exc:
            return exc.error.http_status, resp_headers, exc.error.to_dict()
        except json.JSONDecodeError:
            err = SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message="Request body is not valid JSON.",
                trace_id=trace_fallback,
            )
            return 400, resp_headers, err.to_dict()
        except Exception:
            err = SemanticRuntimeError(
                category="internal_error",
                retryable=False,
                safe_message="Internal runtime error.",
                trace_id=trace_fallback,
            )
            return 500, resp_headers, err.to_dict()

    def __call__(
        self,
        environ: dict[str, Any],
        start_response: Callable[[str, list[tuple[str, str]]], Any],
    ) -> list[bytes]:
        """Standard WSGI entrypoint."""
        method = str(environ.get("REQUEST_METHOD", "GET"))
        path = str(environ.get("PATH_INFO", "/"))
        query = str(environ.get("QUERY_STRING", ""))
        raw_path = f"{path}?{query}" if query else path

        headers: dict[str, str] = {}
        for k, v in environ.items():
            if k.startswith("HTTP_"):
                header_name = k[5:].replace("_", "-").title()
                headers[header_name] = str(v)
        if "CONTENT_TYPE" in environ:
            headers["Content-Type"] = str(environ["CONTENT_TYPE"])

        content_length = int(environ.get("CONTENT_LENGTH") or 0)
        body = environ["wsgi.input"].read(content_length) if content_length > 0 else b""

        status, resp_headers, resp_body = self.handle_request(method, raw_path, headers=headers, body=body)
        reason = HTTPStatus(status).phrase if status in {s.value for s in HTTPStatus} else "Status"
        raw_out = (
            b""
            if resp_body is None
            else (resp_body.encode("utf-8") if isinstance(resp_body, str) else json.dumps(resp_body, ensure_ascii=False).encode("utf-8"))
        )
        resp_headers["Content-Length"] = str(len(raw_out))
        start_response(f"{status} {reason}", list(resp_headers.items()))
        return [raw_out]

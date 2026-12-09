from __future__ import annotations

from http import HTTPStatus
import json
import re
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.mcp.ports import RuntimeTokenVerifierPort
from backend.app.observability.health import HealthProbeEvaluator

from .service import McpGatewayService

_SERVER_STATUS_RE = re.compile(r"^/v1/gateway/servers/([^/]+)/status$")
_CAP_STATUS_RE = re.compile(r"^/v1/gateway/capabilities/([^/]+)/status$")


class GatewayHTTPApp:
    """Zero-dependency stdlib WSGI application exposing Unified MCP Gateway REST, Streamable /mcp, health & metrics."""

    def __init__(
        self,
        *,
        gateway: McpGatewayService,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        self.gateway = gateway
        self.verifier = verifier
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="mcp_gateway",
            checks={
                "gateway_store": lambda: (True, f"{len(self.gateway.store.list_servers())} registered servers"),
                "upstream_circuit_breakers": self._check_upstream_circuit_breakers,
            },
        )

    def _check_upstream_circuit_breakers(self) -> tuple[bool, str]:
        open_servers = [
            srv.server_id
            for srv in self.gateway.store.list_servers()
            if srv.status == "active" and self.gateway.circuit_breaker.get_state(("gateway", srv.server_id)) == "open"
        ]
        if open_servers:
            return False, f"open circuit breakers: {', '.join(open_servers)}"
        return True, "all active upstreams healthy"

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
    def _reject_extra(parsed: dict[str, Any], allowed: frozenset[str], *, trace_id: str, name: str) -> None:
        extra = sorted(set(parsed.keys()) - allowed)
        if extra:
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message=f"{name} contains unexpected properties: {', '.join(extra)}.",
                    trace_id=trace_id,
                    hint={"invalid_fields": extra},
                ),
                internal_reason=f"unexpected_fields:{name}:{','.join(extra)}",
            )

    def _handle_mcp_jsonrpc(self, auth: RuntimeAuthContext, payload: Any) -> tuple[int, dict[str, Any]]:
        if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0" or not str(payload.get("method", "")).strip():
            return 400, {
                "jsonrpc": "2.0",
                "id": payload.get("id") if isinstance(payload, dict) else None,
                "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request"},
            }
        req_id = payload.get("id")
        method = str(payload["method"]).strip()
        params = payload.get("params") or {}
        if method == "initialize":
            return 200, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": "2025-03-26",
                    "serverInfo": {"name": "agentlab_mcp_gateway_v1", "version": "1.0.0"},
                    "capabilities": {"tools": {"listChanged": False}},
                },
            }
        if method == "tools/list":
            caps = self.gateway.discover_capabilities(auth)
            tools = [
                {
                    "name": c["tool_name"],
                    "description": c["description"],
                    "inputSchema": c["input_schema"],
                    "_meta": {"server_id": c["server_id"], "capability_id": c["capability_id"], "transport_type": c["transport_type"]},
                }
                for c in caps
            ]
            return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"tools": tools}}
        if method == "tools/call":
            if not isinstance(params, dict) or not str(params.get("name", "")).strip():
                return 400, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "tools/call requires 'name'"}}
            res = self.gateway.invoke_capability(
                auth,
                server_id=params.get("server_id"),
                tool_name=str(params["name"]).strip(),
                arguments=dict(params.get("arguments") or {}),
            )
            return 200, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(res.result, ensure_ascii=False)}],
                    "structuredContent": res.result,
                    "isError": False,
                },
            }
        return 400, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method '{method}' not found"}}

    def handle_request(
        self,
        method: str,
        raw_path: str,
        *,
        headers: Mapping[str, str] | None = None,
        body: bytes | str | dict[str, Any] | None = None,
    ) -> tuple[int, dict[str, str], Any]:
        resp_headers = {"Content-Type": "application/json; charset=utf-8"}
        verb = method.upper()
        parsed_url = urlsplit(raw_path)
        path = parsed_url.path.rstrip("/") or "/"
        query = parse_qs(parsed_url.query)
        hdrs = headers or {}
        trace_fallback = next((v.strip() for k, v in hdrs.items() if k.lower() == "x-trace-id"), "") or "trc_unknown"

        if path == "/health/live" and verb == "GET":
            st, payload = self.health_evaluator.liveness()
            return st, resp_headers, payload
        if path == "/health/ready" and verb == "GET":
            st, payload = self.health_evaluator.readiness()
            return st, resp_headers, payload
        if path == "/metrics" and verb == "GET":
            if query.get("format", [""])[0].lower() == "json":
                return 200, resp_headers, self.gateway.metrics.snapshot_json()
            prom_hdrs = {"Content-Type": "text/plain; version=0.0.4; charset=utf-8"}
            return 200, prom_hdrs, self.gateway.metrics.export_prometheus()

        try:
            auth = self.verifier.verify_headers(hdrs)
            resp_headers["X-Trace-Id"] = auth.trace_id

            if path == "/mcp" and verb == "POST":
                st, rpc_resp = self._handle_mcp_jsonrpc(auth, self._decode_body(body))
                return st, resp_headers, rpc_resp

            if path == "/v1/gateway/capabilities" and verb == "GET":
                caps = self.gateway.discover_capabilities(auth)
                return 200, resp_headers, {"trace_id": auth.trace_id, "capabilities": caps}

            if path == "/v1/gateway/invoke" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Gateway invoke body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"server_id", "tool_name", "arguments", "timeout_seconds"}),
                    trace_id=auth.trace_id,
                    name="GatewayInvokeRequest",
                )
                tool_name = str(parsed.get("tool_name", "")).strip()
                if not tool_name or not isinstance(parsed.get("arguments"), dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Gateway invoke requires 'tool_name' and object 'arguments'.",
                            trace_id=auth.trace_id,
                        )
                    )
                res = self.gateway.invoke_capability(
                    auth,
                    server_id=parsed.get("server_id"),
                    tool_name=tool_name,
                    arguments=parsed["arguments"],
                    timeout_seconds=parsed.get("timeout_seconds"),
                )
                return 200, resp_headers, res.to_dict()

            if path == "/v1/gateway/servers" and verb == "GET":
                return 200, resp_headers, {"trace_id": auth.trace_id, "servers": self.gateway.list_servers(auth)}

            if path == "/v1/gateway/servers" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Server registration body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset(
                        {
                            "server_id",
                            "display_name",
                            "transport_type",
                            "endpoint_url",
                            "target_audience",
                            "allowed_tenants",
                            "allowed_products",
                            "allowed_tools",
                            "timeout_seconds",
                            "cb_failure_threshold",
                            "cb_cooldown_seconds",
                        }
                    ),
                    trace_id=auth.trace_id,
                    name="RegisterServerRequest",
                )
                stored = self.gateway.register_server(
                    auth,
                    server_id=str(parsed.get("server_id", "")),
                    display_name=str(parsed.get("display_name", "")),
                    transport_type=str(parsed.get("transport_type", "")),
                    endpoint_url=parsed.get("endpoint_url"),
                    target_audience=str(parsed.get("target_audience", "")),
                    allowed_tenants=list(parsed.get("allowed_tenants") or []),
                    allowed_products=list(parsed.get("allowed_products") or []),
                    allowed_tools=list(parsed.get("allowed_tools") or []),
                    timeout_seconds=float(parsed.get("timeout_seconds", 5.0)),
                    cb_failure_threshold=int(parsed.get("cb_failure_threshold", 3)),
                    cb_cooldown_seconds=float(parsed.get("cb_cooldown_seconds", 30.0)),
                )
                return 201, resp_headers, stored.to_dict()

            m_srv = _SERVER_STATUS_RE.match(path)
            if m_srv and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Server status body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"status", "expected_version_token", "reason"}),
                    trace_id=auth.trace_id,
                    name="ServerStatusChangeRequest",
                )
                updated = self.gateway.update_server_status(
                    auth,
                    server_id=m_srv.group(1),
                    new_status=str(parsed.get("status", "")),
                    expected_version_token=str(parsed.get("expected_version_token", "")),
                    reason=str(parsed.get("reason", "")),
                )
                return 200, resp_headers, updated.to_dict()

            m_cap = _CAP_STATUS_RE.match(path)
            if m_cap and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Capability status body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"status", "expected_version_token", "reason"}),
                    trace_id=auth.trace_id,
                    name="CapabilityStatusChangeRequest",
                )
                updated = self.gateway.update_capability_status(
                    auth,
                    capability_id=m_cap.group(1),
                    new_status=str(parsed.get("status", "")),
                    expected_version_token=str(parsed.get("expected_version_token", "")),
                    reason=str(parsed.get("reason", "")),
                )
                return 200, resp_headers, updated.to_dict()

            if path == "/v1/gateway/quotas" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Quota policy body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset(
                        {
                            "tenant_id",
                            "product_id",
                            "agent_id",
                            "actor_id",
                            "role",
                            "max_requests_per_minute",
                            "max_concurrent_requests",
                            "max_daily_calls",
                            "max_daily_tokens",
                            "max_daily_cost_usd",
                        }
                    ),
                    trace_id=auth.trace_id,
                    name="UpsertQuotaPolicyRequest",
                )
                pol = self.gateway.upsert_quota_policy(
                    auth,
                    tenant_id=str(parsed.get("tenant_id", "")),
                    product_id=str(parsed.get("product_id", "")),
                    agent_id=str(parsed.get("agent_id", "")),
                    actor_id=str(parsed.get("actor_id") or "*"),
                    role=str(parsed.get("role", "")),
                    max_requests_per_minute=int(parsed["max_requests_per_minute"]),
                    max_concurrent_requests=int(parsed["max_concurrent_requests"]),
                    max_daily_calls=int(parsed["max_daily_calls"]),
                    max_daily_tokens=int(parsed["max_daily_tokens"]) if parsed.get("max_daily_tokens") is not None else None,
                    max_daily_cost_usd=float(parsed["max_daily_cost_usd"]),
                )
                return 200, resp_headers, pol.to_dict()

            return 404, resp_headers, SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Gateway route '{path}' not found.",
                trace_id=auth.trace_id,
            ).to_dict()

        except RuntimeErrorException as exc:
            if exc.internal_reason == "stale_state_conflict":
                return 409, resp_headers, exc.error.to_dict()
            if exc.internal_reason in {"server_disabled", "server_revoked", "capability_disabled", "capability_revoked"}:
                return 503, resp_headers, exc.error.to_dict()
            if exc.error.retry_after_seconds is not None:
                resp_headers["Retry-After"] = str(int(max(1, round(exc.error.retry_after_seconds))))
            return exc.error.http_status, resp_headers, exc.error.to_dict()
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            err = SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message=str(exc),
                trace_id=trace_fallback,
            )
            return 400, resp_headers, err.to_dict()

    def __call__(
        self,
        environ: dict[str, Any],
        start_response: Callable[[str, list[tuple[str, str]]], Any],
    ) -> list[bytes]:
        method = str(environ.get("REQUEST_METHOD", "GET"))
        path = str(environ.get("PATH_INFO", "/"))
        query = str(environ.get("QUERY_STRING", ""))
        raw_path = f"{path}?{query}" if query else path
        headers: dict[str, str] = {}
        for k, v in environ.items():
            if k.startswith("HTTP_"):
                headers[k[5:].replace("_", "-").title()] = str(v)
        if "CONTENT_TYPE" in environ:
            headers["Content-Type"] = str(environ["CONTENT_TYPE"])
        length = int(environ.get("CONTENT_LENGTH") or 0)
        body = environ["wsgi.input"].read(length) if length > 0 else b""
        status, resp_headers, resp_body = self.handle_request(method, raw_path, headers=headers, body=body)
        reason = HTTPStatus(status).phrase if status in {s.value for s in HTTPStatus} else "Status"
        if resp_body is None:
            raw_out = b""
        elif isinstance(resp_body, str):
            raw_out = resp_body.encode("utf-8")
        else:
            raw_out = json.dumps(resp_body, ensure_ascii=False).encode("utf-8")
        resp_headers["Content-Length"] = str(len(raw_out))
        start_response(f"{status} {reason}", list(resp_headers.items()))
        return [raw_out]

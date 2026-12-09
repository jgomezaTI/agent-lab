from __future__ import annotations

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import threading
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.knowledge.models import resolve_product_role
from backend.app.mcp.auth import JwtRuntimeTokenVerifier
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.mcp.ports import RuntimeTokenVerifierPort
from backend.app.observability.health import HealthProbeEvaluator
from backend.app.observability.metrics import MetricsRegistry
from backend.app.observability.siem import AsyncBoundedSiemDispatcher

from .agent import AutonomousSupportAgent
from .assisted_ops import AssistedOperationService
from .channel import SlackEventsChannelAdapter, ThreadMemoryStore
from .retention import RetentionAndErasureService
from .webhook_security import SlackSignatureVerifier

_AUDIT_RE = re.compile(r"^/v1/support/audit/([^/]+)$")


class SupportHTTPApp:
    """Zero-dependency stdlib WSGI application exposing Support Agent, Slack Events, Assisted Ops, and Audit."""

    def __init__(
        self,
        *,
        agent: AutonomousSupportAgent,
        assisted_ops: AssistedOperationService,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        memory: ThreadMemoryStore | None = None,
        slack_adapter: SlackEventsChannelAdapter | None = None,
        slack_signature_verifier: SlackSignatureVerifier | None = None,
        retention_service: RetentionAndErasureService | None = None,
        production_mode: bool = False,
        metrics: MetricsRegistry | None = None,
        siem: AsyncBoundedSiemDispatcher | None = None,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        if production_mode and slack_adapter is not None and slack_signature_verifier is None:
            raise ValueError("production_mode requires slack_signature_verifier when slack_adapter is configured (FR-008)")
        self.agent = agent
        self.assisted_ops = assisted_ops
        self.verifier = verifier
        self.memory = memory or ThreadMemoryStore(store=agent.store, config=agent.config)
        self.slack_adapter = slack_adapter
        self.slack_signature_verifier = slack_signature_verifier
        self.retention_service = retention_service
        self.production_mode = production_mode
        self.metrics = metrics or MetricsRegistry(service_name="support-agent")
        self.siem = siem
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="support_agent",
            checks={"support_store": lambda: (True, self.agent.config.service_id)},
        )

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

    def handle_request(
        self,
        method: str,
        raw_path: str,
        *,
        headers: Mapping[str, str] | None = None,
        body: bytes | str | dict[str, Any] | None = None,
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        resp_headers = {"Content-Type": "application/json; charset=utf-8"}
        verb = method.upper()
        parsed_url = urlsplit(raw_path)
        path = parsed_url.path.rstrip("/") or "/"
        query = parse_qs(parsed_url.query)
        hdrs = headers or {}
        trace_fallback = next((v.strip() for k, v in hdrs.items() if k.lower() == "x-trace-id"), "") or "trc_unknown"

        if path == "/v1/support/health" and verb == "GET":
            return 200, resp_headers, {"status": "ok", "service_id": self.agent.config.service_id}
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

        try:
            # Slack Events endpoint supports cryptographic signature verification (FR-008) pre-parse
            if path == "/v1/support/channels/slack/events" and verb == "POST":
                if self.slack_adapter is None:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message="Slack events channel adapter is not configured.",
                            trace_id=trace_fallback,
                        )
                    )
                if self.slack_signature_verifier is not None:
                    if isinstance(body, bytes):
                        raw_body_bytes = body
                    elif isinstance(body, str):
                        raw_body_bytes = body.encode("utf-8")
                    elif isinstance(body, dict):
                        raw_body_bytes = json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8")
                    else:
                        raw_body_bytes = b""
                    try:
                        self.slack_signature_verifier.verify_raw_request(
                            headers=hdrs,
                            raw_body=raw_body_bytes,
                            trace_id=trace_fallback,
                        )
                    except RuntimeErrorException as sig_exc:
                        self.agent.store.append_audit_event(
                            {
                                "trace_id": sig_exc.error.trace_id,
                                "tenant_id": "_webhook",
                                "product_id": "_webhook",
                                "actor_id": "unauthenticated_webhook",
                                "role": "none",
                                "action": "webhook_signature_denied",
                                "outcome": "denied",
                                "metadata": {"internal_reason": sig_exc.internal_reason, "path": path},
                            }
                        )
                        if self.siem is not None:
                            self.siem.emit_event(
                                severity="high",
                                category="webhook_signature_denied",
                                plane="support_agent",
                                trace_id=sig_exc.error.trace_id,
                                tenant_id="_webhook",
                                product_id="_webhook",
                                actor_id="unauthenticated_webhook",
                                summary=f"Slack webhook signature verification failed ({sig_exc.internal_reason})",
                                metadata={"path": path, "internal_reason": sig_exc.internal_reason},
                            )
                        raise
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Slack event payload must be a JSON object.",
                            trace_id=trace_fallback,
                        )
                    )
                auth_hdr = next((v.strip() for k, v in hdrs.items() if k.lower() == "authorization"), "")
                auth_override = self.verifier.verify_headers(hdrs) if auth_hdr else None
                status, res = self.slack_adapter.handle_inbound_event(
                    parsed,
                    trace_id=auth_override.trace_id if auth_override else trace_fallback,
                    auth_override=auth_override,
                )
                return status, resp_headers, res

            try:
                auth = self.verifier.verify_headers(hdrs)
            except RuntimeErrorException as auth_exc:
                self.agent.store.append_audit_event(
                    {
                        "trace_id": auth_exc.error.trace_id,
                        "tenant_id": "_unauthenticated",
                        "product_id": "_unauthenticated",
                        "actor_id": "unauthenticated",
                        "role": "none",
                        "action": "authenticate",
                        "outcome": "denied",
                        "metadata": {"internal_reason": auth_exc.internal_reason, "path": path},
                    }
                )
                raise

            resp_headers["X-Trace-Id"] = auth.trace_id

            if path == "/v1/support/messages" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Support message body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"message", "product_version", "locale", "channel_id", "thread_id", "context_params"}),
                    trace_id=auth.trace_id,
                    name="SupportMessageRequest",
                )
                msg = str(parsed.get("message", "")).strip()
                prod_ver = str(parsed.get("product_version", "")).strip()
                locale = str(parsed.get("locale", "")).strip()
                if not (msg and prod_ver and locale):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Support message requires 'message', 'product_version', and 'locale'.",
                            trace_id=auth.trace_id,
                        )
                    )
                channel_id = str(parsed.get("channel_id", "")).strip()
                thread_id = str(parsed.get("thread_id", "")).strip()
                history = [
                    t
                    for t in self.memory.get_recent_turns(
                        tenant_id=auth.customer_id,
                        product_id=auth.product_id,
                        channel_id=channel_id,
                        thread_id=thread_id,
                    )
                    if t.get("actor_id") == auth.actor_id
                ]
                answer = self.agent.answer_message(
                    auth=auth,
                    message=msg,
                    product_version=prod_ver,
                    locale=locale,
                    context_params=dict(parsed.get("context_params") or {}),
                    thread_history=history,
                )
                if channel_id and thread_id and answer.status != "denied":
                    role = resolve_product_role(auth.roles)
                    self.memory.record_turn(
                        tenant_id=auth.customer_id,
                        product_id=auth.product_id,
                        channel_id=channel_id,
                        thread_id=thread_id,
                        actor_id=auth.actor_id,
                        role=role,
                        user_message=msg,
                        assistant_status=answer.status,
                        assistant_summary=answer.answer if answer.status == "grounded" else answer.status,
                    )
                return 200, resp_headers, answer.to_dict()

            if path == "/v1/support/operations/preview" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Preview payload must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"workflow_name", "input_format", "payload"}),
                    trace_id=auth.trace_id,
                    name="OperationPreviewRequest",
                )
                if not str(parsed.get("workflow_name", "")).strip() or "input_format" not in parsed or "payload" not in parsed:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Preview requires 'workflow_name', 'input_format', and 'payload'.",
                            trace_id=auth.trace_id,
                        )
                    )
                preview = self.assisted_ops.create_preview(
                    auth,
                    workflow_name=str(parsed["workflow_name"]).strip(),
                    input_format=str(parsed["input_format"]).strip().lower(),
                    payload=parsed["payload"],
                )
                return 200, resp_headers, preview

            if path == "/v1/support/operations/confirm" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Confirm payload must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"preview_id", "preview_digest"}),
                    trace_id=auth.trace_id,
                    name="OperationConfirmRequest",
                )
                prev_id = str(parsed.get("preview_id", "")).strip()
                prev_dig = str(parsed.get("preview_digest", "")).strip()
                if not (prev_id and prev_dig):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Confirm requires 'preview_id' and 'preview_digest'.",
                            trace_id=auth.trace_id,
                        )
                    )
                try:
                    receipt = self.assisted_ops.confirm_preview(auth, preview_id=prev_id, preview_digest=prev_dig)
                    return 200, resp_headers, receipt
                except RuntimeErrorException as exc:
                    if exc.internal_reason in {"stale_state_conflict", "preview_expired"} or exc.internal_reason.startswith(
                        "preview_terminal_status:"
                    ):
                        return 409, resp_headers, exc.error.to_dict()
                    raise

            if path == "/v1/support/operations/cancel" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict) or not str(parsed.get("preview_id", "")).strip():
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Cancel requires 'preview_id'.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"preview_id", "reason"}),
                    trace_id=auth.trace_id,
                    name="OperationCancelRequest",
                )
                res = self.assisted_ops.cancel_preview(
                    auth,
                    preview_id=str(parsed["preview_id"]).strip(),
                    reason=str(parsed.get("reason") or "Cancelled by actor."),
                )
                return 200, resp_headers, res

            if path == "/v1/support/retention/run" and verb == "POST":
                if self.retention_service is None:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message="Retention service is not configured.",
                            trace_id=auth.trace_id,
                        )
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Retention request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"tenant_id", "reason"}),
                    trace_id=auth.trace_id,
                    name="RetentionRunRequest",
                )
                receipt = self.retention_service.run_retention_cycle(
                    auth,
                    tenant_id=parsed.get("tenant_id"),
                    reason=str(parsed.get("reason", "")).strip(),
                )
                return 200, resp_headers, receipt

            if path == "/v1/support/erasure/execute" and verb == "POST":
                if self.retention_service is None:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message="Erasure service is not configured.",
                            trace_id=auth.trace_id,
                        )
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Erasure request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"scope", "tenant_id", "target_actor_id", "confirm", "reason"}),
                    trace_id=auth.trace_id,
                    name="ErasureExecuteRequest",
                )
                receipt = self.retention_service.execute_erasure(
                    auth,
                    scope=str(parsed.get("scope", "")),
                    tenant_id=str(parsed.get("tenant_id", "")),
                    target_actor_id=parsed.get("target_actor_id"),
                    confirm=bool(parsed.get("confirm", False)),
                    reason=str(parsed.get("reason", "")),
                )
                return 200, resp_headers, receipt

            m_audit = _AUDIT_RE.match(path)
            if m_audit and verb == "GET":
                role = resolve_product_role(auth.roles)
                events = self.agent.store.query_audit_by_trace(
                    tenant_id=auth.customer_id,
                    product_id=auth.product_id,
                    trace_id=m_audit.group(1),
                    actor_id=auth.actor_id if role == "end_user" else None,
                )
                return 200, resp_headers, {"trace_id": m_audit.group(1), "events": events}

            return 404, resp_headers, SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Route '{path}' not found.",
                trace_id=auth.trace_id,
            ).to_dict()

        except RuntimeErrorException as exc:
            return exc.error.http_status, resp_headers, exc.error.to_dict()
        except PermissionError as exc:
            err = SemanticRuntimeError(
                category="permission_denied",
                retryable=False,
                safe_message=str(exc),
                trace_id=trace_fallback,
            )
            return 403, resp_headers, err.to_dict()
        except (ValueError, json.JSONDecodeError) as exc:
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
        raw_out = (
            b""
            if resp_body is None
            else (resp_body.encode("utf-8") if isinstance(resp_body, str) else json.dumps(resp_body, ensure_ascii=False).encode("utf-8"))
        )
        resp_headers["Content-Length"] = str(len(raw_out))
        start_response(f"{status} {reason}", list(resp_headers.items()))
        return [raw_out]


class SupportServer:
    """Standalone multi-threaded HTTP server for Support Agent & Assisted Operations."""

    def __init__(self, *, app: SupportHTTPApp, host: str = "127.0.0.1", port: int = 0) -> None:
        self.app = app
        self.host = host
        self._server = ThreadingHTTPServer((host, port), self._make_handler())
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def start(self) -> "SupportServer":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        if self._thread.is_alive():
            self._thread.join(timeout=2.0)

    def _make_handler(self) -> type[BaseHTTPRequestHandler]:
        app = self.app

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A003
                return

            def _dispatch(self, method: str) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length) if length > 0 else b""
                hdrs = {k: v for k, v in self.headers.items()}
                status, resp_headers, resp_body = app.handle_request(method, self.path, headers=hdrs, body=body)
                raw = b"" if resp_body is None else json.dumps(resp_body, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                for k, v in resp_headers.items():
                    if k.lower() != "content-length":
                        self.send_header(k, v)
                self.send_header("Content-Length", str(len(raw)))
                self.send_header("Connection", "close")
                self.end_headers()
                if raw:
                    self.wfile.write(raw)

            def do_GET(self) -> None:  # noqa: N802
                self._dispatch("GET")

            def do_POST(self) -> None:  # noqa: N802
                self._dispatch("POST")

        return Handler

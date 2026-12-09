from __future__ import annotations

from http import HTTPStatus
import json
import re
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.mcp.auth import JwtRuntimeTokenVerifier
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.mcp.ports import RuntimeTokenVerifierPort
from backend.app.observability.health import HealthProbeEvaluator

from .html_renderer import SECURITY_HEADERS, render_ops_dashboard_html, render_trace_timeline_html
from .service import OpsConsoleService

_TRACE_API_RE = re.compile(r"^/v1/ops/traces/([^/]+)$")
_TRACE_HTML_RE = re.compile(r"^/ops/traces/([^/]+)$")


class OpsConsoleHTTPApp:
    """Zero-dependency stdlib WSGI app for Governance Operations Console REST API, XSS-safe HTML UI, Forensics & Health."""

    def __init__(
        self,
        *,
        service: OpsConsoleService,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        self.service = service
        self.verifier = verifier
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="ops_console",
            checks={"ops_console": lambda: (True, "ready")},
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
                return 200, resp_headers, self.service.metrics.snapshot_json()
            return 200, {"Content-Type": "text/plain; version=0.0.4; charset=utf-8"}, self.service.metrics.export_prometheus()

        try:
            auth = self.verifier.verify_headers(hdrs)
            resp_headers["X-Trace-Id"] = auth.trace_id

            if path == "/v1/ops/queues" and verb == "GET":
                return 200, resp_headers, self.service.list_review_queues(auth)

            if path == "/v1/ops/decisions" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Governance decision body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset(
                        {
                            "item_type",
                            "item_id",
                            "action",
                            "expected_version_token",
                            "reason",
                            "tenant_id",
                            "product_id",
                            "remediated_content_base64",
                        }
                    ),
                    trace_id=auth.trace_id,
                    name="GovernanceDecisionRequest",
                )
                res = self.service.submit_decision(
                    auth,
                    item_type=str(parsed.get("item_type", "")),
                    item_id=str(parsed.get("item_id", "")),
                    action=str(parsed.get("action", "")),
                    expected_version_token=str(parsed.get("expected_version_token", "")),
                    reason=str(parsed.get("reason", "")),
                    tenant_id=parsed.get("tenant_id"),
                    product_id=parsed.get("product_id"),
                    remediated_content_base64=parsed.get("remediated_content_base64"),
                )
                return 200, resp_headers, res

            if path == "/v1/ops/traces" and verb == "GET":
                anomalies_only = query.get("security_anomaly_only", ["false"])[0].lower() == "true"
                traces = self.service.forensics.search_traces(
                    auth,
                    tenant_id=query.get("tenant_id", [None])[0],
                    product_id=query.get("product_id", [None])[0],
                    actor_id=query.get("actor_id", [None])[0],
                    outcome=query.get("outcome", [None])[0],
                    since=query.get("since", [None])[0],
                    until=query.get("until", [None])[0],
                    security_anomaly_only=anomalies_only,
                )
                return 200, resp_headers, {"trace_id": auth.trace_id, "traces": traces}

            m_tr_api = _TRACE_API_RE.match(path)
            if m_tr_api and verb == "GET":
                tl = self.service.forensics.get_trace_timeline(auth, trace_id=m_tr_api.group(1))
                if tl is None:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Trace not found in authorized scope.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                return 200, resp_headers, tl

            if path == "/ops" and verb == "GET":
                data = self.service.list_review_queues(auth)
                html_body = render_ops_dashboard_html(
                    actor_id=auth.actor_id,
                    role=data["role"],
                    tenant_scope=data["tenant_scope"],
                    queues=data["queues"],
                )
                hdrs_out = {**SECURITY_HEADERS, "X-Trace-Id": auth.trace_id}
                return 200, hdrs_out, html_body

            m_tr_html = _TRACE_HTML_RE.match(path)
            if m_tr_html and verb == "GET":
                tl = self.service.forensics.get_trace_timeline(auth, trace_id=m_tr_html.group(1))
                if tl is None:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Trace not found in authorized scope.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                html_body = render_trace_timeline_html(tl)
                hdrs_out = {**SECURITY_HEADERS, "X-Trace-Id": auth.trace_id}
                return 200, hdrs_out, html_body

            return 404, resp_headers, SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Ops Console route '{path}' not found.",
                trace_id=auth.trace_id,
            ).to_dict()

        except RuntimeErrorException as exc:
            if exc.internal_reason == "stale_state_conflict":
                return 409, resp_headers, exc.error.to_dict()
            return exc.error.http_status, resp_headers, exc.error.to_dict()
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
        if resp_body is None:
            raw_out = b""
        elif isinstance(resp_body, str):
            raw_out = resp_body.encode("utf-8")
        else:
            raw_out = json.dumps(resp_body, ensure_ascii=False).encode("utf-8")
        resp_headers["Content-Length"] = str(len(raw_out))
        start_response(f"{status} {reason}", list(resp_headers.items()))
        return [raw_out]

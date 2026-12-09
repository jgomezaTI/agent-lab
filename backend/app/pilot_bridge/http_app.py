from __future__ import annotations

from http import HTTPStatus
import json
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.mcp.auth import JwtRuntimeTokenVerifier
from backend.app.mcp.errors import RuntimeErrorException, SemanticRuntimeError
from backend.app.mcp.ports import RuntimeTokenVerifierPort
from backend.app.observability.health import HealthProbeEvaluator

from .service import PilotProductBridgeService


class PilotBridgeHTTPApp:
    """Standalone zero-dependency WSGI HTTP service for the Pilot Product Operational Bridge (008 FR-001..FR-003)."""

    def __init__(
        self,
        *,
        service: PilotProductBridgeService,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        self.service = service
        self.verifier = verifier
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="pilot_bridge",
            checks={"pilot_bridge": lambda: (True, "ready")},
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
                )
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

            if verb != "POST":
                return 405, resp_headers, SemanticRuntimeError(
                    category="validation_error",
                    retryable=False,
                    safe_message=f"Method {verb} not allowed.",
                    trace_id=auth.trace_id,
                ).to_dict()

            parsed = self._decode_body(body)
            if not isinstance(parsed, dict) or not isinstance(parsed.get("arguments"), dict):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="Bridge request must be a JSON object containing 'arguments'.",
                        trace_id=auth.trace_id,
                    )
                )
            self._reject_extra(parsed, frozenset({"arguments"}), trace_id=auth.trace_id, name="BridgeEnvelope")
            args = parsed["arguments"]

            if path == "/v1/bridge/get_entity_state":
                self._reject_extra(args, frozenset({"entity_id", "entity_type"}), trace_id=auth.trace_id, name="GetEntityStateArgs")
                res = self.service.get_entity_state(
                    auth,
                    entity_id=str(args.get("entity_id", "")),
                    entity_type=args.get("entity_type"),
                )
                return 200, resp_headers, res.to_dict()

            if path == "/v1/bridge/get_milestone_dates":
                self._reject_extra(args, frozenset({"scope_id"}), trace_id=auth.trace_id, name="GetMilestoneDatesArgs")
                res = self.service.get_milestone_dates(auth, scope_id=str(args.get("scope_id", "")))
                return 200, resp_headers, res.to_dict()

            if path == "/v1/bridge/list_pending_items":
                self._reject_extra(args, frozenset({"target_actor_id"}), trace_id=auth.trace_id, name="ListPendingItemsArgs")
                res = self.service.list_pending_items(auth, target_actor_id=args.get("target_actor_id"))
                return 200, resp_headers, res.to_dict()

            if path == "/v1/bridge/apply_confirmed_batch_update":
                self._reject_extra(
                    args,
                    frozenset({"preview_id", "preview_digest", "compensation_policy", "items"}),
                    trace_id=auth.trace_id,
                    name="BatchWriteArgs",
                )
                raw_items = args.get("items")
                if not isinstance(raw_items, list):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="BatchWriteArgs 'items' must be a list of objects.",
                            trace_id=auth.trace_id,
                        )
                    )
                for idx, item in enumerate(raw_items):
                    if not isinstance(item, dict):
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="validation_error",
                                retryable=True,
                                safe_message=f"BatchWriteItem[{idx}] must be a JSON object.",
                                trace_id=auth.trace_id,
                            )
                        )
                    self._reject_extra(
                        item,
                        frozenset({"record_id", "updates"}),
                        trace_id=auth.trace_id,
                        name=f"BatchWriteItem[{idx}]",
                    )
                    if not isinstance(item.get("updates"), dict):
                        raise RuntimeErrorException(
                            SemanticRuntimeError(
                                category="validation_error",
                                retryable=True,
                                safe_message=f"BatchWriteItem[{idx}].updates must be a JSON object.",
                                trace_id=auth.trace_id,
                            )
                        )
                receipt = self.service.apply_confirmed_batch_update(
                    auth,
                    preview_id=str(args.get("preview_id", "")),
                    preview_digest=str(args.get("preview_digest", "")),
                    compensation_policy=str(args.get("compensation_policy", "")),
                    items=raw_items,
                )
                return 200, resp_headers, receipt.to_dict()

            return 404, resp_headers, SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Bridge operation '{path}' is not approved.",
                trace_id=auth.trace_id,
            ).to_dict()

        except RuntimeErrorException as exc:
            return exc.error.http_status, resp_headers, exc.error.to_dict()
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            return 400, resp_headers, SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message=str(exc),
                trace_id=trace_fallback,
            ).to_dict()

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

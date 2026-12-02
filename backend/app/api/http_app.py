from __future__ import annotations

from http import HTTPStatus
import json
import re
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.api.auth import (
    AuthenticationError,
    AuthorizationError,
    StaticTokenAuthenticator,
)
from backend.app.api.service import ControlPlaneService, ValidationError
from backend.app.orchestration.scheduler import QueueFullError
from backend.app.storage.sqlite_store import ConflictError, FourEyesViolationError, NotFoundError

_RUN_ID_RE = re.compile(r"^/v1/provisioning/runs/([^/]+)$")
_RUN_SUB_RE = re.compile(r"^/v1/provisioning/runs/([^/]+)/(summary|clarifications|cancel|approve|reject|audit)$")


class ControlPlaneHTTPApp:
    """Zero-dependency stdlib WSGI JSON application implementing `control-plane-api.openapi.json`."""

    def __init__(
        self,
        *,
        service: ControlPlaneService,
        authenticator: StaticTokenAuthenticator,
    ) -> None:
        self.service = service
        self.authenticator = authenticator

    def handle_request(
        self,
        method: str,
        raw_path: str,
        *,
        headers: Mapping[str, str] | None = None,
        body: bytes | str | dict[str, Any] | None = None,
        now_iso: str | None = None,
    ) -> tuple[int, dict[str, str], dict[str, Any]]:
        """Dispatch a single HTTP request and return `(status_code, response_headers, json_body)`."""
        resp_headers = {"Content-Type": "application/json; charset=utf-8"}
        verb = method.upper()
        parsed = urlsplit(raw_path)
        path = parsed.path.rstrip("/") or "/"
        query = parse_qs(parsed.query)

        try:
            actor = self.authenticator.authenticate_headers(headers or {})
            parsed_body = self._decode_body(body)

            if path == "/v1/provisioning/runs":
                if verb == "POST":
                    result = self.service.create_run(actor, parsed_body if parsed_body is not None else {})
                    return 202, resp_headers, result
                if verb == "GET":
                    raw_states = query.get("states", [])
                    states: set[str] | None = None
                    if raw_states:
                        states = {s.strip() for item in raw_states for s in item.split(",") if s.strip()}
                    result = self.service.list_runs(actor, states=states)
                    return 200, resp_headers, result
                return 405, resp_headers, {"error": "method_not_allowed", "detail": f"{verb} not allowed on {path}"}

            m_run = _RUN_ID_RE.match(path)
            if m_run:
                run_id = m_run.group(1)
                if verb == "GET":
                    return 200, resp_headers, self.service.get_run(actor, run_id)
                return 405, resp_headers, {"error": "method_not_allowed", "detail": f"{verb} not allowed on {path}"}

            m_sub = _RUN_SUB_RE.match(path)
            if m_sub:
                run_id, sub = m_sub.group(1), m_sub.group(2)
                if sub == "summary" and verb == "GET":
                    return 200, resp_headers, self.service.get_summary(actor, run_id)
                if sub == "audit" and verb == "GET":
                    return 200, resp_headers, self.service.get_audit(actor, run_id)
                if sub == "clarifications" and verb == "POST":
                    return (
                        202,
                        resp_headers,
                        self.service.submit_clarifications(
                            actor, run_id, parsed_body if parsed_body is not None else {}, now_iso=now_iso
                        ),
                    )
                if sub == "cancel" and verb == "POST":
                    return 200, resp_headers, self.service.cancel_run(actor, run_id, parsed_body)
                if sub == "approve" and verb == "POST":
                    return (
                        200,
                        resp_headers,
                        self.service.approve_run(
                            actor, run_id, parsed_body if parsed_body is not None else {}, now_iso=now_iso
                        ),
                    )
                if sub == "reject" and verb == "POST":
                    return (
                        200,
                        resp_headers,
                        self.service.reject_run(
                            actor, run_id, parsed_body if parsed_body is not None else {}, now_iso=now_iso
                        ),
                    )
                return 405, resp_headers, {"error": "method_not_allowed", "detail": f"{verb} not allowed on {path}"}

            return 404, resp_headers, {"error": "not_found", "detail": f"route '{path}' not found"}

        except AuthenticationError as exc:
            return 401, resp_headers, {"error": "unauthorized", "detail": str(exc)}
        except (AuthorizationError, FourEyesViolationError) as exc:
            return 403, resp_headers, {"error": "forbidden", "detail": str(exc)}
        except NotFoundError as exc:
            return 404, resp_headers, {"error": "not_found", "detail": str(exc)}
        except (ValidationError, ValueError, json.JSONDecodeError) as exc:
            return 400, resp_headers, {"error": "bad_request", "detail": str(exc)}
        except ConflictError as exc:
            return 409, resp_headers, {"error": "conflict", "detail": str(exc)}
        except QueueFullError as exc:
            return 429, resp_headers, {"error": "too_many_requests", "detail": str(exc)}

    def __call__(
        self,
        environ: Mapping[str, Any],
        start_response: Callable[[str, list[tuple[str, str]]], Any],
    ) -> list[bytes]:
        method = str(environ.get("REQUEST_METHOD", "GET"))
        path = str(environ.get("PATH_INFO", "/"))
        query = str(environ.get("QUERY_STRING", ""))
        full_path = f"{path}?{query}" if query else path

        headers: dict[str, str] = {}
        for k, v in environ.items():
            if k.startswith("HTTP_"):
                header_name = k[5:].replace("_", "-")
                headers[header_name] = str(v)
        if "CONTENT_TYPE" in environ:
            headers["Content-Type"] = str(environ["CONTENT_TYPE"])

        content_length = int(environ.get("CONTENT_LENGTH") or 0)
        raw_body = environ["wsgi.input"].read(content_length) if content_length > 0 and "wsgi.input" in environ else b""

        status_code, resp_headers, payload = self.handle_request(
            method, full_path, headers=headers, body=raw_body
        )
        reason = HTTPStatus(status_code).phrase
        encoded = json.dumps(payload, sort_keys=True).encode("utf-8")
        resp_headers["Content-Length"] = str(len(encoded))
        start_response(f"{status_code} {reason}", list(resp_headers.items()))
        return [encoded]

    @staticmethod
    def _decode_body(body: bytes | str | dict[str, Any] | None) -> Any:
        if body is None:
            return None
        if isinstance(body, dict):
            return body
        if isinstance(body, bytes):
            if not body.strip():
                return None
            return json.loads(body.decode("utf-8"))
        if isinstance(body, str):
            if not body.strip():
                return None
            return json.loads(body)
        raise ValidationError("unsupported request body type")

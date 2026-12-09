from __future__ import annotations

import base64
from http import HTTPStatus
import json
import re
from typing import Any, Callable, Mapping
from urllib.parse import parse_qs, urlsplit

from backend.app.knowledge.jobs import AsyncIngestionJobQueue
from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.service import KnowledgeService
from backend.app.observability.health import HealthProbeEvaluator
from backend.app.observability.metrics import MetricsRegistry

from .auth import JwtRuntimeTokenVerifier
from .errors import RuntimeErrorException, SemanticRuntimeError
from .knowledge_jsonrpc import KnowledgeMCPJsonRpcHandler
from .ports import RuntimeTokenVerifierPort

_SECTION_RE = re.compile(r"^/v1/knowledge/sections/([^/]+)$")
_RETIRE_RE = re.compile(r"^/v1/knowledge/documents/([^/]+)/versions/([^/]+)/retire$")
_REINDEX_RE = re.compile(r"^/v1/knowledge/documents/([^/]+)/versions/([^/]+)/reindex$")
_JOB_RE = re.compile(r"^/v1/knowledge/jobs/([^/]+)$")
_AUDIT_RE = re.compile(r"^/v1/knowledge/audit/([^/]+)$")


class KnowledgeHTTPApp:
    """Zero-dependency stdlib WSGI application exposing Knowledge MCP Streamable HTTP & REST."""

    def __init__(
        self,
        *,
        service: KnowledgeService,
        verifier: RuntimeTokenVerifierPort | JwtRuntimeTokenVerifier,
        server_name: str = "agentlab_knowledge_mcp_v1",
        job_queue: AsyncIngestionJobQueue | None = None,
        metrics: MetricsRegistry | None = None,
        health_evaluator: HealthProbeEvaluator | None = None,
    ) -> None:
        self.service = service
        self.verifier = verifier
        self.server_name = server_name
        self.job_queue = job_queue
        self.metrics = metrics or MetricsRegistry(service_name="knowledge-mcp")
        self.health_evaluator = health_evaluator or HealthProbeEvaluator(
            plane="knowledge_mcp",
            checks={"knowledge_store": lambda: (True, self.server_name)},
        )
        self.jsonrpc = KnowledgeMCPJsonRpcHandler(service, server_name=server_name)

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

        if path == "/v1/knowledge/health" and verb == "GET":
            return 200, resp_headers, {"status": "ok", "server_name": self.server_name}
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
                self.service.store.append_audit_event(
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

            if path == "/mcp":
                if verb == "POST":
                    status, extra_hdrs, resp_body = self.jsonrpc.handle_payload(auth, self._decode_body(body))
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

            if path == "/v1/knowledge/search" and verb == "POST":
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Search request body must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"product_id", "product_version", "locale", "query", "top_k", "max_context_tokens"}),
                    trace_id=auth.trace_id,
                    name="KnowledgeSearchRequest",
                )
                return 200, resp_headers, self.jsonrpc.invoke_knowledge_tool(auth, "search_product_knowledge", parsed)

            m_sec = _SECTION_RE.match(path)
            if m_sec and verb == "GET":
                args = {
                    "section_id": m_sec.group(1),
                    "product_id": query.get("product_id", [""])[0],
                    "product_version": query.get("product_version", [""])[0],
                    "locale": query.get("locale", [""])[0],
                    "document_id": query.get("document_id", [""])[0],
                }
                return 200, resp_headers, self.jsonrpc.invoke_knowledge_tool(
                    auth, "get_document_section", args, require_document_id=False
                )

            if path == "/v1/knowledge/products" and verb == "GET":
                return 200, resp_headers, self.jsonrpc.invoke_knowledge_tool(auth, "list_supported_products", {})

            if path == "/v1/knowledge/versions" and verb == "GET":
                prod_id = query.get("product_id", [""])[0]
                return 200, resp_headers, self.jsonrpc.invoke_knowledge_tool(
                    auth, "get_product_versions", {"product_id": prod_id}
                )

            if path == "/v1/knowledge/documents/ingest" and verb == "POST":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Document ingestion requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="ingest_role_denied",
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Ingest request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset(
                        {
                            "document_id",
                            "product_id",
                            "product_version",
                            "locale",
                            "title",
                            "classification",
                            "source_format",
                            "source_uri",
                            "content_base64",
                            "publish",
                            "effective_from",
                            "effective_until",
                        }
                    ),
                    trace_id=auth.trace_id,
                    name="IngestDocumentRequest",
                )
                req_fields = (
                    "document_id",
                    "product_id",
                    "product_version",
                    "locale",
                    "title",
                    "classification",
                    "source_format",
                    "source_uri",
                    "content_base64",
                )
                missing = [f for f in req_fields if not str(parsed.get(f, "")).strip()]
                if missing:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message=f"Ingest request missing required fields: {', '.join(missing)}.",
                            trace_id=auth.trace_id,
                        )
                    )
                if str(parsed["product_id"]) != auth.product_id:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Cannot ingest documents outside caller product scope.",
                            trace_id=auth.trace_id,
                        )
                    )
                try:
                    raw_bytes = base64.b64decode(str(parsed["content_base64"]), validate=True)
                except Exception as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="content_base64 must be valid base64.",
                            trace_id=auth.trace_id,
                        )
                    ) from exc

                res = self.service.ingest_document(
                    document_id=str(parsed["document_id"]),
                    tenant_id=auth.customer_id,
                    product_id=str(parsed["product_id"]),
                    product_version=str(parsed["product_version"]),
                    locale=str(parsed["locale"]),
                    title=str(parsed["title"]),
                    classification=str(parsed["classification"]),
                    source_format=str(parsed["source_format"]),
                    source_uri=str(parsed["source_uri"]),
                    raw_bytes=raw_bytes,
                    owner=auth.actor_id,
                    actor_role=role,
                    trace_id=auth.trace_id,
                    publish=bool(parsed.get("publish", True)),
                    effective_from=parsed.get("effective_from"),
                    effective_until=parsed.get("effective_until"),
                )
                doc_status = res["document"]["lifecycle_status"]
                if doc_status in {"failed_unreadable", "quarantined_suspicious"}:
                    return 422, resp_headers, res
                return 200, resp_headers, res

            m_retire = _RETIRE_RE.match(path)
            if m_retire and verb == "POST":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Document retirement requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        )
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict) or not str(parsed.get("reason", "")).strip():
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Retire request requires non-empty 'reason'.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"reason"}),
                    trace_id=auth.trace_id,
                    name="RetireVersionRequest",
                )
                res = self.service.retire_version(
                    tenant_id=auth.customer_id,
                    product_id=auth.product_id,
                    document_id=m_retire.group(1),
                    product_version=m_retire.group(2),
                    actor_id=auth.actor_id,
                    actor_role=role,
                    trace_id=auth.trace_id,
                    reason=str(parsed["reason"]).strip(),
                )
                if res["updated_rows"] == 0:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Document version not found in authorized scope.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                return 200, resp_headers, res

            if path == "/v1/knowledge/jobs/ingest" and verb == "POST":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Async ingestion requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        )
                    )
                if self.job_queue is None:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message="Async ingestion job queue is not configured.",
                            trace_id=auth.trace_id,
                        )
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Async ingest request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset(
                        {
                            "document_id",
                            "product_id",
                            "product_version",
                            "locale",
                            "title",
                            "classification",
                            "source_format",
                            "source_uri",
                            "content_base64",
                            "publish",
                            "effective_from",
                            "effective_until",
                        }
                    ),
                    trace_id=auth.trace_id,
                    name="AsyncIngestJobRequest",
                )
                req_fields = (
                    "document_id",
                    "product_id",
                    "product_version",
                    "locale",
                    "title",
                    "classification",
                    "source_format",
                    "source_uri",
                    "content_base64",
                )
                missing = [f for f in req_fields if f not in parsed or (f != "content_base64" and not str(parsed.get(f, "")).strip())]
                if missing:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message=f"Async ingest request missing required fields: {', '.join(missing)}.",
                            trace_id=auth.trace_id,
                        )
                    )
                if str(parsed["product_id"]) != auth.product_id:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Cannot enqueue ingestion outside caller product scope.",
                            trace_id=auth.trace_id,
                        )
                    )
                try:
                    raw_bytes = base64.b64decode(str(parsed["content_base64"]), validate=True)
                except Exception as exc:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="content_base64 must be valid base64.",
                            trace_id=auth.trace_id,
                        )
                    ) from exc
                job = self.job_queue.enqueue_ingest(
                    document_id=str(parsed["document_id"]),
                    tenant_id=auth.customer_id,
                    product_id=str(parsed["product_id"]),
                    product_version=str(parsed["product_version"]),
                    locale=str(parsed["locale"]),
                    title=str(parsed["title"]),
                    classification=str(parsed["classification"]),
                    source_format=str(parsed["source_format"]),
                    source_uri=str(parsed["source_uri"]),
                    raw_bytes=raw_bytes,
                    owner=auth.actor_id,
                    actor_role=role,
                    trace_id=auth.trace_id,
                    publish=bool(parsed.get("publish", True)),
                    effective_from=parsed.get("effective_from"),
                    effective_until=parsed.get("effective_until"),
                )
                return 202, resp_headers, job.to_dict()

            if path == "/v1/knowledge/jobs/dead-letter" and verb == "GET":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Dead-letter inspection requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        )
                    )
                if self.job_queue is None:
                    return 200, resp_headers, {"jobs": []}
                jobs = self.job_queue.list_dead_letter(tenant_id=auth.customer_id, product_id=auth.product_id)
                return 200, resp_headers, {"jobs": [j.to_dict() for j in jobs]}

            m_job = _JOB_RE.match(path)
            if m_job and verb == "GET":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Job inspection requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        ),
                        internal_reason="job_inspect_role_denied",
                    )
                if self.job_queue is None:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Job not found.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                job = self.job_queue.get_job(
                    tenant_id=auth.customer_id,
                    product_id=auth.product_id,
                    job_id=m_job.group(1),
                )
                if job is None:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Job not found in authorized scope.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                return 200, resp_headers, job.to_dict()

            m_reindex = _REINDEX_RE.match(path)
            if m_reindex and verb == "POST":
                role = resolve_product_role(auth.roles)
                if role not in {"operator", "customer_admin"}:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="permission_denied",
                            retryable=False,
                            safe_message="Document re-indexing requires customer_admin or operator role.",
                            trace_id=auth.trace_id,
                        )
                    )
                if self.job_queue is None:
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="tool_unavailable",
                            retryable=False,
                            safe_message="Async ingestion job queue is not configured.",
                            trace_id=auth.trace_id,
                        )
                    )
                parsed = self._decode_body(body)
                if not isinstance(parsed, dict):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Reindex request must be a JSON object.",
                            trace_id=auth.trace_id,
                        )
                    )
                self._reject_extra(
                    parsed,
                    frozenset({"locale", "reason", "embedding_model_version"}),
                    trace_id=auth.trace_id,
                    name="ReindexVersionRequest",
                )
                loc = str(parsed.get("locale", "")).strip()
                reason = str(parsed.get("reason", "")).strip()
                if not (loc and reason):
                    raise RuntimeErrorException(
                        SemanticRuntimeError(
                            category="validation_error",
                            retryable=True,
                            safe_message="Reindex request requires 'locale' and 'reason'.",
                            trace_id=auth.trace_id,
                        )
                    )
                try:
                    job = self.job_queue.enqueue_reindex(
                        tenant_id=auth.customer_id,
                        product_id=auth.product_id,
                        document_id=m_reindex.group(1),
                        product_version=m_reindex.group(2),
                        locale=loc,
                        actor_id=auth.actor_id,
                        actor_role=role,
                        trace_id=auth.trace_id,
                        reason=reason,
                        embedding_model_version=parsed.get("embedding_model_version"),
                    )
                except FileNotFoundError:
                    return 404, resp_headers, SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Custodied artifact for document version not found.",
                        trace_id=auth.trace_id,
                    ).to_dict()
                return 202, resp_headers, job.to_dict()

            m_audit = _AUDIT_RE.match(path)
            if m_audit and verb == "GET":
                role = resolve_product_role(auth.roles)
                events = self.service.store.query_audit_by_trace(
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

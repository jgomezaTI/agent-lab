from __future__ import annotations

import json
import threading
from typing import Any
import uuid

from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.service import KnowledgeService

from .auth import RuntimeAuthContext
from .errors import RuntimeErrorException, SemanticRuntimeError
from .jsonrpc import SUPPORTED_MCP_PROTOCOL_VERSIONS

KNOWLEDGE_MCP_TOOLS: tuple[dict[str, Any], ...] = (
    {
        "name": "search_product_knowledge",
        "description": "Read-only hybrid search over versioned product manuals with mandatory scope and role filtering.",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["product_id", "product_version", "locale", "query"],
            "properties": {
                "product_id": {"type": "string", "minLength": 1},
                "product_version": {"type": "string", "minLength": 1},
                "locale": {"type": "string", "minLength": 2},
                "query": {"type": "string", "minLength": 1},
                "top_k": {"type": "integer", "minimum": 1, "maximum": 20},
                "max_context_tokens": {"type": "integer", "minimum": 64, "maximum": 16384},
            },
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "get_document_section",
        "description": "Retrieve a single authorized document section with verifiable citation metadata.",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["product_id", "product_version", "locale", "document_id", "section_id"],
            "properties": {
                "product_id": {"type": "string", "minLength": 1},
                "product_version": {"type": "string", "minLength": 1},
                "locale": {"type": "string", "minLength": 2},
                "document_id": {"type": "string", "minLength": 1},
                "section_id": {"type": "string", "minLength": 1},
            },
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "list_supported_products",
        "description": "List products with published documentation accessible to the caller's tenant and role.",
        "inputSchema": {"type": "object", "additionalProperties": False, "properties": {}},
        "annotations": {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False},
    },
    {
        "name": "get_product_versions",
        "description": "List published manual versions for an authorized product.",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["product_id"],
            "properties": {"product_id": {"type": "string", "minLength": 1}},
        },
        "annotations": {"readOnlyHint": True, "idempotentHint": True, "openWorldHint": False},
    },
)


_TOOL_ALLOWED_ARGS: dict[str, frozenset[str]] = {
    "search_product_knowledge": frozenset(
        {"product_id", "product_version", "locale", "query", "top_k", "max_context_tokens"}
    ),
    "get_document_section": frozenset({"product_id", "product_version", "locale", "document_id", "section_id"}),
    "list_supported_products": frozenset(),
    "get_product_versions": frozenset({"product_id"}),
}


class KnowledgeMCPJsonRpcHandler:
    """Read-only Knowledge MCP Streamable HTTP JSON-RPC 2.0 dispatcher (FR-003, FR-004)."""

    def __init__(self, service: KnowledgeService, *, server_name: str = "agentlab_knowledge_mcp_v1") -> None:
        self.service = service
        self.server_name = server_name
        self._lock = threading.Lock()
        self._sessions: dict[str, dict[str, Any]] = {}

    def close_session(self, session_id: str) -> bool:
        with self._lock:
            return self._sessions.pop(session_id, None) is not None

    def _validate_scope_and_role(
        self,
        auth: RuntimeAuthContext,
        *,
        requested_product_id: str | None = None,
        action: str,
    ) -> str:
        try:
            role = resolve_product_role(auth.roles)
        except PermissionError as exc:
            self.service.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": "unknown",
                    "action": action,
                    "outcome": "denied",
                    "metadata": {"reason": str(exc)},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Caller lacks an authorized product role for Knowledge MCP.",
                    trace_id=auth.trace_id,
                ),
                internal_reason=str(exc),
            ) from exc

        if requested_product_id is not None and requested_product_id != auth.product_id:
            self.service.store.append_audit_event(
                {
                    "trace_id": auth.trace_id,
                    "tenant_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "actor_id": auth.actor_id,
                    "role": role,
                    "action": action,
                    "outcome": "denied",
                    "metadata": {"reason": "cross_product_scope_mismatch", "requested_product_id": requested_product_id},
                }
            )
            raise RuntimeErrorException(
                SemanticRuntimeError(
                    category="permission_denied",
                    retryable=False,
                    safe_message="Requested product_id is outside the caller's authorized scope.",
                    trace_id=auth.trace_id,
                ),
                internal_reason="cross_product_scope_mismatch",
            )
        return role

    def invoke_knowledge_tool(
        self,
        auth: RuntimeAuthContext,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        require_document_id: bool = True,
    ) -> dict[str, Any]:
        if tool_name in _TOOL_ALLOWED_ARGS:
            extra = sorted(set(arguments.keys()) - _TOOL_ALLOWED_ARGS[tool_name])
            if extra:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message=f"{tool_name} contains unexpected arguments: {', '.join(extra)}.",
                        trace_id=auth.trace_id,
                        hint={"invalid_fields": extra},
                    ),
                    internal_reason=f"unexpected_tool_args:{tool_name}:{','.join(extra)}",
                )

        if tool_name == "list_supported_products":
            role = self._validate_scope_and_role(auth, action="list_supported_products")
            products = self.service.list_supported_products(
                tenant_id=auth.customer_id,
                product_id=auth.product_id,
                role=role,
                actor_id=auth.actor_id,
                trace_id=auth.trace_id,
            )
            # Restrict listing strictly to caller's authorized product scope
            scoped = [p for p in products if p["product_id"] == auth.product_id]
            return {"trace_id": auth.trace_id, "products": scoped}

        if tool_name == "get_product_versions":
            prod_id = str(arguments.get("product_id", "")).strip()
            if not prod_id:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="get_product_versions requires explicit 'product_id'.",
                        trace_id=auth.trace_id,
                    ),
                    internal_reason="missing_product_id",
                )
            role = self._validate_scope_and_role(auth, requested_product_id=prod_id, action="get_product_versions")
            versions = self.service.get_product_versions(
                tenant_id=auth.customer_id,
                product_id=prod_id,
                role=role,
                actor_id=auth.actor_id,
                trace_id=auth.trace_id,
            )
            return {"trace_id": auth.trace_id, "product_id": prod_id, "versions": versions}

        if tool_name == "search_product_knowledge":
            prod_id = str(arguments.get("product_id", "")).strip()
            prod_ver = str(arguments.get("product_version", "")).strip()
            locale = str(arguments.get("locale", "")).strip()
            query = str(arguments.get("query", "")).strip()
            if not (prod_id and prod_ver and locale and query):
                self.service.store.append_audit_event(
                    {
                        "trace_id": auth.trace_id,
                        "tenant_id": auth.customer_id,
                        "product_id": auth.product_id,
                        "actor_id": auth.actor_id,
                        "role": ",".join(sorted(auth.roles)),
                        "action": "search_product_knowledge",
                        "outcome": "denied",
                        "metadata": {"reason": "missing_mandatory_context_filter"},
                    }
                )
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message="search_product_knowledge requires explicit product_id, product_version, locale, and query.",
                        trace_id=auth.trace_id,
                    ),
                    internal_reason="missing_mandatory_context_filter",
                )
            role = self._validate_scope_and_role(auth, requested_product_id=prod_id, action="search_product_knowledge")
            top_k = max(1, min(int(arguments.get("top_k", 5)), 20))
            max_tokens = max(64, min(int(arguments.get("max_context_tokens", 2048)), 16384))
            qctx = self.service.build_query_context(
                tenant_id=auth.customer_id,
                product_id=prod_id,
                product_version=prod_ver,
                locale=locale,
                role=role,
                trace_id=auth.trace_id,
                actor_id=auth.actor_id,
            )
            return self.service.search(
                query_context=qctx,
                query=query,
                top_k=top_k,
                max_context_tokens=max_tokens,
            )

        if tool_name == "get_document_section":
            prod_id = str(arguments.get("product_id", "")).strip()
            prod_ver = str(arguments.get("product_version", "")).strip()
            locale = str(arguments.get("locale", "")).strip()
            doc_id = str(arguments.get("document_id", "")).strip()
            sec_id = str(arguments.get("section_id", "")).strip()
            if not (prod_id and prod_ver and locale and sec_id) or (require_document_id and not doc_id):
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="validation_error",
                        retryable=True,
                        safe_message=(
                            "get_document_section requires product_id, product_version, locale, document_id, and section_id."
                            if require_document_id
                            else "get_document_section requires product_id, product_version, locale, and section_id."
                        ),
                        trace_id=auth.trace_id,
                    ),
                    internal_reason="missing_section_filters",
                )
            role = self._validate_scope_and_role(auth, requested_product_id=prod_id, action="get_document_section")
            qctx = self.service.build_query_context(
                tenant_id=auth.customer_id,
                product_id=prod_id,
                product_version=prod_ver,
                locale=locale,
                role=role,
                trace_id=auth.trace_id,
                actor_id=auth.actor_id,
            )
            section = self.service.get_section(
                query_context=qctx,
                section_id=sec_id,
                document_id=doc_id or None,
            )
            if section is None:
                raise RuntimeErrorException(
                    SemanticRuntimeError(
                        category="tool_unavailable",
                        retryable=False,
                        safe_message="Requested document section is not available in the authorized scope.",
                        trace_id=auth.trace_id,
                    ),
                    internal_reason=f"section_not_found_or_denied:{sec_id}",
                )
            return section

        raise RuntimeErrorException(
            SemanticRuntimeError(
                category="tool_unavailable",
                retryable=False,
                safe_message=f"Unknown read-only Knowledge MCP tool: {tool_name}",
                trace_id=auth.trace_id,
            ),
            internal_reason=f"unknown_knowledge_tool:{tool_name}",
        )

    def handle_payload(
        self,
        auth: RuntimeAuthContext,
        payload: Any,
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0" or not isinstance(payload.get("method"), str):
            err = SemanticRuntimeError(
                category="validation_error",
                retryable=True,
                safe_message="Invalid JSON-RPC 2.0 request envelope.",
                trace_id=auth.trace_id,
            )
            return 200, {}, {
                "jsonrpc": "2.0",
                "id": payload.get("id") if isinstance(payload, dict) else None,
                "error": {"code": -32600, "message": err.safe_message, "data": err.to_dict()},
            }

        req_id = payload.get("id")
        method = payload["method"]
        params = payload.get("params") if isinstance(payload.get("params"), dict) else {}

        if method == "notifications/initialized":
            return 202, {}, None

        if method == "initialize":
            req_proto = str(params.get("protocolVersion", SUPPORTED_MCP_PROTOCOL_VERSIONS[0]))
            negotiated = req_proto if req_proto in SUPPORTED_MCP_PROTOCOL_VERSIONS else SUPPORTED_MCP_PROTOCOL_VERSIONS[0]
            sid = auth.session_id or f"kmcps_{uuid.uuid4().hex[:16]}"
            with self._lock:
                self._sessions[sid] = {"actor_id": auth.actor_id, "tenant_id": auth.customer_id}
            return (
                200,
                {"Mcp-Session-Id": sid, "MCP-Protocol-Version": negotiated},
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": negotiated,
                        "capabilities": {"tools": {"listChanged": False}},
                        "serverInfo": {"name": self.server_name, "version": "0.1.0"},
                    },
                },
            )

        if method == "ping":
            return 200, {}, {"jsonrpc": "2.0", "id": req_id, "result": {}}

        if method == "tools/list":
            return 200, {}, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"tools": list(KNOWLEDGE_MCP_TOOLS), "trace_id": auth.trace_id},
            }

        if method == "tools/call":
            tool_name = str(params.get("name", "")).strip()
            arguments = params.get("arguments")
            if not tool_name or not isinstance(arguments, dict):
                err = SemanticRuntimeError(
                    category="validation_error",
                    retryable=True,
                    safe_message="tools/call requires string 'name' and object 'arguments'.",
                    trace_id=auth.trace_id,
                )
                return 200, {}, {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": err.jsonrpc_code, "message": err.safe_message, "data": err.to_dict()},
                }
            try:
                structured = self.invoke_knowledge_tool(auth, tool_name, arguments)
            except RuntimeErrorException as exc:
                err_dict = exc.error.to_dict()
                return 200, {}, {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": True,
                        "content": [{"type": "text", "text": json.dumps(err_dict, ensure_ascii=False)}],
                        "structuredContent": err_dict,
                    },
                }

            return 200, {}, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "isError": False,
                    "content": [{"type": "text", "text": json.dumps(structured, ensure_ascii=False)}],
                    "structuredContent": structured,
                },
            }

        err = SemanticRuntimeError(
            category="tool_unavailable",
            retryable=False,
            safe_message=f"Unsupported Knowledge MCP method: {method}",
            trace_id=auth.trace_id,
        )
        return 200, {}, {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": err.safe_message, "data": err.to_dict()},
        }

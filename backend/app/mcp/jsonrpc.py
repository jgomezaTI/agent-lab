from __future__ import annotations

import json
import threading
from typing import Any
import uuid

from .auth import RuntimeAuthContext
from .errors import RuntimeErrorException, SemanticRuntimeError
from .runtime import GovernedMCPRuntime

SUPPORTED_MCP_PROTOCOL_VERSIONS = ("2025-03-26", "2024-11-05")


class MCPJsonRpcHandler:
    """MCP Streamable HTTP JSON-RPC 2.0 dispatcher over transport-neutral `GovernedMCPRuntime` (FR-001)."""

    def __init__(self, runtime: GovernedMCPRuntime) -> None:
        self.runtime = runtime
        self._lock = threading.Lock()
        self._sessions: dict[str, dict[str, Any]] = {}

    def close_session(self, session_id: str) -> bool:
        with self._lock:
            return self._sessions.pop(session_id, None) is not None

    def handle_payload(
        self,
        auth: RuntimeAuthContext,
        payload: Any,
        *,
        cancel_event: threading.Event | None = None,
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        """Handle a JSON-RPC 2.0 request/notification; return `(http_status, extra_headers, json_body_or_none)`."""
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
            requested_proto = str(params.get("protocolVersion", SUPPORTED_MCP_PROTOCOL_VERSIONS[0]))
            negotiated = (
                requested_proto
                if requested_proto in SUPPORTED_MCP_PROTOCOL_VERSIONS
                else SUPPORTED_MCP_PROTOCOL_VERSIONS[0]
            )
            session_id = auth.session_id or f"mcps_{uuid.uuid4().hex[:16]}"
            with self._lock:
                self._sessions[session_id] = {
                    "customer_id": auth.customer_id,
                    "product_id": auth.product_id,
                    "environment": auth.environment,
                    "actor_id": auth.actor_id,
                    "protocol_version": negotiated,
                }
            return (
                200,
                {
                    "Mcp-Session-Id": session_id,
                    "MCP-Protocol-Version": negotiated,
                },
                {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "protocolVersion": negotiated,
                        "capabilities": {
                            "tools": {"listChanged": True},
                        },
                        "serverInfo": {
                            "name": self.runtime.config.runtime_id,
                            "version": "0.1.0",
                        },
                    },
                },
            )

        if method == "ping":
            return 200, {}, {"jsonrpc": "2.0", "id": req_id, "result": {}}

        if method == "tools/list":
            try:
                descriptors = self.runtime.list_tools(auth)
            except RuntimeErrorException as exc:
                return 200, {}, {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {
                        "code": exc.error.jsonrpc_code,
                        "message": exc.error.safe_message,
                        "data": exc.error.to_dict(),
                    },
                }
            mcp_tools = [
                {
                    "name": d["name"],
                    "description": d["description"],
                    "inputSchema": d["input_schema"],
                    "outputSchema": d["output_schema"],
                    "annotations": {
                        "readOnlyHint": d["risk_level"] in {"read_only", "sensitive_read"},
                        "idempotentHint": d["idempotent"],
                        "openWorldHint": False,
                    },
                    "_meta": {
                        "version": d["version"],
                        "product_id": d["product_id"],
                        "risk_level": d["risk_level"],
                        "idempotent": d["idempotent"],
                        "max_items": d["max_items"],
                        "max_payload_bytes": d["max_payload_bytes"],
                        "timeout_seconds": d["timeout_seconds"],
                        "cache_enabled": d["cache_enabled"],
                        "package_digest": d["package_digest"],
                    },
                }
                for d in descriptors
            ]
            return 200, {}, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"tools": mcp_tools, "trace_id": auth.trace_id},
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

            req_timeout = params.get("timeout_seconds")
            try:
                result = self.runtime.call_tool(
                    auth,
                    tool_name,
                    arguments,
                    timeout_seconds=float(req_timeout) if req_timeout is not None else None,
                    cancel_event=cancel_event,
                )
            except RuntimeErrorException as exc:
                err_dict = exc.error.to_dict()
                return 200, {}, {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "result": {
                        "isError": True,
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(err_dict, ensure_ascii=False),
                            }
                        ],
                        "structuredContent": err_dict,
                    },
                }

            structured = {
                "status": result["status"],
                "tool_name": result["tool_name"],
                "tool_version": result["tool_version"],
                "trace_id": result["trace_id"],
                "content_trust": result["content_trust"],
                "source": result["source"],
                "cache_hit": result["cache_hit"],
                "latency_ms": result["latency_ms"],
                "payload_bytes": result["payload_bytes"],
                "injection_signals_detected": result["injection_signals_detected"],
                "data": result["data"],
            }
            return 200, {}, {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "isError": False,
                    "content": [{"type": "text", "text": result["framed_text"]}],
                    "structuredContent": structured,
                },
            }

        err = SemanticRuntimeError(
            category="tool_unavailable",
            retryable=False,
            safe_message=f"Unsupported MCP method: {method}",
            trace_id=auth.trace_id,
        )
        return 200, {}, {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": err.safe_message, "data": err.to_dict()},
        }

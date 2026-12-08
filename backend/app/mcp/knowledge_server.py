from __future__ import annotations

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading
from typing import Any
import urllib.error
import urllib.request

from .knowledge_http import KnowledgeHTTPApp


class KnowledgeMCPServer:
    """Standalone multi-threaded HTTP server for Knowledge MCP Streamable HTTP & REST."""

    def __init__(self, *, app: KnowledgeHTTPApp, host: str = "127.0.0.1", port: int = 0) -> None:
        self.app = app
        self.host = host
        self._server = ThreadingHTTPServer((host, port), self._make_handler())
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def base_url(self) -> str:
        return f"http://{self.host}:{self.port}"

    def start(self) -> "KnowledgeMCPServer":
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

            def do_DELETE(self) -> None:  # noqa: N802
                self._dispatch("DELETE")

        return Handler


class KnowledgeMCPClient:
    """Wire-level Streamable HTTP (JSON-RPC 2.0) + REST client for Knowledge MCP."""

    def __init__(self, *, base_url: str, bearer_token: str = "", timeout_seconds: float = 8.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token
        self.timeout_seconds = timeout_seconds
        self.session_id = ""
        self._rpc_id = 0

    def with_token(self, bearer_token: str) -> "KnowledgeMCPClient":
        return KnowledgeMCPClient(
            base_url=self.base_url,
            bearer_token=bearer_token,
            timeout_seconds=self.timeout_seconds,
        )

    def _next_id(self) -> int:
        self._rpc_id += 1
        return self._rpc_id

    def _request(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, Any] | None = None,
        trace_id: str = "",
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        hdrs = {"Accept": "application/json", "Content-Type": "application/json"}
        if self.bearer_token:
            hdrs["Authorization"] = f"Bearer {self.bearer_token}"
        if self.session_id:
            hdrs["Mcp-Session-Id"] = self.session_id
        if trace_id:
            hdrs["X-Trace-Id"] = trace_id
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=hdrs, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                raw = resp.read()
                return (
                    int(resp.status),
                    {k.lower(): v for k, v in resp.headers.items()},
                    json.loads(raw.decode("utf-8")) if raw else None,
                )
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            return (
                int(exc.code),
                {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {},
                json.loads(raw.decode("utf-8")) if raw else None,
            )

    def initialize(self, *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        st, hdrs, body = self._request(
            "POST",
            "/mcp",
            payload={
                "jsonrpc": "2.0",
                "id": self._next_id(),
                "method": "initialize",
                "params": {"protocolVersion": "2025-03-26", "clientInfo": {"name": "support-agent", "version": "0.1.0"}},
            },
            trace_id=trace_id,
        )
        if st == 200 and "mcp-session-id" in hdrs:
            self.session_id = hdrs["mcp-session-id"]
            self._request("POST", "/mcp", payload={"jsonrpc": "2.0", "method": "notifications/initialized"}, trace_id=trace_id)
        return st, body

    def tools_list(self, *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        st, _, body = self._request(
            "POST",
            "/mcp",
            payload={"jsonrpc": "2.0", "id": self._next_id(), "method": "tools/list", "params": {}},
            trace_id=trace_id,
        )
        return st, body

    def search_product_knowledge(
        self,
        *,
        product_id: str,
        product_version: str,
        locale: str,
        query: str,
        top_k: int = 5,
        max_context_tokens: int = 2048,
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        st, _, body = self._request(
            "POST",
            "/mcp",
            payload={
                "jsonrpc": "2.0",
                "id": self._next_id(),
                "method": "tools/call",
                "params": {
                    "name": "search_product_knowledge",
                    "arguments": {
                        "product_id": product_id,
                        "product_version": product_version,
                        "locale": locale,
                        "query": query,
                        "top_k": top_k,
                        "max_context_tokens": max_context_tokens,
                    },
                },
            },
            trace_id=trace_id,
        )
        return st, body

    def get_document_section(
        self,
        *,
        product_id: str,
        product_version: str,
        locale: str,
        document_id: str,
        section_id: str,
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        st, _, body = self._request(
            "POST",
            "/mcp",
            payload={
                "jsonrpc": "2.0",
                "id": self._next_id(),
                "method": "tools/call",
                "params": {
                    "name": "get_document_section",
                    "arguments": {
                        "product_id": product_id,
                        "product_version": product_version,
                        "locale": locale,
                        "document_id": document_id,
                        "section_id": section_id,
                    },
                },
            },
            trace_id=trace_id,
        )
        return st, body

    def ingest_document(self, payload: dict[str, Any], *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        st, _, body = self._request("POST", "/v1/knowledge/documents/ingest", payload=payload, trace_id=trace_id)
        return st, body

    def retire_version(
        self,
        *,
        document_id: str,
        version: str,
        reason: str,
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        st, _, body = self._request(
            "POST",
            f"/v1/knowledge/documents/{document_id}/versions/{version}/retire",
            payload={"reason": reason},
            trace_id=trace_id,
        )
        return st, body

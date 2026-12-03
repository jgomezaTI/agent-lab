from __future__ import annotations

import json
from typing import Any
import urllib.error
import urllib.request


class MCPHttpClient:
    """Real wire-level Streamable HTTP (JSON-RPC 2.0) and REST client for the Governed MCP Runtime."""

    def __init__(
        self,
        *,
        base_url: str,
        bearer_token: str = "",
        agent_id: str = "",
        timeout_seconds: float = 15.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.bearer_token = bearer_token
        self.agent_id = agent_id
        self.timeout_seconds = timeout_seconds
        self.session_id: str = ""
        self._rpc_id: int = 0

    def _next_id(self) -> int:
        self._rpc_id += 1
        return self._rpc_id

    def _headers(self, *, trace_id: str = "", extra: dict[str, str] | None = None) -> dict[str, str]:
        hdrs: dict[str, str] = {"Accept": "application/json", "Content-Type": "application/json"}
        if self.bearer_token:
            hdrs["Authorization"] = f"Bearer {self.bearer_token}"
        if self.agent_id:
            hdrs["X-Agent-Id"] = self.agent_id
        if self.session_id:
            hdrs["Mcp-Session-Id"] = self.session_id
        if trace_id:
            hdrs["X-Trace-Id"] = trace_id
        if extra:
            hdrs.update(extra)
        return hdrs

    def _request(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, Any] | None = None,
        trace_id: str = "",
        timeout_seconds: float | None = None,
    ) -> tuple[int, dict[str, str], dict[str, Any] | None]:
        url = f"{self.base_url}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(
            url,
            data=data,
            headers=self._headers(trace_id=trace_id),
            method=method,
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_seconds or self.timeout_seconds) as resp:
                status = int(resp.status)
                resp_hdrs = {k.lower(): v for k, v in resp.headers.items()}
                raw = resp.read()
                parsed = json.loads(raw.decode("utf-8")) if raw else None
                return status, resp_hdrs, parsed
        except urllib.error.HTTPError as exc:
            raw = exc.read()
            resp_hdrs = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
            parsed = json.loads(raw.decode("utf-8")) if raw else None
            return int(exc.code), resp_hdrs, parsed

    def health(self) -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request("GET", "/v1/runtime/health")
        return status, body

    def initialize(
        self,
        *,
        client_name: str = "agentlab-mcp-client",
        client_version: str = "0.1.0",
        protocol_version: str = "2025-03-26",
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        status, hdrs, body = self._request(
            "POST",
            "/mcp",
            payload={
                "jsonrpc": "2.0",
                "id": self._next_id(),
                "method": "initialize",
                "params": {
                    "protocolVersion": protocol_version,
                    "clientInfo": {"name": client_name, "version": client_version},
                },
            },
            trace_id=trace_id,
        )
        if status == 200 and "mcp-session-id" in hdrs:
            self.session_id = hdrs["mcp-session-id"]
            self._request(
                "POST",
                "/mcp",
                payload={"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
                trace_id=trace_id,
            )
        return status, body

    def ping(self, *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            "/mcp",
            payload={"jsonrpc": "2.0", "id": self._next_id(), "method": "ping", "params": {}},
            trace_id=trace_id,
        )
        return status, body

    def close_session(self, *, trace_id: str = "") -> int:
        status, _, _ = self._request("DELETE", "/mcp", trace_id=trace_id)
        if status == 204:
            self.session_id = ""
        return status

    def tools_list(self, *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            "/mcp",
            payload={"jsonrpc": "2.0", "id": self._next_id(), "method": "tools/list", "params": {}},
            trace_id=trace_id,
        )
        return status, body

    def tools_call(
        self,
        name: str,
        arguments: dict[str, Any],
        *,
        trace_id: str = "",
        timeout_seconds: float | None = None,
    ) -> tuple[int, dict[str, Any] | None]:
        params: dict[str, Any] = {"name": name, "arguments": arguments}
        if timeout_seconds is not None:
            params["timeout_seconds"] = timeout_seconds
        status, _, body = self._request(
            "POST",
            "/mcp",
            payload={"jsonrpc": "2.0", "id": self._next_id(), "method": "tools/call", "params": params},
            trace_id=trace_id,
            timeout_seconds=(timeout_seconds + 5.0) if timeout_seconds else None,
        )
        return status, body

    def rest_list_tools(self, *, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request("GET", "/v1/runtime/tools", trace_id=trace_id)
        return status, body

    def rest_invoke_tool(
        self,
        name: str,
        arguments: dict[str, Any],
        *,
        trace_id: str = "",
        timeout_seconds: float | None = None,
    ) -> tuple[int, dict[str, Any] | None]:
        payload: dict[str, Any] = {"arguments": arguments}
        if timeout_seconds is not None:
            payload["timeout_seconds"] = timeout_seconds
        status, _, body = self._request(
            "POST",
            f"/v1/runtime/tools/{name}/invoke",
            payload=payload,
            trace_id=trace_id,
        )
        return status, body

    def enqueue_capability_request(
        self,
        *,
        requested_capability: str,
        reason: str,
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            "/v1/runtime/capabilities/requests",
            payload={"requested_capability": requested_capability, "reason": reason},
            trace_id=trace_id,
        )
        return status, body

    def activate(
        self,
        package: dict[str, Any],
        *,
        reason: str = "Activated verified tool package.",
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            "/v1/runtime/deployments/activate",
            payload={"package": package, "reason": reason},
            trace_id=trace_id,
        )
        return status, body

    def revoke(self, tool_name: str, *, reason: str, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            f"/v1/runtime/deployments/{tool_name}/revoke",
            payload={"reason": reason},
            trace_id=trace_id,
        )
        return status, body

    def deprecate(self, tool_name: str, *, reason: str, trace_id: str = "") -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            f"/v1/runtime/deployments/{tool_name}/deprecate",
            payload={"reason": reason},
            trace_id=trace_id,
        )
        return status, body

    def rollback(
        self,
        tool_name: str,
        *,
        target_version: str,
        reason: str,
        trace_id: str = "",
    ) -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request(
            "POST",
            f"/v1/runtime/deployments/{tool_name}/rollback",
            payload={"target_version": target_version, "reason": reason},
            trace_id=trace_id,
        )
        return status, body

    def get_audit(self, trace_id: str) -> tuple[int, dict[str, Any] | None]:
        status, _, body = self._request("GET", f"/v1/runtime/audit/{trace_id}", trace_id=trace_id)
        return status, body

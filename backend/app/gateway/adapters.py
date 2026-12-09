from __future__ import annotations

import ipaddress
import json
import threading
from typing import Any, Callable, Mapping
import urllib.error
import urllib.parse
import urllib.request

from backend.app.connectors.ssrf_guard import (
    DnsResolver,
    EgressPolicyGuard,
    _default_dns_resolver,
    _is_forbidden_ip,
)
from backend.app.mcp.auth import RuntimeAuthContext

from .models import GatewayCapability, RegisteredUpstreamServer


class UpstreamTransportError(RuntimeError):
    """Raised when an upstream MCP, REST, or internal invocation fails."""

    def __init__(self, message: str, *, category: str = "connector_error", retryable: bool = True) -> None:
        super().__init__(message)
        self.category = category
        self.retryable = retryable


class McpHttpTransportAdapter:
    """Invokes allowlisted MCP Streamable HTTP servers via JSON-RPC `tools/call` using scoped downstream tokens."""

    def __init__(
        self,
        *,
        production_mode: bool = False,
        local_handlers: Mapping[str, Callable[[str, Mapping[str, str], dict[str, Any]], tuple[int, dict[str, str], dict[str, Any] | None]]] | None = None,
    ) -> None:
        self.production_mode = production_mode
        self._local_handlers = dict(local_handlers or {})

    def register_inprocess_handler(
        self,
        server_id: str,
        handler: Callable[[str, Mapping[str, str], dict[str, Any]], tuple[int, dict[str, str], dict[str, Any] | None]],
    ) -> None:
        self._local_handlers[server_id] = handler

    def invoke(
        self,
        *,
        server: RegisteredUpstreamServer,
        capability: GatewayCapability,
        caller: RuntimeAuthContext,
        arguments: Mapping[str, Any],
        timeout_seconds: float,
        downstream_token: str | None = None,
    ) -> dict[str, Any]:
        if not downstream_token:
            raise UpstreamTransportError("scoped downstream token is required for MCP upstream", category="authentication_failed", retryable=False)

        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {downstream_token}",
            "X-Trace-Id": caller.trace_id,
        }
        rpc_payload = {
            "jsonrpc": "2.0",
            "id": f"gw_{caller.trace_id}",
            "method": "tools/call",
            "params": {
                "name": capability.tool_name,
                "arguments": dict(arguments),
            },
        }

        if server.server_id in self._local_handlers:
            status, _hdrs, body = self._local_handlers[server.server_id]("/mcp", headers, rpc_payload)
            if status >= 400 or not isinstance(body, dict):
                raise UpstreamTransportError(f"upstream MCP returned HTTP {status}", retryable=status >= 500)
            return self._unwrap_jsonrpc(body)

        endpoint = (server.endpoint_url or "").rstrip("/")
        parsed = urllib.parse.urlsplit(endpoint)
        if self.production_mode and parsed.scheme != "https":
            raise UpstreamTransportError("production_mode forbids plaintext HTTP MCP upstreams", category="permission_denied", retryable=False)
        url = endpoint if endpoint.endswith("/mcp") else f"{endpoint}/mcp"
        raw = json.dumps(rpc_payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=raw, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise UpstreamTransportError(f"upstream MCP HTTP {exc.code}", retryable=exc.code >= 500) from exc
        except (TimeoutError, urllib.error.URLError, OSError, json.JSONDecodeError) as exc:
            is_to = isinstance(exc, TimeoutError) or "timed out" in str(exc).lower()
            raise UpstreamTransportError(
                "upstream MCP timed out" if is_to else f"upstream MCP unreachable: {type(exc).__name__}",
                category="timeout" if is_to else "connector_error",
                retryable=True,
            ) from exc
        return self._unwrap_jsonrpc(body)

    @staticmethod
    def _unwrap_jsonrpc(body: dict[str, Any]) -> dict[str, Any]:
        if "error" in body and body["error"] is not None:
            err = body["error"]
            msg = err.get("message", "upstream MCP JSON-RPC error") if isinstance(err, dict) else str(err)
            raise UpstreamTransportError(msg, retryable=False)
        res = body.get("result")
        if isinstance(res, dict):
            if res.get("isError"):
                raise UpstreamTransportError(str(res.get("structuredContent") or "upstream MCP tool error"), retryable=False)
            sc = res.get("structuredContent")
            if isinstance(sc, dict):
                return sc
            return res
        return {"value": res}


class RestTransportAdapter:
    """Invokes allowlisted REST capability adapters with full SSRF IP/DNS checks and production HTTPS enforcement."""

    def __init__(
        self,
        *,
        production_mode: bool = False,
        egress_guard: EgressPolicyGuard | None = None,
        dns_resolver: DnsResolver | None = None,
        allow_loopback_dev: bool = False,
    ) -> None:
        self.production_mode = production_mode
        self.egress_guard = egress_guard or EgressPolicyGuard(dns_resolver=dns_resolver)
        self._dns_resolver = dns_resolver or _default_dns_resolver
        self.allow_loopback_dev = allow_loopback_dev

    def _validate_ssrf_target(self, hostname: str, port: int) -> None:
        clean_host = hostname.strip().lower()
        if not clean_host:
            raise UpstreamTransportError("REST upstream URL missing hostname", category="egress_blocked", retryable=False)
        # Check literal IP first; if not a literal IP, resolve via DNS resolver
        ips: list[str]
        try:
            ipaddress.ip_address(clean_host)
            ips = [clean_host]
        except ValueError:
            try:
                ips = self._dns_resolver(clean_host, port)
            except OSError as exc:
                raise UpstreamTransportError(f"DNS resolution failed for REST upstream '{clean_host}'", category="egress_blocked", retryable=False) from exc
            if not ips:
                raise UpstreamTransportError(f"DNS resolution returned no addresses for '{clean_host}'", category="egress_blocked", retryable=False)

        for ip_str in ips:
            addr = ipaddress.ip_address(ip_str)
            if self.allow_loopback_dev and addr.is_loopback and not self.production_mode:
                continue
            if _is_forbidden_ip(ip_str):
                raise UpstreamTransportError(
                    f"REST upstream target '{clean_host}' resolved to forbidden private/link-local/metadata IP",
                    category="egress_blocked",
                    retryable=False,
                )

    def invoke(
        self,
        *,
        server: RegisteredUpstreamServer,
        capability: GatewayCapability,
        caller: RuntimeAuthContext,
        arguments: Mapping[str, Any],
        timeout_seconds: float,
        downstream_token: str | None = None,
    ) -> dict[str, Any]:
        endpoint = (server.endpoint_url or "").rstrip("/")
        parsed = urllib.parse.urlsplit(endpoint)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise UpstreamTransportError("invalid REST upstream endpoint", category="validation_error", retryable=False)
        if self.production_mode and parsed.scheme != "https":
            raise UpstreamTransportError("production_mode requires HTTPS for REST upstreams", category="permission_denied", retryable=False)
        host = (parsed.hostname or "").lower()
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        self._validate_ssrf_target(host, port)

        url = f"{endpoint}/{urllib.parse.quote(capability.tool_name, safe='')}"
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Trace-Id": caller.trace_id,
            "X-Tenant-Id": caller.customer_id,
            "X-Product-Id": caller.product_id,
            "X-Actor-Id": caller.actor_id,
        }
        if downstream_token:
            headers["Authorization"] = f"Bearer {downstream_token}"
        payload = json.dumps({"arguments": dict(arguments)}, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
                raw = resp.read().decode("utf-8")
                data = json.loads(raw) if raw.strip() else {}
                return data if isinstance(data, dict) else {"value": data}
        except urllib.error.HTTPError as exc:
            raise UpstreamTransportError(f"REST upstream HTTP {exc.code}", retryable=exc.code >= 500) from exc
        except (TimeoutError, urllib.error.URLError, OSError, json.JSONDecodeError) as exc:
            is_to = isinstance(exc, TimeoutError) or "timed out" in str(exc).lower()
            raise UpstreamTransportError(
                "REST upstream timed out" if is_to else f"REST upstream unreachable: {type(exc).__name__}",
                category="timeout" if is_to else "connector_error",
                retryable=True,
            ) from exc


class InternalPythonTransportAdapter:
    """Invokes vetted in-process Python capability callables behind the uniform Gateway port."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._handlers: dict[str, Callable[[RuntimeAuthContext, Mapping[str, Any]], dict[str, Any]]] = {}

    def register(
        self,
        capability_id: str,
        fn: Callable[[RuntimeAuthContext, Mapping[str, Any]], dict[str, Any]],
    ) -> None:
        with self._lock:
            self._handlers[capability_id] = fn

    def invoke(
        self,
        *,
        server: RegisteredUpstreamServer,
        capability: GatewayCapability,
        caller: RuntimeAuthContext,
        arguments: Mapping[str, Any],
        timeout_seconds: float,
        downstream_token: str | None = None,
    ) -> dict[str, Any]:
        del server, timeout_seconds, downstream_token
        with self._lock:
            fn = self._handlers.get(capability.capability_id)
        if fn is None:
            raise UpstreamTransportError(
                f"internal handler not registered for '{capability.capability_id}'",
                category="tool_unavailable",
                retryable=False,
            )
        try:
            out = fn(caller, dict(arguments))
            return out if isinstance(out, dict) else {"value": out}
        except UpstreamTransportError:
            raise
        except Exception as exc:
            raise UpstreamTransportError(f"internal capability error: {type(exc).__name__}", retryable=True) from exc

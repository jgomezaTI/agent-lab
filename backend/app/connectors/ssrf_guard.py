from __future__ import annotations

import ipaddress
import socket
from typing import Any, Callable
from urllib.parse import urljoin, urlsplit
import urllib.request

from .models import OperationalConnectorBinding

DnsResolver = Callable[[str, int], list[str]]


class EgressBlockedError(PermissionError):
    """Raised when an outbound connector URL or redirect violates SSRF or egress policy."""


def _default_dns_resolver(hostname: str, port: int) -> list[str]:
    infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    ips: list[str] = []
    for _family, _type, _proto, _canon, sockaddr in infos:
        ip = str(sockaddr[0])
        if ip not in ips:
            ips.append(ip)
    return ips


def _is_forbidden_ip(ip_str: str) -> bool:
    addr = ipaddress.ip_address(ip_str)
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return bool(
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def _domain_matches_allowlist(hostname: str, allowed_domains: tuple[str, ...]) -> bool:
    host = hostname.lower().rstrip(".")
    for entry in allowed_domains:
        pattern = entry.lower().strip().rstrip(".")
        if not pattern:
            continue
        if pattern.startswith("*."):
            suffix = pattern[1:]  # ".example.com"
            if host.endswith(suffix) and len(host) > len(suffix):
                return True
        elif host == pattern:
            return True
    return False


class EgressPolicyGuard:
    """Validates outbound connector URLs and HTTP redirects against SSRF and customer allowlists."""

    def __init__(self, *, dns_resolver: DnsResolver | None = None) -> None:
        self._dns_resolver = dns_resolver or _default_dns_resolver

    def validate_url(self, url: str, binding: OperationalConnectorBinding) -> tuple[str, str, int]:
        parsed = urlsplit(url)
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https"}:
            raise EgressBlockedError(f"disallowed URL scheme: {scheme!r}")
        if parsed.username is not None or parsed.password is not None:
            raise EgressBlockedError("URLs containing embedded userinfo credentials are forbidden")

        if scheme == "http":
            if binding.environment in {"staging", "production"} or not binding.allow_insecure_local_http:
                raise EgressBlockedError("plain HTTP egress is forbidden by connector policy")

        hostname = (parsed.hostname or "").lower().strip()
        if not hostname:
            raise EgressBlockedError("outbound URL must specify a hostname")

        try:
            port = parsed.port or (443 if scheme == "https" else 80)
        except ValueError as exc:
            raise EgressBlockedError("invalid port in outbound URL") from exc

        if not _domain_matches_allowlist(hostname, binding.allowed_domains):
            raise EgressBlockedError(f"target host '{hostname}' is outside customer allowed_domains")

        host_port = f"{hostname}:{port}"
        explicit_local_allowed = (
            binding.environment in {"local", "sandbox"}
            and (host_port in binding.local_test_hosts or hostname in binding.local_test_hosts)
        )

        # Check IP literal directly first, then DNS resolution
        resolved_ips: list[str]
        try:
            ipaddress.ip_address(hostname)
            resolved_ips = [hostname]
        except ValueError:
            try:
                resolved_ips = self._dns_resolver(hostname, port)
            except OSError as exc:
                raise EgressBlockedError(f"DNS resolution failed for host '{hostname}'") from exc

        if not resolved_ips:
            raise EgressBlockedError(f"host '{hostname}' resolved to no addresses")

        if not explicit_local_allowed:
            for ip_str in resolved_ips:
                try:
                    forbidden = _is_forbidden_ip(ip_str)
                except ValueError as exc:
                    raise EgressBlockedError(f"unparseable resolved IP address: {ip_str!r}") from exc
                if forbidden:
                    raise EgressBlockedError(
                        f"SSRF protection blocked private, loopback, link-local, or reserved IP target for '{hostname}'"
                    )

        return scheme, hostname, port


class SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    """urllib redirect handler re-validating every redirect target through `EgressPolicyGuard`."""

    def __init__(
        self,
        *,
        guard: EgressPolicyGuard,
        binding: OperationalConnectorBinding,
        max_redirects: int = 3,
    ) -> None:
        super().__init__()
        self.guard = guard
        self.binding = binding
        self.max_redirections = max_redirects
        self._hops = 0

    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        self._hops += 1
        if self._hops > self.max_redirections:
            raise EgressBlockedError("redirect limit exceeded")
        target_url = urljoin(req.full_url, newurl)
        _, new_host, _ = self.guard.validate_url(target_url, self.binding)
        old_host = (urlsplit(req.full_url).hostname or "").lower()
        next_req = super().redirect_request(req, fp, code, msg, headers, target_url)
        if next_req is not None and new_host != old_host:
            sensitive_lower = {"authorization", "x-connector-api-key", self.binding.auth_header_name.lower()}
            for hdr_name in list(next_req.headers.keys()):
                if hdr_name.lower() in sensitive_lower:
                    next_req.remove_header(hdr_name)
            for hdr_name in list(next_req.unredirected_hdrs.keys()):
                if hdr_name.lower() in sensitive_lower:
                    del next_req.unredirected_hdrs[hdr_name]
        return next_req

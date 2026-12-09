from __future__ import annotations

from typing import Any, Mapping, Protocol

from backend.app.mcp.auth import RuntimeAuthContext

from .models import GatewayCapability, GatewayQuotaPolicy, RegisteredUpstreamServer


class DownstreamTokenIssuerPort(Protocol):
    """Issues short-lived audience-scoped tokens for upstream hops without raw caller token passthrough (FR-003)."""

    def issue_downstream_token(
        self,
        *,
        caller: RuntimeAuthContext,
        target_audience: str,
        target_server_id: str,
    ) -> str: ...


class UpstreamTransportAdapterPort(Protocol):
    """Uniform transport port abstracting MCP HTTP, REST, and internal Python backends (FR-001)."""

    def invoke(
        self,
        *,
        server: RegisteredUpstreamServer,
        capability: GatewayCapability,
        caller: RuntimeAuthContext,
        arguments: Mapping[str, Any],
        timeout_seconds: float,
        downstream_token: str | None = None,
    ) -> dict[str, Any]: ...


class QuotaStorePort(Protocol):
    def get_effective_quota_policy(
        self,
        *,
        tenant_id: str,
        product_id: str,
        agent_id: str,
        actor_id: str,
        role: str,
    ) -> GatewayQuotaPolicy | None: ...

from __future__ import annotations

from typing import Any

from backend.app.mcp.auth import RuntimeAuthContext

from .service import McpGatewayService


class GatewayKnowledgeClientAdapter:
    """Transparent `KnowledgeClientPort` adapter routing Support Agent knowledge queries through `McpGatewayService` (SC-001)."""

    def __init__(self, gateway: McpGatewayService, *, knowledge_server_id: str | None = None) -> None:
        self.gateway = gateway
        self.knowledge_server_id = knowledge_server_id

    def search(
        self,
        *,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        role: str,
        actor_id: str,
        query: str,
        top_k: int,
        max_context_tokens: int,
        trace_id: str,
        bearer_token: str = "",
    ) -> dict[str, Any]:
        del bearer_token
        auth = RuntimeAuthContext(
            actor_id=actor_id,
            issuer="agentlab_gateway_internal",
            audience="agentlab_mcp_gateway",
            customer_id=tenant_id,
            product_id=product_id,
            environment="staging",
            permissions=frozenset({"knowledge:read"}),
            roles=frozenset({role}),
            trace_id=trace_id,
            agent_id="support_agent",
        )
        inv = self.gateway.invoke_capability(
            auth,
            server_id=self.knowledge_server_id,
            tool_name="search_product_knowledge",
            arguments={
                "product_id": product_id,
                "product_version": product_version,
                "locale": locale,
                "query": query,
                "top_k": top_k,
                "max_context_tokens": max_context_tokens,
            },
        )
        return inv.result


class GatewayOperationalClientAdapter:
    """Transparent `OperationalClientPort` adapter routing Support Agent operational tools through `McpGatewayService` (SC-001)."""

    def __init__(
        self,
        gateway: McpGatewayService,
        *,
        operational_server_id: str | None = None,
        default_permissions: frozenset[str] = frozenset({"grades:read"}),
    ) -> None:
        self.gateway = gateway
        self.operational_server_id = operational_server_id
        self.default_permissions = default_permissions

    def invoke_tool(
        self,
        *,
        tool_name: str,
        arguments: dict[str, Any],
        bearer_token: str,
        trace_id: str,
        tenant_id: str = "",
        product_id: str = "",
        actor_id: str = "",
        role: str = "end_user",
        auth_context: RuntimeAuthContext | None = None,
    ) -> dict[str, Any]:
        del bearer_token
        auth = auth_context or RuntimeAuthContext(
            actor_id=actor_id or "support_caller",
            issuer="agentlab_gateway_internal",
            audience="agentlab_mcp_gateway",
            customer_id=tenant_id or str(arguments.get("customer_id", "cust_alpha")),
            product_id=product_id or str(arguments.get("product_id", "portal_edu")),
            environment="staging",
            permissions=self.default_permissions,
            roles=frozenset({role}),
            trace_id=trace_id,
            agent_id="support_agent",
        )
        inv = self.gateway.invoke_capability(
            auth,
            server_id=self.operational_server_id,
            tool_name=tool_name,
            arguments=arguments,
        )
        return inv.result

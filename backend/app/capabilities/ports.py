from __future__ import annotations

from typing import Any, Protocol


class CapabilityRegistry(Protocol):
    def register(self, entry: dict[str, Any]) -> None: ...

    def discover(self, context: Any, name: str | None = None) -> list[dict[str, Any]]: ...


class RuntimeStorePort(Protocol):
    def activate_package(
        self,
        package: Any,
        *,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str = "",
    ) -> dict[str, Any]: ...

    def revoke_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]: ...

    def rollback_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        target_version: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]: ...

    def deprecate_tool(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
        actor_id: str,
        actor_roles: tuple[str, ...],
        trace_id: str,
        reason: str,
    ) -> dict[str, Any]: ...

    def discover_active_tools(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        permissions: frozenset[str],
        name: str | None = None,
    ) -> list[Any]: ...

    def get_active_package(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        tool_name: str,
    ) -> Any | None: ...

    def upsert_connector_binding(self, binding: Any) -> None: ...

    def get_connector_binding(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        interface_name: str,
    ) -> Any | None: ...

    def enqueue_capability_request(
        self,
        *,
        trace_id: str,
        actor_id: str,
        agent_id: str,
        customer_id: str,
        product_id: str,
        environment: str,
        requested_capability: str,
        reason: str,
    ) -> dict[str, Any]: ...

    def append_audit_event(self, event: dict[str, Any]) -> None: ...

    def query_audit_by_trace(
        self,
        *,
        customer_id: str,
        product_id: str,
        environment: str,
        trace_id: str,
    ) -> list[dict[str, Any]]: ...

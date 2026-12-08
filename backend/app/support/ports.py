from __future__ import annotations

from typing import Any, Protocol


class KnowledgeClientPort(Protocol):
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
    ) -> dict[str, Any]: ...


class OperationalClientPort(Protocol):
    def list_tools(
        self,
        *,
        bearer_token: str,
        trace_id: str,
    ) -> list[dict[str, Any]]: ...

    def call_tool(
        self,
        *,
        tool_name: str,
        arguments: dict[str, Any],
        bearer_token: str,
        trace_id: str,
    ) -> dict[str, Any]: ...


class SupportPlannerPort(Protocol):
    def plan_turn(
        self,
        *,
        message: str,
        available_operational_tools: list[dict[str, Any]],
        context_params: dict[str, Any],
        thread_history: list[dict[str, Any]],
    ) -> dict[str, Any]: ...


class AssistedProductAdapterPort(Protocol):
    def validate_row(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        row: dict[str, Any],
    ) -> tuple[bool, str, dict[str, Any]]: ...

    def compute_state_fingerprint(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        valid_rows: list[dict[str, Any]],
    ) -> str: ...

    def apply_batch(
        self,
        *,
        tenant_id: str,
        product_id: str,
        workflow_name: str,
        valid_rows: list[dict[str, Any]],
        trace_id: str,
    ) -> dict[str, Any]: ...


class SupportChannelPort(Protocol):
    def handle_inbound_event(self, payload: dict[str, Any], *, trace_id: str = "") -> tuple[int, dict[str, Any]]: ...

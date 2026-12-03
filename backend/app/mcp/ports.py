from __future__ import annotations

import threading
from typing import Any, Callable, Mapping, Protocol

from backend.app.policies.context import RequestContext


class ToolGateway(Protocol):
    def list_tools(self, context: RequestContext) -> list[dict[str, Any]]: ...

    def call(self, context: RequestContext, name: str, arguments: dict[str, Any]) -> dict[str, Any]: ...


class RuntimeTokenVerifierPort(Protocol):
    def verify_headers(self, headers: Mapping[str, str], *, trace_id: str = "") -> Any: ...


class ToolExecutorPort(Protocol):
    def execute(
        self,
        *,
        package: Any,
        auth_context: Any,
        arguments: dict[str, Any],
        connector_dispatch: Callable[[str, dict[str, Any], float], Any],
        timeout_seconds: float,
        cancel_event: threading.Event | None = None,
    ) -> dict[str, Any]: ...


class ReadCachePort(Protocol):
    def get(self, key: tuple[str, ...]) -> dict[str, Any] | None: ...

    def put(
        self,
        key: tuple[str, ...],
        value: dict[str, Any],
        *,
        ttl_seconds: float,
        payload_bytes: int,
    ) -> None: ...

    def invalidate_slot(self, customer_id: str, product_id: str, environment: str, tool_name: str) -> int: ...


class RateLimiterPort(Protocol):
    def check_and_consume(self, scope_key: str, *, limit_rpm: int) -> float | None: ...

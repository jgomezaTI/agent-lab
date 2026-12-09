from __future__ import annotations

import threading
from typing import Any, Protocol


class SecretProviderPort(Protocol):
    def resolve(self, secret_ref: str, *, tenant_id: str | None = None) -> str: ...


class CustomerConnectorPort(Protocol):
    def invoke_method(
        self,
        *,
        binding: Any,
        method_name: str,
        kwargs: dict[str, Any],
        timeout_seconds: float,
        trace_id: str,
        cancel_event: threading.Event | None = None,
    ) -> Any: ...

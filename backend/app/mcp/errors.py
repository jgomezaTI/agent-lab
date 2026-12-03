from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from backend.app.audit.events import redact_text, redact_value

ERROR_CATEGORIES = frozenset(
    {
        "authentication_failed",
        "permission_denied",
        "tool_unavailable",
        "validation_error",
        "payload_too_large",
        "timeout",
        "rate_limited",
        "quota_exceeded",
        "circuit_open",
        "egress_blocked",
        "connector_error",
        "integrity_violation",
        "cancelled",
        "internal_error",
    }
)

HTTP_STATUS_BY_CATEGORY: dict[str, int] = {
    "authentication_failed": 401,
    "permission_denied": 403,
    "tool_unavailable": 404,
    "validation_error": 400,
    "payload_too_large": 413,
    "timeout": 504,
    "rate_limited": 429,
    "quota_exceeded": 429,
    "circuit_open": 503,
    "egress_blocked": 403,
    "connector_error": 502,
    "integrity_violation": 422,
    "cancelled": 499,
    "internal_error": 500,
}

JSONRPC_CODE_BY_CATEGORY: dict[str, int] = {
    "authentication_failed": -32001,
    "permission_denied": -32003,
    "tool_unavailable": -32601,
    "validation_error": -32602,
    "payload_too_large": -32013,
    "timeout": -32004,
    "rate_limited": -32029,
    "quota_exceeded": -32030,
    "circuit_open": -32053,
    "egress_blocked": -32043,
    "connector_error": -32052,
    "integrity_violation": -32022,
    "cancelled": -32099,
    "internal_error": -32603,
}

INDISTINGUISHABLE_TOOL_UNAVAILABLE_MESSAGE = (
    "Requested capability is not available in the authorized scope."
)


@dataclass(frozen=True)
class SemanticRuntimeError:
    """Sanitized, agent-actionable failure envelope (`semantic-runtime-error.schema.json`)."""

    category: str
    retryable: bool
    safe_message: str
    trace_id: str
    retry_after_seconds: float | None = None
    total_available: int | None = None
    hint: dict[str, Any] | None = None

    def __post_init__(self) -> None:
        if self.category not in ERROR_CATEGORIES:
            raise ValueError(f"unsupported error category: {self.category!r}")
        if not self.safe_message.strip():
            raise ValueError("safe_message must be non-empty")
        if not self.trace_id.strip():
            raise ValueError("trace_id must be non-empty")
        if self.retry_after_seconds is not None and self.retry_after_seconds < 0:
            raise ValueError("retry_after_seconds must be >= 0")
        if self.total_available is not None and self.total_available < 0:
            raise ValueError("total_available must be >= 0")

    @property
    def http_status(self) -> int:
        return HTTP_STATUS_BY_CATEGORY[self.category]

    @property
    def jsonrpc_code(self) -> int:
        return JSONRPC_CODE_BY_CATEGORY[self.category]

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "category": self.category,
            "retryable": bool(self.retryable),
            "safe_message": redact_text(self.safe_message),
            "trace_id": self.trace_id,
        }
        if self.retry_after_seconds is not None:
            payload["retry_after_seconds"] = round(float(self.retry_after_seconds), 3)
        if self.total_available is not None:
            payload["total_available"] = int(self.total_available)
        if self.hint is not None:
            payload["hint"] = redact_value(self.hint)
        return payload


class RuntimeErrorException(Exception):
    """Exception carrying a sanitized `SemanticRuntimeError` plus optional internal audit reason."""

    def __init__(
        self,
        error: SemanticRuntimeError,
        *,
        internal_reason: str = "",
    ) -> None:
        super().__init__(error.safe_message)
        self.error = error
        self.internal_reason = redact_text(internal_reason) if internal_reason else error.safe_message


def make_tool_unavailable_error(
    trace_id: str,
    *,
    internal_reason: str = "tool_not_found_or_out_of_scope",
) -> RuntimeErrorException:
    """Return uniform indistinguishable error for missing, cross-tenant, or unauthorized tools."""
    return RuntimeErrorException(
        SemanticRuntimeError(
            category="tool_unavailable",
            retryable=False,
            safe_message=INDISTINGUISHABLE_TOOL_UNAVAILABLE_MESSAGE,
            trace_id=trace_id,
            hint={"action": "inspect_tools_list_or_enqueue_capability_request"},
        ),
        internal_reason=internal_reason,
    )


def make_payload_too_large_error(
    *,
    trace_id: str,
    max_items_limit: int,
    max_payload_bytes: int,
    total_available: int | None = None,
    observed_items: int | None = None,
    observed_bytes: int | None = None,
) -> RuntimeErrorException:
    suggested_max_items = max(1, min(max_items_limit // 2 if max_items_limit > 1 else 1, 25))
    if observed_items and observed_items > 0 and observed_bytes and observed_bytes > max_payload_bytes:
        ratio = max_payload_bytes / max(observed_bytes, 1)
        suggested_max_items = max(1, min(suggested_max_items, int(observed_items * ratio * 0.75) or 1))
    hint: dict[str, Any] = {
        "max_items_limit": max_items_limit,
        "max_payload_bytes": max_payload_bytes,
        "suggested_max_items": suggested_max_items,
        "pagination_hint": (
            f"Retry in bounded slices with max_items <= {suggested_max_items} "
            "and an explicit page/offset/cursor parameter."
        ),
    }
    if observed_bytes is not None:
        hint["observed_payload_bytes"] = observed_bytes
    if observed_items is not None:
        hint["observed_items"] = observed_items
    return RuntimeErrorException(
        SemanticRuntimeError(
            category="payload_too_large",
            retryable=True,
            safe_message=(
                "Response exceeded configured payload bounds and was not truncated; "
                "retry with a smaller bounded slice or pagination parameters."
            ),
            trace_id=trace_id,
            total_available=total_available,
            hint=hint,
        ),
        internal_reason=(
            f"payload_too_large: items={observed_items}, bytes={observed_bytes}, "
            f"total_available={total_available}"
        ),
    )

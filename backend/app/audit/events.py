from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
import re
from typing import Any


SENSITIVE_KEYS = {
    "secret",
    "token",
    "password",
    "passwd",
    "authorization",
    "api_key",
    "apikey",
    "credential",
    "access_token",
    "refresh_token",
    "private_key",
    "ssn",
    "national_id",
    "tax_id",
    "credit_card",
    "card_number",
    "cvv",
    "date_of_birth",
    "dob",
    "email",
    "phone",
    "phone_number",
}

_INLINE_SECRET_PATTERNS = (
    re.compile(r"\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{12,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{20,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._\-]{8,}"),
    re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
    re.compile(r"\b\d{3}-\d{2}-\d{4}\b"),
    re.compile(r"\b(?:\d{4}[-\s]){3}\d{4}\b"),
    re.compile(r"(?<!\w)\+\d{1,3}[\s-]?(?:\(?\d{1,4}\)?[\s-]?){2,4}\d{2,4}\b"),
    re.compile(
        r"(?i)\b(api_?key|password|passwd|secret|token|authorization)\s*([:=])\s*(['\"]?)[^\s,'\";]{4,}\3"
    ),
)


def redact_text(text: str) -> str:
    """Redact inline credential and token patterns from arbitrary text."""
    if not text:
        return text
    redacted = text
    for idx, pattern in enumerate(_INLINE_SECRET_PATTERNS):
        if idx == len(_INLINE_SECRET_PATTERNS) - 1:
            redacted = pattern.sub(lambda m: f"{m.group(1)}{m.group(2)}[REDACTED]", redacted)
        else:
            redacted = pattern.sub("[REDACTED]", redacted)
    return redacted


def redact_value(value: Any) -> Any:
    """Recursively redact sensitive dictionary keys and inline token patterns."""
    if isinstance(value, dict):
        return {
            key: "[REDACTED]" if str(key).lower() in SENSITIVE_KEYS else redact_value(item)
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact_value(item) for item in value]
    if isinstance(value, tuple):
        return [redact_value(item) for item in value]
    if isinstance(value, str):
        return redact_text(value)
    return value


def _redact(value: Any) -> Any:
    return redact_value(value)


@dataclass(frozen=True)
class AuditEvent:
    event_id: str
    trace_id: str
    actor: str
    customer_id: str
    product_id: str
    action: str
    resource_type: str
    resource_id: str
    outcome: str
    metadata: dict[str, Any] = field(default_factory=dict)
    timestamp: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    agent_id: str = ""
    tool_version: str = ""
    source_reference: str = ""
    latency_ms: float | None = None

    def to_dict(self) -> dict[str, Any]:
        result = asdict(self)
        result["metadata"] = redact_value(result["metadata"])
        return result


class InMemoryAuditSink:
    def __init__(self) -> None:
        self.events: list[AuditEvent] = []

    def append(self, event: AuditEvent) -> None:
        self.events.append(event)

    def by_trace(self, trace_id: str) -> list[dict[str, Any]]:
        return [event.to_dict() for event in self.events if event.trace_id == trace_id]

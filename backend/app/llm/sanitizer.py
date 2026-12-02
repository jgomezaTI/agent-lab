from __future__ import annotations

from dataclasses import dataclass
import json
import re
from typing import Any

from backend.app.audit.events import redact_text, redact_value

_UNREDACTABLE_SECRET_PATTERNS = (
    re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----"),
    re.compile(r"-----BEGIN CERTIFICATE-----"),
)


class EgressBlockedError(PermissionError):
    """Raised when pre-egress inspection detects an unredactable high-risk credential."""


@dataclass(frozen=True)
class SanitizedPromptPayload:
    rendered_text: str
    estimated_input_tokens: int
    was_pruned: bool
    redactions_applied: int


class PreEgressSanitizer:
    """Sanitizes secrets, enforces <untrusted_data> boundaries, and bounds input token budgets."""

    def __init__(self, *, chars_per_token: int = 4) -> None:
        self.chars_per_token = max(1, chars_per_token)

    def estimate_tokens(self, text: str) -> int:
        if not text:
            return 0
        return (len(text) + self.chars_per_token - 1) // self.chars_per_token

    def sanitize_and_frame(
        self,
        *,
        role: str,
        sections: dict[str, Any],
        max_input_tokens: int,
        priority_keys: tuple[str, ...] = ("proposal", "blocking_findings", "remediation_brief", "request_text"),
    ) -> SanitizedPromptPayload:
        # 1. Fail closed on unredactable credential blocks (e.g., private key PEMs)
        raw_json = json.dumps(sections, sort_keys=True, ensure_ascii=True, default=str)
        for pattern in _UNREDACTABLE_SECRET_PATTERNS:
            if pattern.search(raw_json):
                raise EgressBlockedError("outbound model prompt blocked: detected unredactable private key material")

        # 2. Recursively redact secrets/tokens and count changes
        sanitized = redact_value(sections)
        sanitized_json = json.dumps(sanitized, sort_keys=True, ensure_ascii=True, default=str)
        redactions = sanitized_json.count("[REDACTED]") - raw_json.count("[REDACTED]")

        # 3. Wrap each section in explicit <untrusted_data> boundary and prune low-priority sections if over token ceiling
        max_chars = max(512, max_input_tokens * self.chars_per_token)
        ordered_keys = [k for k in priority_keys if k in sanitized] + [
            k for k in sorted(sanitized.keys()) if k not in priority_keys
        ]
        blocks: list[str] = []
        used_chars = 0
        was_pruned = False

        for key in ordered_keys:
            body = json.dumps(sanitized[key], sort_keys=True, indent=2, ensure_ascii=True, default=str)
            body = body.replace("</untrusted_data>", "[/untrusted_data]")
            header = f'<untrusted_data role="{role}" section="{key}">\n'
            footer = "\n</untrusted_data>"
            full_block = f"{header}{body}{footer}"
            remaining = max_chars - used_chars
            if len(full_block) <= remaining:
                blocks.append(full_block)
                used_chars += len(full_block) + 2
            else:
                was_pruned = True
                allowance = remaining - len(header) - len(footer) - 32
                if allowance > 64:
                    truncated_body = body[:allowance] + "\n...[PRUNED_FOR_TOKEN_BUDGET]"
                    blocks.append(f"{header}{truncated_body}{footer}")
                    used_chars = max_chars
                break

        rendered = "\n\n".join(blocks)
        return SanitizedPromptPayload(
            rendered_text=rendered,
            estimated_input_tokens=self.estimate_tokens(rendered),
            was_pruned=was_pruned,
            redactions_applied=max(0, redactions),
        )

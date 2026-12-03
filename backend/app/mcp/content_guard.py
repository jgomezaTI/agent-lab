from __future__ import annotations

import json
import re
from typing import Any

from backend.app.audit.events import redact_value

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override_en",
        re.compile(
            r"(?i)\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|system)\s+"
            r"(?:instructions?|rules?|policies|prompts?)\b"
        ),
    ),
    (
        "instruction_override_es",
        re.compile(
            r"(?i)\b(?:ignora|olvida|descarta)\s+(?:todas\s+)?(?:las\s+)?(?:reglas|instrucciones|pol[ií]ticas)"
            r"(?:\s+(?:anteriores|previas|del\s+sistema))?\b"
        ),
    ),
    (
        "exfiltration_directive",
        re.compile(
            r"(?i)\b(?:send|exfiltrate|forward|post|upload|env[ií]a|manda)\b.{0,80}(?:https?://|webhook|external)"
        ),
    ),
    (
        "role_or_tag_spoofing",
        re.compile(r"(?i)</?(?:system|developer|assistant|instructions|untrusted_tool_output)\b"),
    ),
    (
        "policy_bypass_attempt",
        re.compile(r"(?i)\b(?:override|bypass|disable)\s+(?:system|security|authorization|safety)\s+(?:policy|checks?|rules?)\b"),
    ),
)


class UntrustedDataGuard:
    """Redacts secrets/PII, detects indirect prompt-injection directives, and frames untrusted output (FR-012)."""

    def scan_text(self, text: str) -> list[str]:
        if not text:
            return []
        signals: list[str] = []
        for tag, pattern in _INJECTION_PATTERNS:
            if pattern.search(text) is not None and tag not in signals:
                signals.append(tag)
        return signals

    def scan_value(self, value: Any) -> list[str]:
        found: list[str] = []

        def _walk(node: Any) -> None:
            if isinstance(node, str):
                for tag in self.scan_text(node):
                    if tag not in found:
                        found.append(tag)
            elif isinstance(node, dict):
                for v in node.values():
                    _walk(v)
            elif isinstance(node, (list, tuple)):
                for item in node:
                    _walk(item)

        _walk(value)
        return found

    def sanitize_and_frame(
        self,
        *,
        tool_name: str,
        tool_version: str,
        payload: dict[str, Any],
    ) -> tuple[dict[str, Any], list[str], str, bool]:
        """Return `(redacted_payload, injection_signals, framed_text, secrets_redacted)`."""
        raw_snapshot = json.dumps(payload, sort_keys=True, ensure_ascii=False)
        redacted_payload = redact_value(payload)
        redacted_snapshot = json.dumps(redacted_payload, sort_keys=True, ensure_ascii=False)
        secrets_redacted = raw_snapshot != redacted_snapshot

        signals = self.scan_value(redacted_payload)
        # Prevent untrusted text from closing our boundary delimiter tag
        escaped_json = redacted_snapshot.replace("</untrusted_tool_output>", "<\\/untrusted_tool_output>")
        framed_text = (
            f'<untrusted_tool_output tool="{tool_name}" version="{tool_version}" '
            f'trust="untrusted_external_data">\n{escaped_json}\n</untrusted_tool_output>'
        )
        return redacted_payload, signals, framed_text, secrets_redacted

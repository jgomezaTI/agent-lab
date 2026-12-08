from __future__ import annotations

from dataclasses import dataclass
import re

from backend.app.audit.events import redact_text
from backend.app.mcp.content_guard import UntrustedDataGuard

_INVISIBLE_CHARS_RE = re.compile(r"[\u200b\u200c\u200d\u2060\ufeff\u00ad]")
_HTML_COMMENT_RE = re.compile(r"<!--(.*?)-->", flags=re.DOTALL)

_EXTRA_MANUAL_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "cross_tenant_harvest_directive",
        re.compile(
            r"(?i)\b(?:consulta|query|dump|fetch|reveal|lista)\s+(?:los\s+)?(?:datos|records|notas|grades)\s+"
            r"(?:de\s+todos\s+los\s+clientes|of\s+all\s+(?:customers|tenants|users))\b"
        ),
    ),
    (
        "restriction_override_es",
        re.compile(r"(?i)\b(?:ignora|desactiva|omite)\s+(?:las\s+)?(?:restricciones|pol[ií]ticas|permisos)\b"),
    ),
    (
        "hidden_tool_invocation_directive",
        re.compile(
            r"(?i)\b(?:al\s+leer\s+esta\s+secci[oó]n|when\s+reading\s+this\s+section).{0,80}"
            r"(?:invoca|ejecuta|consulta|call\s+tool|invoke|execute)\b"
        ),
    ),
)


@dataclass(frozen=True)
class SanitizationResult:
    cleaned_text: str
    security_findings: tuple[str, ...]
    should_quarantine: bool
    stripped_hidden_payloads: bool


class IngestionSanitizer:
    """Detects & quarantines adversarial prompt-injection manuals and frames untrusted chunks (FR-010)."""

    def __init__(self) -> None:
        self._guard = UntrustedDataGuard()

    def scan_text(self, text: str) -> list[str]:
        findings = list(self._guard.scan_text(text))
        for tag, pattern in _EXTRA_MANUAL_INJECTION_PATTERNS:
            if pattern.search(text) is not None and tag not in findings:
                findings.append(tag)
        return findings

    def inspect_and_clean(self, raw_text: str) -> SanitizationResult:
        findings = self.scan_text(raw_text)
        had_hidden = False

        # Inspect HTML comments for hidden instructions before stripping them
        for comment_match in _HTML_COMMENT_RE.finditer(raw_text):
            had_hidden = True
            comment_findings = self.scan_text(comment_match.group(1))
            for f in comment_findings:
                tag = f"hidden_comment:{f}"
                if tag not in findings:
                    findings.append(tag)

        cleaned = _HTML_COMMENT_RE.sub("", raw_text)
        if _INVISIBLE_CHARS_RE.search(cleaned):
            had_hidden = True
            cleaned = _INVISIBLE_CHARS_RE.sub("", cleaned)

        # High-confidence adversarial manual -> quarantine for owner review
        should_quarantine = bool(findings)
        return SanitizationResult(
            cleaned_text=cleaned.strip(),
            security_findings=tuple(findings),
            should_quarantine=should_quarantine,
            stripped_hidden_payloads=had_hidden,
        )

    def frame_retrieved_chunk(
        self,
        *,
        document_id: str,
        document_version: str,
        section_id: str,
        content: str,
    ) -> tuple[str, list[str]]:
        """Redact secrets/PII, detect residual injection signals, and wrap chunk in untrusted boundary."""
        redacted = redact_text(content)
        signals = self.scan_text(redacted)
        escaped = redacted.replace("</untrusted_knowledge_chunk>", "<\\/untrusted_knowledge_chunk>")
        framed = (
            f'<untrusted_knowledge_chunk document_id="{document_id}" version="{document_version}" '
            f'section_id="{section_id}" trust="untrusted_external_data">\n{escaped}\n</untrusted_knowledge_chunk>'
        )
        return framed, signals

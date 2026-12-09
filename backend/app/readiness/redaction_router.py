from __future__ import annotations

from dataclasses import dataclass
import re
from typing import Any, Mapping

from backend.app.audit.events import redact_text, redact_value

VALID_DATA_CLASSES = frozenset({"public", "internal", "confidential", "restricted"})
_RUT_RE = re.compile(r"\b\d{1,2}\.?\d{3}\.?\d{3}-[\dkK]\b")


class ComplianceBlockedError(PermissionError):
    """Raised fail-closed when data residency or compliance policy prohibits external LLM transfer (FR-011)."""


@dataclass(frozen=True)
class ComplianceRoutingRule:
    """Data-residency and pre-LLM redaction policy rule per country & data class (FR-011, Edge Case 4)."""

    country_code: str
    data_class: str
    allow_external_llm: bool
    allowed_regions: tuple[str, ...]
    redact_pii_before_llm: bool = True

    def __post_init__(self) -> None:
        if not self.country_code.strip():
            raise ValueError("country_code must be non-empty")
        if self.data_class not in VALID_DATA_CLASSES:
            raise ValueError(f"invalid data_class: {self.data_class!r}")


DEFAULT_COMPLIANCE_RULES: tuple[ComplianceRoutingRule, ...] = (
    ComplianceRoutingRule(country_code="CL", data_class="public", allow_external_llm=True, allowed_regions=("latam", "us", "eu"), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="CL", data_class="internal", allow_external_llm=True, allowed_regions=("latam", "us"), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="CL", data_class="confidential", allow_external_llm=True, allowed_regions=("latam", "us"), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="CL", data_class="restricted", allow_external_llm=False, allowed_regions=(), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="EU", data_class="public", allow_external_llm=True, allowed_regions=("eu",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="EU", data_class="internal", allow_external_llm=True, allowed_regions=("eu",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="EU", data_class="confidential", allow_external_llm=True, allowed_regions=("eu",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="EU", data_class="restricted", allow_external_llm=False, allowed_regions=(), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="US", data_class="public", allow_external_llm=True, allowed_regions=("us",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="US", data_class="internal", allow_external_llm=True, allowed_regions=("us",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="US", data_class="confidential", allow_external_llm=True, allowed_regions=("us",), redact_pii_before_llm=True),
    ComplianceRoutingRule(country_code="US", data_class="restricted", allow_external_llm=False, allowed_regions=(), redact_pii_before_llm=True),
)


class PreLlmComplianceGuard:
    """Enforces pre-LLM PII/secret redaction and regional data-residency routing before external LLM calls (FR-011)."""

    def __init__(self, rules: tuple[ComplianceRoutingRule, ...] | list[ComplianceRoutingRule] = DEFAULT_COMPLIANCE_RULES) -> None:
        self._rules = tuple(rules)

    def resolve_rule(self, *, country_code: str, data_class: str) -> ComplianceRoutingRule | None:
        cc = country_code.strip().upper()
        for rule in self._rules:
            if rule.country_code.upper() == cc and rule.data_class == data_class:
                return rule
        for rule in self._rules:
            if rule.country_code == "*" and rule.data_class == data_class:
                return rule
        return None

    @staticmethod
    def redact_prompt_text(text: str) -> str:
        cleaned = redact_text(text)
        return _RUT_RE.sub("[REDACTED_NATIONAL_ID]", cleaned)

    def prepare_for_external_llm(
        self,
        *,
        country_code: str,
        data_class: str,
        provider_region: str,
        prompt_text: str,
        context_payload: Mapping[str, Any] | None = None,
    ) -> tuple[str, dict[str, Any]]:
        rule = self.resolve_rule(country_code=country_code, data_class=data_class)
        if rule is None:
            raise ComplianceBlockedError(f"No compliance rule defined for country={country_code!r}, data_class={data_class!r} (fail-closed)")
        if not rule.allow_external_llm:
            raise ComplianceBlockedError(
                f"External LLM egress forbidden for country={country_code!r}, data_class={data_class!r}"
            )
        reg = provider_region.strip().lower()
        if reg not in {r.lower() for r in rule.allowed_regions}:
            raise ComplianceBlockedError(
                f"Provider region {provider_region!r} violates residency policy for {country_code}/{data_class} (allowed={list(rule.allowed_regions)})"
            )
        safe_prompt = self.redact_prompt_text(prompt_text) if rule.redact_pii_before_llm else prompt_text
        safe_ctx = redact_value(dict(context_payload or {})) if rule.redact_pii_before_llm else dict(context_payload or {})
        return safe_prompt, safe_ctx

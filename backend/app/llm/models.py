from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import hashlib
import re
from typing import Any

from backend.app.audit.events import redact_text, redact_value
from backend.app.orchestration.models import stable_prefixed_id, utc_now_iso

RISK_TIERS = {"low", "standard", "high"}
LLM_PROVIDERS = {"openai_compatible", "gemini", "anthropic", "stub"}
TELEMETRY_OUTCOMES = {
    "succeeded",
    "format_failed",
    "provider_failed",
    "egress_blocked",
    "timed_out",
    "cancelled",
}
ESCALATION_TYPES = {
    "clarification_needed",
    "conflict_oscillation",
    "budget_exhausted",
    "reviewer_outage",
    "guardrail_rejected",
    "policy_blocked",
}

_PROFILE_ID_RE = re.compile(r"^[a-z][a-z0-9_.-]{2,63}$")
_ROLE_RE = re.compile(r"^[a-z][a-z0-9_]{2,63}$")
_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")


def default_expiry_iso(*, hours: float = 24.0, now: datetime | None = None) -> str:
    base = now or datetime.now(timezone.utc)
    return (base + timedelta(hours=hours)).isoformat()


@dataclass(frozen=True)
class ModelProfile:
    profile_id: str
    role: str
    risk_tier: str
    provider: str
    model_name: str
    prompt_template_version: str
    max_input_tokens: int = 8192
    max_output_tokens: int = 2048
    temperature: float = 0.1
    timeout_seconds: float = 30.0
    max_format_retries: int = 2
    max_transient_retries: int = 2
    cost_per_1k_input_usd: float = 0.001
    cost_per_1k_output_usd: float = 0.003
    backup_profile_id: str | None = None
    security_eval_passed: bool = True

    def __post_init__(self) -> None:
        if not _PROFILE_ID_RE.match(self.profile_id):
            raise ValueError(f"invalid profile_id: {self.profile_id!r}")
        if not _ROLE_RE.match(self.role):
            raise ValueError(f"invalid role: {self.role!r}")
        if self.risk_tier not in RISK_TIERS:
            raise ValueError(f"invalid risk_tier: {self.risk_tier!r}")
        if self.provider not in LLM_PROVIDERS:
            raise ValueError(f"invalid provider: {self.provider!r}")
        if not self.model_name or len(self.prompt_template_version) < 3:
            raise ValueError("model_name and prompt_template_version are required")
        if self.max_input_tokens < 512:
            raise ValueError("max_input_tokens must be >= 512")
        if self.max_output_tokens < 128:
            raise ValueError("max_output_tokens must be >= 128")
        if not (0.0 <= self.temperature <= 1.0):
            raise ValueError("temperature must be within [0.0, 1.0]")
        if self.timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be > 0")
        if not (0 <= self.max_format_retries <= 5):
            raise ValueError("max_format_retries must be within 0..5")
        if not (0 <= self.max_transient_retries <= 5):
            raise ValueError("max_transient_retries must be within 0..5")
        if self.cost_per_1k_input_usd < 0 or self.cost_per_1k_output_usd < 0:
            raise ValueError("cost rates must be >= 0")
        if self.backup_profile_id is not None and self.backup_profile_id == self.profile_id:
            raise ValueError("backup_profile_id cannot reference the same profile")

    def estimate_cost_usd(self, input_tokens: int, output_tokens: int) -> float:
        cost = (max(0, input_tokens) / 1000.0) * self.cost_per_1k_input_usd + (
            max(0, output_tokens) / 1000.0
        ) * self.cost_per_1k_output_usd
        return round(cost, 6)

    def to_dict(self) -> dict[str, Any]:
        return {
            "profile_id": self.profile_id,
            "role": self.role,
            "risk_tier": self.risk_tier,
            "provider": self.provider,
            "model_name": self.model_name,
            "prompt_template_version": self.prompt_template_version,
            "max_input_tokens": self.max_input_tokens,
            "max_output_tokens": self.max_output_tokens,
            "temperature": self.temperature,
            "timeout_seconds": self.timeout_seconds,
            "max_format_retries": self.max_format_retries,
            "max_transient_retries": self.max_transient_retries,
            "cost_per_1k_input_usd": self.cost_per_1k_input_usd,
            "cost_per_1k_output_usd": self.cost_per_1k_output_usd,
            "backup_profile_id": self.backup_profile_id,
            "security_eval_passed": self.security_eval_passed,
        }


class ModelProfileRegistry:
    """Registry resolving `(role, risk_tier)` profiles and validating backup failover links."""

    def __init__(self) -> None:
        self._by_id: dict[str, ModelProfile] = {}
        self._by_role_tier: dict[tuple[str, str], str] = {}

    def register(self, profile: ModelProfile, *, as_primary: bool = True) -> None:
        if profile.backup_profile_id is not None:
            existing_backup = self._by_id.get(profile.backup_profile_id)
            if existing_backup is not None and existing_backup.backup_profile_id == profile.profile_id:
                raise ValueError(f"cyclic backup_profile_id detected between {profile.profile_id} and {existing_backup.profile_id}")
        self._by_id[profile.profile_id] = profile
        if as_primary:
            self._by_role_tier[(profile.role, profile.risk_tier)] = profile.profile_id

    def get(self, profile_id: str) -> ModelProfile | None:
        return self._by_id.get(profile_id)

    def resolve(self, role: str, risk_tier: str = "standard") -> ModelProfile:
        profile_id = self._by_role_tier.get((role, risk_tier)) or self._by_role_tier.get((role, "standard"))
        if profile_id is None:
            raise KeyError(f"no ModelProfile registered for role={role!r}, risk_tier={risk_tier!r}")
        profile = self._by_id[profile_id]
        if not profile.security_eval_passed:
            raise PermissionError(f"primary ModelProfile '{profile.profile_id}' has not passed security evaluation")
        return profile

    def resolve_backup(self, primary: ModelProfile) -> ModelProfile | None:
        if not primary.backup_profile_id:
            return None
        backup = self._by_id.get(primary.backup_profile_id)
        if backup is None:
            return None
        if backup.profile_id == primary.profile_id:
            raise ValueError("backup_profile_id cannot point to primary profile")
        if not backup.security_eval_passed:
            raise PermissionError(
                f"backup ModelProfile '{backup.profile_id}' is ineligible: security_eval_passed is False"
            )
        return backup


@dataclass(frozen=True)
class PromptTemplateVersion:
    version_id: str
    role: str
    system_instructions: str
    output_schema_id: str
    content_digest: str
    created_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if len(self.version_id) < 3 or not self.role or not self.system_instructions or not self.output_schema_id:
            raise ValueError("PromptTemplateVersion requires version_id, role, system_instructions, and output_schema_id")
        if not _HEX64_RE.match(self.content_digest):
            raise ValueError("content_digest must be a 64-character lowercase SHA-256 hex digest")

    @classmethod
    def create(
        cls,
        *,
        version_id: str,
        role: str,
        system_instructions: str,
        output_schema_id: str,
    ) -> PromptTemplateVersion:
        digest = hashlib.sha256(f"{system_instructions}\n{output_schema_id}".encode("utf-8")).hexdigest()
        return cls(
            version_id=version_id,
            role=role,
            system_instructions=system_instructions,
            output_schema_id=output_schema_id,
            content_digest=digest,
        )


@dataclass(frozen=True)
class ModelInvocationTelemetry:
    """Per-call telemetry record explicitly excluding raw outbound prompts and raw responses."""

    invocation_id: str
    run_id: str
    trace_id: str
    role: str
    model_profile_id: str
    provider: str
    model_version: str
    prompt_template_version: str
    used_backup_failover: bool
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    latency_ms: float
    format_retry_count: int
    transient_retry_count: int
    contract_valid: bool
    outcome: str
    reasoning_summary: str
    created_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if len(self.invocation_id) < 4 or len(self.run_id) < 4 or len(self.trace_id) < 4:
            raise ValueError("telemetry requires invocation_id, run_id, and trace_id")
        if self.provider not in LLM_PROVIDERS:
            raise ValueError(f"invalid provider: {self.provider!r}")
        if self.outcome not in TELEMETRY_OUTCOMES:
            raise ValueError(f"invalid telemetry outcome: {self.outcome!r}")
        if self.input_tokens < 0 or self.output_tokens < 0 or self.estimated_cost_usd < 0 or self.latency_ms < 0:
            raise ValueError("token counts, cost, and latency must be >= 0")

    def to_dict(self) -> dict[str, Any]:
        return {
            "invocation_id": self.invocation_id,
            "run_id": self.run_id,
            "trace_id": self.trace_id,
            "role": self.role,
            "model_profile_id": self.model_profile_id,
            "provider": self.provider,
            "model_version": self.model_version,
            "prompt_template_version": self.prompt_template_version,
            "used_backup_failover": self.used_backup_failover,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "estimated_cost_usd": self.estimated_cost_usd,
            "latency_ms": self.latency_ms,
            "format_retry_count": self.format_retry_count,
            "transient_retry_count": self.transient_retry_count,
            "contract_valid": self.contract_valid,
            "outcome": self.outcome,
            "reasoning_summary": redact_text(self.reasoning_summary),
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class EscalationPayload:
    escalation_id: str
    escalation_type: str
    blocking_reason: str
    missing_evidence_items: tuple[str, ...] = ()
    concrete_questions_for_human: tuple[str, ...] = ()
    conflict_resolution_rationale: str = ""
    answered_by: str | None = None
    answers: dict[str, str] = field(default_factory=dict)
    answered_at: str | None = None
    expires_at: str = field(default_factory=lambda: default_expiry_iso(hours=24.0))

    def __post_init__(self) -> None:
        if len(self.escalation_id) < 4:
            raise ValueError("escalation_id must be at least 4 characters")
        if self.escalation_type not in ESCALATION_TYPES:
            raise ValueError(f"invalid escalation_type: {self.escalation_type!r}")
        if not self.blocking_reason:
            raise ValueError("blocking_reason is required")
        if self.escalation_type == "clarification_needed" and not self.concrete_questions_for_human:
            raise ValueError("clarification_needed requires at least one concrete question for human")

    @classmethod
    def create_clarification(
        cls,
        *,
        run_id: str,
        step_number: int,
        blocking_reason: str,
        missing_evidence_items: list[str] | tuple[str, ...],
        questions: list[str] | tuple[str, ...],
        ttl_hours: float = 24.0,
    ) -> EscalationPayload:
        return cls(
            escalation_id=stable_prefixed_id("esc", [run_id, step_number, blocking_reason, list(questions)]),
            escalation_type="clarification_needed",
            blocking_reason=redact_text(blocking_reason),
            missing_evidence_items=tuple(redact_text(item) for item in missing_evidence_items),
            concrete_questions_for_human=tuple(redact_text(q) for q in questions),
            expires_at=default_expiry_iso(hours=ttl_hours),
        )

    def with_answers(self, *, answered_by: str, answers: dict[str, str]) -> EscalationPayload:
        if not answered_by or not answers:
            raise ValueError("answered_by and non-empty answers are required")
        clean_answers = {str(k): redact_text(str(v)) for k, v in answers.items()}
        return EscalationPayload(
            escalation_id=self.escalation_id,
            escalation_type=self.escalation_type,
            blocking_reason=self.blocking_reason,
            missing_evidence_items=self.missing_evidence_items,
            concrete_questions_for_human=self.concrete_questions_for_human,
            conflict_resolution_rationale=self.conflict_resolution_rationale,
            answered_by=answered_by,
            answers=clean_answers,
            answered_at=utc_now_iso(),
            expires_at=self.expires_at,
        )

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "escalation_id": self.escalation_id,
            "escalation_type": self.escalation_type,
            "blocking_reason": redact_text(self.blocking_reason),
            "missing_evidence_items": [redact_text(i) for i in self.missing_evidence_items],
            "concrete_questions_for_human": [redact_text(q) for q in self.concrete_questions_for_human],
            "conflict_resolution_rationale": redact_text(self.conflict_resolution_rationale),
            "answered_by": self.answered_by,
            "answers": redact_value(dict(self.answers)),
            "answered_at": self.answered_at,
            "expires_at": self.expires_at,
        }
        return payload

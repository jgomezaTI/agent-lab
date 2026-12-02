from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone

from backend.app.orchestration.models import (
    ConsolidatedGateDecision,
    ORCHESTRATOR_ACTIONS,
    OrchestratorDecision,
    ProvisioningRun,
)

ALLOWED_STATE_TRANSITIONS: dict[str, set[str]] = {
    "queued": {"running", "initialized", "generating", "validating", "revision_required", "cancelled", "validation_failed"},
    "running": {"initialized", "generating", "validating", "revision_required", "needs_clarification", "cancelled", "validation_failed"},
    "initialized": {"generating", "needs_clarification", "cancelled", "validation_failed"},
    "generating": {"validating", "needs_clarification", "cancelled", "validation_failed"},
    "validating": {"revision_required", "needs_clarification", "review", "cancelled", "validation_failed"},
    "needs_clarification": {"queued", "running", "initialized", "generating", "revision_required", "cancelled", "validation_failed"},
    "revision_required": {"generating", "needs_clarification", "cancelled", "validation_failed"},
    "review": {"approved", "rejected", "expired", "cancelled"},
    "approved": {"published", "rejected"},
    "rejected": set(),
    "cancelled": set(),
    "expired": set(),
    "validation_failed": set(),
    "published": set(),
}


class GuardrailViolation(PermissionError):
    """Raised when an operation attempts to bypass a mandatory provisioning guardrail."""


class ProvisioningGuardrails:
    """Thin non-bypassable policy/state enforcer wrapping the AI Orchestrator Agent."""

    def assert_transition(self, current_state: str, next_state: str) -> None:
        allowed = ALLOWED_STATE_TRANSITIONS.get(current_state, set())
        if next_state not in allowed:
            raise GuardrailViolation(f"illegal state transition: {current_state} -> {next_state}")

    def check_budget_and_time(
        self,
        run: ProvisioningRun,
        *,
        elapsed_seconds: float,
        cost_units: int = 1,
        additional_cost_usd: float = 0.0,
    ) -> tuple[bool, str]:
        if elapsed_seconds > run.policy.total_timeout_seconds:
            return False, f"total run timeout exceeded ({elapsed_seconds:.2f}s > {run.policy.total_timeout_seconds}s)"
        if run.budget_units_used + cost_units > run.policy.max_budget_units:
            return (
                False,
                f"execution budget exceeded ({run.budget_units_used + cost_units} > {run.policy.max_budget_units} units)",
            )
        if run.total_estimated_cost_usd >= run.max_cost_usd or (
            run.total_estimated_cost_usd + additional_cost_usd > run.max_cost_usd
        ):
            return (
                False,
                f"cost budget exceeded (${run.total_estimated_cost_usd + additional_cost_usd:.4f} >= ${run.max_cost_usd:.4f})",
            )
        return True, ""

    def detect_oscillation(self, run: ProvisioningRun) -> bool:
        """Return True if the exact same blocking finding signatures repeat across 2 consecutive revisions."""
        if len(run.gate_decisions) < 2:
            return False
        prev_gate = run.gate_decisions[-2]
        curr_gate = run.gate_decisions[-1]
        if not curr_gate.blocking_findings:
            return False
        prev_sig = {(f.category, f.rule_id or f.finding_id, f.target) for f in prev_gate.blocking_findings}
        curr_sig = {(f.category, f.rule_id or f.finding_id, f.target) for f in curr_gate.blocking_findings}
        return bool(curr_sig and curr_sig == prev_sig)

    @staticmethod
    def is_expired(expires_at_iso: str | None, *, now: datetime | None = None) -> bool:
        if not expires_at_iso:
            return False
        deadline = datetime.fromisoformat(expires_at_iso)
        current = now or datetime.now(timezone.utc)
        if deadline.tzinfo is None:
            deadline = deadline.replace(tzinfo=timezone.utc)
        return current >= deadline

    def validate_orchestrator_decision(
        self,
        *,
        run: ProvisioningRun,
        decision: OrchestratorDecision,
        latest_gate: ConsolidatedGateDecision | None,
        elapsed_seconds: float,
    ) -> OrchestratorDecision:
        """Validate an AI Orchestrator decision against hard invariants.

        Returns an accepted decision or a fail-closed `rejected_by_guardrail` copy.
        """
        if decision.action not in ORCHESTRATOR_ACTIONS:
            return self._reject(decision, f"unsupported orchestrator action: {decision.action!r}")

        ok_limits, limit_reason = self.check_budget_and_time(run, elapsed_seconds=elapsed_seconds, cost_units=0)
        if not ok_limits and decision.action != "escalate_failure":
            return self._reject(decision, limit_reason)

        if decision.action == "dispatch_generation":
            if run.state not in {"queued", "running", "initialized", "revision_required"}:
                return self._reject(decision, f"cannot dispatch_generation from state {run.state!r}")
            if run.current_iteration >= run.policy.max_iterations:
                return self._reject(
                    decision,
                    f"iteration cap reached ({run.current_iteration}/{run.policy.max_iterations})",
                )
            return self._accept(decision)

        if decision.action == "dispatch_reviews":
            if run.state != "generating" or run.latest_revision is None:
                return self._reject(decision, "dispatch_reviews requires an active generated artifact revision")
            return self._accept(decision)

        if decision.action == "request_clarification":
            if run.state in {"approved", "rejected", "cancelled", "expired", "published", "validation_failed"}:
                return self._reject(decision, f"cannot request_clarification from terminal state {run.state!r}")
            payload = decision.clarification_payload
            if payload is None or not getattr(payload, "concrete_questions_for_human", ()):
                return self._reject(decision, "request_clarification requires structured concrete_questions_for_human")
            return self._accept(decision)

        if decision.action == "request_revision":
            if run.state != "validating" or latest_gate is None:
                return self._reject(decision, "request_revision requires a completed review gate decision")
            if latest_gate.outcome == "ready_for_human_review":
                return self._reject(decision, "cannot request_revision when gate already passed with zero blocking findings")
            if run.current_iteration >= run.policy.max_iterations:
                return self._reject(
                    decision,
                    f"cannot request_revision: iteration limit reached ({run.current_iteration}/{run.policy.max_iterations})",
                )
            if self.detect_oscillation(run):
                return self._reject(
                    decision,
                    "oscillation detected: identical blocking findings repeated across consecutive revisions",
                )
            if not decision.remediation_brief.strip():
                return self._reject(decision, "request_revision requires a non-empty remediation_brief")
            return self._accept(decision)

        if decision.action == "advance_to_human_review":
            if run.state != "validating" or latest_gate is None:
                return self._reject(decision, "advance_to_human_review requires a completed review gate decision")
            if run.latest_revision is None or latest_gate.package_digest != run.latest_revision.package_digest:
                return self._reject(decision, "gate decision digest does not match latest artifact revision")
            if not latest_gate.passed_deterministic:
                return self._reject(decision, "cannot advance_to_human_review while deterministic checks failed")
            if not latest_gate.passed_agent_reviews:
                return self._reject(decision, "cannot advance_to_human_review while mandatory agent reviews failed")
            if latest_gate.blocking_findings or latest_gate.outcome != "ready_for_human_review":
                return self._reject(decision, "cannot advance_to_human_review while blocking findings remain")
            if not run.policy.require_human_approval:
                return self._reject(decision, "human approval guardrail cannot be disabled")
            return self._accept(decision)

        if decision.action == "escalate_failure":
            return self._accept(decision)

        return self._reject(decision, f"unhandled orchestrator action: {decision.action!r}")

    @staticmethod
    def _accept(decision: OrchestratorDecision) -> OrchestratorDecision:
        return replace(decision, guardrail_status="accepted", guardrail_note="")

    @staticmethod
    def _reject(decision: OrchestratorDecision, reason: str) -> OrchestratorDecision:
        return replace(decision, guardrail_status="rejected_by_guardrail", guardrail_note=reason)

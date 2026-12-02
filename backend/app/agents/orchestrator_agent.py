from __future__ import annotations

from typing import Callable

from backend.app.agents.ports import OrchestratorContext
from backend.app.audit.events import redact_text
from backend.app.orchestration.models import (
    ConsolidatedGateDecision,
    OrchestratorDecision,
    stable_prefixed_id,
)

ModelDecider = Callable[[OrchestratorContext], OrchestratorDecision]

UNRESOLVABLE_RULE_IDS = {
    "GATE-MISSING-REVIEWER",
    "GATE-EXCEPTION",
    "GATE-TIMEOUT",
    "GATE-MALFORMED-REPORT",
    "GATE-DIGEST-MISMATCH",
}


class OrchestratorAgent:
    """AI Provisioning Orchestrator agent with pluggable LLM decider seam.

    Plans next actions, chooses optional specialized reviewers, synthesizes conflict-aware
    remediation briefs for the Tool Generator, escalates unresolvable blockers early, and
    drafts an executive summary for the Human Approver. Always wrapped by
    `ProvisioningGuardrails`.
    """

    def __init__(
        self,
        *,
        agent_id: str = "orchestrator_agent_v1",
        model_decider: ModelDecider | None = None,
    ) -> None:
        self.agent_id = agent_id
        self._model_decider = model_decider

    def decide_next_action(self, context: OrchestratorContext) -> OrchestratorDecision:
        if self._model_decider is not None:
            raw = self._model_decider(context)
            return OrchestratorDecision(
                decision_id=raw.decision_id,
                run_id=raw.run_id,
                step_number=raw.step_number,
                orchestrator_agent_id=raw.orchestrator_agent_id,
                action=raw.action,
                rationale=redact_text(raw.rationale),
                guardrail_status=raw.guardrail_status,
                guardrail_note=redact_text(raw.guardrail_note),
                selected_optional_reviewers=raw.selected_optional_reviewers,
                remediation_brief=redact_text(raw.remediation_brief),
                executive_summary=redact_text(raw.executive_summary),
                conflict_resolution_rationale=redact_text(raw.conflict_resolution_rationale),
                clarification_payload=raw.clarification_payload,
                created_at=raw.created_at,
            )

        run = context.run
        decision_id = stable_prefixed_id(
            "orch", [run.run_id, context.step_number, run.state, run.current_iteration]
        )

        if run.state == "initialized":
            return OrchestratorDecision(
                decision_id=decision_id,
                run_id=run.run_id,
                step_number=context.step_number,
                orchestrator_agent_id=self.agent_id,
                action="dispatch_generation",
                rationale=f"Dispatching initial generation for proposal '{context.proposal.name}'.",
            )

        if run.state == "revision_required":
            return OrchestratorDecision(
                decision_id=decision_id,
                run_id=run.run_id,
                step_number=context.step_number,
                orchestrator_agent_id=self.agent_id,
                action="dispatch_generation",
                rationale=f"Dispatching revision {run.current_iteration + 1} to resolve prior blocking findings.",
            )

        if run.state == "generating":
            selected_optional = self._select_optional_reviewers(context)
            return OrchestratorDecision(
                decision_id=decision_id,
                run_id=run.run_id,
                step_number=context.step_number,
                orchestrator_agent_id=self.agent_id,
                action="dispatch_reviews",
                rationale=(
                    f"Dispatching parallel deterministic and specialized agent reviews for revision "
                    f"{context.latest_revision.revision_number if context.latest_revision else run.current_iteration}."
                ),
                selected_optional_reviewers=selected_optional,
            )

        if run.state == "validating" and context.latest_gate is not None:
            gate = context.latest_gate
            if gate.outcome == "ready_for_human_review":
                summary = self._build_executive_summary(context, gate)
                return OrchestratorDecision(
                    decision_id=decision_id,
                    run_id=run.run_id,
                    step_number=context.step_number,
                    orchestrator_agent_id=self.agent_id,
                    action="advance_to_human_review",
                    rationale="All deterministic checks and specialized agent reviews passed with zero blocking findings.",
                    executive_summary=redact_text(summary),
                )

            if self._is_unresolvable(context, gate):
                reason = self._unresolvable_reason(context, gate)
                return OrchestratorDecision(
                    decision_id=decision_id,
                    run_id=run.run_id,
                    step_number=context.step_number,
                    orchestrator_agent_id=self.agent_id,
                    action="escalate_failure",
                    rationale=redact_text(reason),
                )

            if run.current_iteration >= run.policy.max_iterations:
                return OrchestratorDecision(
                    decision_id=decision_id,
                    run_id=run.run_id,
                    step_number=context.step_number,
                    orchestrator_agent_id=self.agent_id,
                    action="escalate_failure",
                    rationale=(
                        f"Escalating after reaching max_iterations ({run.policy.max_iterations}) "
                        f"with {len(gate.blocking_findings)} unresolved blocking finding(s)."
                    ),
                )

            brief = self._synthesize_remediation_brief(gate)
            conflict_rationale = "; ".join(gate.conflicts_detected) if gate.conflicts_detected else ""
            return OrchestratorDecision(
                decision_id=decision_id,
                run_id=run.run_id,
                step_number=context.step_number,
                orchestrator_agent_id=self.agent_id,
                action="request_revision",
                rationale=(
                    f"Requesting revision {run.current_iteration + 1} with synthesized remediation brief "
                    f"covering {len(gate.blocking_findings)} blocking finding(s)."
                ),
                remediation_brief=redact_text(brief),
                conflict_resolution_rationale=redact_text(conflict_rationale),
            )

        return OrchestratorDecision(
            decision_id=decision_id,
            run_id=run.run_id,
            step_number=context.step_number,
            orchestrator_agent_id=self.agent_id,
            action="escalate_failure",
            rationale=f"Cannot determine safe next action from state {run.state!r}; escalating.",
        )

    @staticmethod
    def _select_optional_reviewers(context: OrchestratorContext) -> tuple[str, ...]:
        if not context.available_optional_reviewers:
            return ()
        selected: list[str] = []
        desc = f"{context.proposal.name} {context.proposal.description}".lower()
        for role in context.available_optional_reviewers:
            if role == "compliance_reviewer" or "compliance" in role:
                selected.append(role)
            elif "doc" in role and ("doc" in desc or "grade" in desc or "course" in desc):
                selected.append(role)
            else:
                selected.append(role)
        return tuple(sorted(set(selected)))

    @staticmethod
    def _is_unresolvable(context: OrchestratorContext, gate: ConsolidatedGateDecision) -> bool:
        if any(f.rule_id in UNRESOLVABLE_RULE_IDS for f in gate.blocking_findings):
            return True
        # Detect non-converging conflict oscillation: exact same blocking rule set repeated across consecutive revisions.
        if len(context.run.gate_decisions) >= 2:
            prev_gate = context.run.gate_decisions[-2]
            prev_keys = {(f.category, f.rule_id or f.finding_id, f.target) for f in prev_gate.blocking_findings}
            curr_keys = {(f.category, f.rule_id or f.finding_id, f.target) for f in gate.blocking_findings}
            if curr_keys and curr_keys == prev_keys and gate.conflicts_detected:
                return True
        return False

    @staticmethod
    def _unresolvable_reason(context: OrchestratorContext, gate: ConsolidatedGateDecision) -> str:
        infra_rules = sorted({f.rule_id for f in gate.blocking_findings if f.rule_id in UNRESOLVABLE_RULE_IDS})
        if infra_rules:
            return f"Early escalation due to reviewer/gate infrastructure failure ({', '.join(infra_rules)})."
        return "Early escalation due to unresolved conflicting findings repeating across consecutive revisions."

    @staticmethod
    def _synthesize_remediation_brief(gate: ConsolidatedGateDecision) -> str:
        lines: list[str] = [
            f"Remediation brief for revision {gate.revision_number} ({len(gate.blocking_findings)} blocking finding(s)):"
        ]
        if gate.conflicts_detected:
            lines.append("PRIORITY RULE: Security and contract requirements strictly override optimization advice.")
            for note in gate.conflicts_detected:
                lines.append(f"- Conflict note: {note}")
        for idx, finding in enumerate(gate.blocking_findings, start=1):
            tag = f"[{finding.category.upper()}/{finding.rule_id or finding.finding_id}]"
            lines.append(f"{idx}. {tag} ({finding.target}): {finding.rationale} -> Fix: {finding.remediation}")
        return "\n".join(lines)

    @staticmethod
    def _build_executive_summary(context: OrchestratorContext, gate: ConsolidatedGateDecision) -> str:
        rev_num = gate.revision_number
        roles = ", ".join(r.reviewer_role for r in gate.reports)
        advisory_count = len(gate.advisory_findings)
        return (
            f"Tool '{context.proposal.name}' revision {rev_num} (digest {gate.package_digest[:12]}...) "
            f"passed all mandatory checks ({roles}) after {context.run.current_iteration} iteration(s) "
            f"with 0 blocking findings and {advisory_count} advisory note(s). Ready for human approval."
        )

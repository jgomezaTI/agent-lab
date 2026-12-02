from __future__ import annotations

from datetime import datetime, timedelta, timezone
import threading
import time
from typing import Any, Callable

from backend.app.agents.ports import (
    ArtifactReviewerPort,
    OrchestratorAgentPort,
    OrchestratorContext,
    ToolGeneratorPort,
)
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.audit.events import redact_text
from backend.app.orchestration.gate import consolidate_gate_decision, execute_reviews_in_parallel
from backend.app.orchestration.guardrails import ProvisioningGuardrails
from backend.app.orchestration.models import (
    OrchestratorDecision,
    ProvisioningRun,
    ReviewerPolicy,
    stable_prefixed_id,
    utc_now_iso,
)
from backend.app.provisioning.models import ToolProposal

RunEventHook = Callable[[str, dict[str, Any]], None]
CheckpointHook = Callable[[ProvisioningRun, str, str, tuple[str, ...]], None]


class ProvisioningRunner:
    """Audited execution harness driving `OrchestratorAgentPort` inside `ProvisioningGuardrails`."""

    def __init__(
        self,
        *,
        orchestrator: OrchestratorAgentPort,
        generator: ToolGeneratorPort,
        deterministic_reviewers: list[ArtifactReviewerPort],
        reviewer_registry: ReviewerRegistry,
        guardrails: ProvisioningGuardrails | None = None,
        run_context_holder: dict[str, Any] | None = None,
        review_ttl_hours: float = 24.0,
        clarification_ttl_hours: float = 24.0,
    ) -> None:
        self.orchestrator = orchestrator
        self.generator = generator
        self.deterministic_reviewers = list(deterministic_reviewers)
        self.reviewer_registry = reviewer_registry
        self.guardrails = guardrails or ProvisioningGuardrails()
        self._run_context_holder = run_context_holder if run_context_holder is not None else {}
        self.review_ttl_hours = review_ttl_hours
        self.clarification_ttl_hours = clarification_ttl_hours

    def run(
        self,
        *,
        proposal: ToolProposal,
        graph: dict[str, Any],
        customer_id: str,
        product_id: str,
        environment: str,
        source_commit: str,
        trace_id: str,
        policy: ReviewerPolicy | None = None,
        on_event: RunEventHook | None = None,
        on_checkpoint: CheckpointHook | None = None,
        cancel_event: threading.Event | None = None,
        requested_by: str = "system",
        risk_tier: str = "standard",
        request_text: str = "",
        max_cost_usd: float = 5.0,
    ) -> ProvisioningRun:
        active_policy = policy or ReviewerPolicy()
        run_id = stable_prefixed_id(
            "run", [trace_id, customer_id, product_id, environment, proposal.proposal_id, source_commit]
        )
        run = ProvisioningRun(
            run_id=run_id,
            trace_id=trace_id,
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            proposal_id=proposal.proposal_id,
            graph_id=str(graph.get("graph_id", "")),
            source_commit=source_commit,
            policy=active_policy,
            orchestrator_agent_id=self.orchestrator.agent_id,
            state="initialized",
            requested_by=requested_by,
            risk_tier=risk_tier,
            request_text=request_text or proposal.description,
            max_cost_usd=max_cost_usd,
            last_checkpoint_stage="initialized",
        )
        self._emit(on_event, "provisioning.started", {"run_id": run.run_id, "proposal_id": proposal.proposal_id})
        return self.resume_run(
            run,
            proposal=proposal,
            graph=graph,
            on_event=on_event,
            on_checkpoint=on_checkpoint,
            cancel_event=cancel_event,
        )

    def resume_run(
        self,
        run: ProvisioningRun,
        *,
        proposal: ToolProposal,
        graph: dict[str, Any],
        pending_remediation_brief: str = "",
        pending_finding_ids: tuple[str, ...] = (),
        on_event: RunEventHook | None = None,
        on_checkpoint: CheckpointHook | None = None,
        cancel_event: threading.Event | None = None,
    ) -> ProvisioningRun:
        """Drive or resume a ProvisioningRun from its persisted state/checkpoint."""
        self._run_context_holder["run"] = run
        active_policy = run.policy
        base_elapsed = max(0.0, float(run.active_elapsed_seconds))
        started = time.monotonic()

        def _current_elapsed() -> float:
            return round(base_elapsed + (time.monotonic() - started), 4)

        self._run_context_holder["remaining_timeout_fn"] = lambda: max(
            0.0, active_policy.total_timeout_seconds - _current_elapsed()
        )

        if run.state in {"queued", "running"}:
            # Normalize queued/running entry into the exact resumable checkpoint stage
            if not run.revisions:
                target_state = "initialized"
            elif len(run.gate_decisions) < len(run.revisions):
                target_state = "generating"
            elif pending_remediation_brief or run.last_checkpoint_stage.endswith("_feedback"):
                target_state = "revision_required"
            else:
                target_state = "validating"
            self.guardrails.assert_transition(run.state, target_state)
            run.state = target_state

        step_number = len(run.orchestrator_decisions)
        max_steps = active_policy.max_iterations * 6 + 20
        terminal_or_paused = {
            "needs_clarification",
            "review",
            "validation_failed",
            "approved",
            "rejected",
            "cancelled",
            "expired",
            "published",
        }

        self._save_checkpoint(on_checkpoint, run, run.last_checkpoint_stage, pending_remediation_brief, pending_finding_ids)

        while run.state not in terminal_or_paused:
            if cancel_event is not None and cancel_event.is_set():
                self._cancel_run(run, "cancelled by operator before next orchestrator step", on_event, on_checkpoint)
                break

            step_number += 1
            elapsed = _current_elapsed()
            run.active_elapsed_seconds = elapsed
            if step_number > max_steps:
                self._fail_run(run, f"orchestrator step safety cap exceeded ({max_steps})", on_event, on_checkpoint)
                break

            ok_limits, limit_reason = self.guardrails.check_budget_and_time(run, elapsed_seconds=elapsed, cost_units=1)
            if not ok_limits:
                self._fail_run(run, limit_reason, on_event, on_checkpoint)
                break

            run.budget_units_used += 1
            orch_context = OrchestratorContext(
                run=run,
                proposal=proposal,
                graph=graph,
                available_optional_reviewers=self.reviewer_registry.optional_roles(),
                latest_revision=run.latest_revision,
                latest_gate=run.latest_gate,
                step_number=step_number,
            )

            try:
                raw_decision = self.orchestrator.decide_next_action(orch_context)
            except Exception as exc:  # noqa: BLE001 - intentional fail-closed boundary
                run.active_elapsed_seconds = _current_elapsed()
                if cancel_event is not None and cancel_event.is_set():
                    self._cancel_run(run, "cancelled while awaiting orchestrator decision", on_event, on_checkpoint)
                else:
                    self._fail_run(run, f"orchestrator agent failed closed: {type(exc).__name__}: {exc}", on_event, on_checkpoint)
                break

            run.active_elapsed_seconds = _current_elapsed()
            if not isinstance(raw_decision, OrchestratorDecision):
                self._fail_run(
                    run,
                    f"orchestrator returned malformed decision type: {type(raw_decision).__name__}",
                    on_event,
                    on_checkpoint,
                )
                break

            validated_decision = self.guardrails.validate_orchestrator_decision(
                run=run,
                decision=raw_decision,
                latest_gate=run.latest_gate,
                elapsed_seconds=run.active_elapsed_seconds,
            )
            run.orchestrator_decisions.append(validated_decision)
            self._emit(
                on_event,
                "orchestrator.decision",
                {
                    "run_id": run.run_id,
                    "step_number": validated_decision.step_number,
                    "action": validated_decision.action,
                    "guardrail_status": validated_decision.guardrail_status,
                    "guardrail_note": validated_decision.guardrail_note,
                    "conflict_resolution_rationale": validated_decision.conflict_resolution_rationale,
                    "agent_id": validated_decision.orchestrator_agent_id,
                },
            )

            if validated_decision.guardrail_status != "accepted":
                self._fail_run(
                    run,
                    f"guardrail rejected orchestrator action '{validated_decision.action}': {validated_decision.guardrail_note}",
                    on_event,
                    on_checkpoint,
                )
                break

            action = validated_decision.action
            if action == "request_clarification":
                self.guardrails.assert_transition(run.state, "needs_clarification")
                run.state = "needs_clarification"
                clar = validated_decision.clarification_payload
                if clar is not None:
                    run.clarifications.append(clar)
                    run.clarification_expires_at = clar.expires_at
                else:
                    run.clarification_expires_at = (
                        datetime.now(timezone.utc) + timedelta(hours=self.clarification_ttl_hours)
                    ).isoformat()
                run.last_checkpoint_stage = "needs_clarification"
                self._save_checkpoint(on_checkpoint, run, "needs_clarification", pending_remediation_brief, pending_finding_ids)
                self._emit(
                    on_event,
                    "provisioning.needs_clarification",
                    {
                        "run_id": run.run_id,
                        "escalation_id": clar.escalation_id if clar else "",
                        "questions": list(clar.concrete_questions_for_human) if clar else [],
                        "expires_at": run.clarification_expires_at,
                    },
                )
                break

            if action == "dispatch_generation":
                if cancel_event is not None and cancel_event.is_set():
                    self._cancel_run(run, "cancelled before tool generation", on_event, on_checkpoint)
                    break

                run.active_elapsed_seconds = _current_elapsed()
                ok_gen, gen_reason = self.guardrails.check_budget_and_time(
                    run, elapsed_seconds=run.active_elapsed_seconds, cost_units=1
                )
                if not ok_gen:
                    self._fail_run(run, gen_reason, on_event, on_checkpoint)
                    break

                self.guardrails.assert_transition(run.state, "generating")
                run.state = "generating"
                run.current_iteration += 1
                run.budget_units_used += 1
                try:
                    revision = self.generator.generate(
                        proposal=proposal,
                        graph=graph,
                        source_commit=run.source_commit,
                        revision_number=run.current_iteration,
                        previous_revision=run.latest_revision,
                        remediation_brief=pending_remediation_brief,
                        blocking_finding_ids=pending_finding_ids,
                    )
                except Exception as exc:  # noqa: BLE001 - intentional fail-closed boundary
                    if cancel_event is not None and cancel_event.is_set():
                        self._cancel_run(run, "cancelled during generation", on_event, on_checkpoint)
                    else:
                        self._fail_run(run, f"tool generator refused or failed: {exc}", on_event, on_checkpoint)
                    break

                run.revisions.append(revision)
                run.active_elapsed_seconds = _current_elapsed()
                stage = f"revision_{revision.revision_number}_generated"
                run.last_checkpoint_stage = stage
                self._save_checkpoint(on_checkpoint, run, stage, pending_remediation_brief, pending_finding_ids)
                self._emit(
                    on_event,
                    "revision.generated",
                    {
                        "run_id": run.run_id,
                        "artifact_id": revision.artifact_id,
                        "revision_number": revision.revision_number,
                        "package_digest": revision.package_digest,
                        "agent_id": revision.created_by,
                    },
                )
                continue

            if action == "dispatch_reviews":
                if cancel_event is not None and cancel_event.is_set():
                    self._cancel_run(run, "cancelled before parallel review dispatch", on_event, on_checkpoint)
                    break

                assert run.latest_revision is not None
                agent_reviewers, missing_agent_roles = self.reviewer_registry.resolve_for_run(
                    policy_mandatory_roles=active_policy.mandatory_reviewer_roles,
                    selected_optional_roles=validated_decision.selected_optional_reviewers,
                )
                det_by_role = {r.reviewer_role: r for r in self.deterministic_reviewers}
                missing_det_roles = [r for r in active_policy.mandatory_deterministic_checks if r not in det_by_role]

                run.active_elapsed_seconds = _current_elapsed()
                review_budget_cost = len(agent_reviewers)
                ok_rev, rev_reason = self.guardrails.check_budget_and_time(
                    run, elapsed_seconds=run.active_elapsed_seconds, cost_units=review_budget_cost
                )
                if not ok_rev:
                    self._fail_run(run, rev_reason, on_event, on_checkpoint)
                    break

                self.guardrails.assert_transition(run.state, "validating")
                run.state = "validating"
                run.budget_units_used += review_budget_cost

                all_reviewers = [*self.deterministic_reviewers, *agent_reviewers]
                reports = execute_reviews_in_parallel(
                    run_id=run.run_id,
                    revision=run.latest_revision,
                    proposal=proposal,
                    graph=graph,
                    reviewers=all_reviewers,
                    missing_mandatory_roles=[*missing_det_roles, *missing_agent_roles],
                    step_timeout_seconds=active_policy.step_timeout_seconds,
                )
                gate = consolidate_gate_decision(
                    run_id=run.run_id,
                    revision=run.latest_revision,
                    reports=reports,
                    policy=active_policy,
                    current_iteration=run.current_iteration,
                )
                run.gate_decisions.append(gate)
                run.active_elapsed_seconds = _current_elapsed()
                stage = f"revision_{run.latest_revision.revision_number}_validated"
                run.last_checkpoint_stage = stage
                self._save_checkpoint(on_checkpoint, run, stage, pending_remediation_brief, pending_finding_ids)

                for rep in gate.reports:
                    self._emit(
                        on_event,
                        "review.completed",
                        {
                            "run_id": run.run_id,
                            "artifact_id": rep.artifact_id,
                            "revision_number": rep.revision_number,
                            "reviewer_role": rep.reviewer_role,
                            "reviewer_kind": rep.reviewer_kind,
                            "verdict": rep.verdict,
                            "blocking_count": len(rep.blocking_findings),
                            "advisory_count": len(rep.advisory_findings),
                            "duration_ms": rep.duration_ms,
                            "summary": rep.summary,
                        },
                    )
                continue

            if action == "request_revision":
                assert run.latest_gate is not None
                self.guardrails.assert_transition(run.state, "revision_required")
                run.state = "revision_required"
                pending_remediation_brief = redact_text(validated_decision.remediation_brief)
                pending_finding_ids = tuple(f.finding_id for f in run.latest_gate.blocking_findings)
                stage = f"revision_{run.current_iteration}_feedback"
                run.last_checkpoint_stage = stage
                self._save_checkpoint(on_checkpoint, run, stage, pending_remediation_brief, pending_finding_ids)
                self._emit(
                    on_event,
                    "revision.requested",
                    {
                        "run_id": run.run_id,
                        "from_iteration": run.current_iteration,
                        "blocking_finding_ids": list(pending_finding_ids),
                        "remediation_brief": pending_remediation_brief,
                        "conflict_resolution_rationale": validated_decision.conflict_resolution_rationale,
                    },
                )
                continue

            if action == "advance_to_human_review":
                self.guardrails.assert_transition(run.state, "review")
                run.state = "review"
                run.completed_at = utc_now_iso()
                run.review_expires_at = (
                    datetime.now(timezone.utc) + timedelta(hours=self.review_ttl_hours)
                ).isoformat()
                run.last_checkpoint_stage = "review"
                self._save_checkpoint(on_checkpoint, run, "review", pending_remediation_brief, pending_finding_ids)
                self._emit(
                    on_event,
                    "provisioning.ready_for_human_review",
                    {
                        "run_id": run.run_id,
                        "artifact_id": run.latest_revision.artifact_id if run.latest_revision else "",
                        "revision_number": run.current_iteration,
                        "package_digest": run.latest_revision.package_digest if run.latest_revision else "",
                        "executive_summary": validated_decision.executive_summary,
                        "review_expires_at": run.review_expires_at,
                    },
                )
                break

            if action == "escalate_failure":
                self._fail_run(run, validated_decision.rationale, on_event, on_checkpoint)
                break

        return run

    def _fail_run(
        self,
        run: ProvisioningRun,
        reason: str,
        on_event: RunEventHook | None,
        on_checkpoint: CheckpointHook | None,
    ) -> None:
        safe_reason = redact_text(reason)
        if run.state != "validation_failed":
            self.guardrails.assert_transition(run.state, "validation_failed")
            run.state = "validation_failed"
        run.escalation_required = True
        run.escalation_reason = safe_reason
        run.completed_at = utc_now_iso()
        run.last_checkpoint_stage = "validation_failed"
        self._save_checkpoint(on_checkpoint, run, "validation_failed", "", ())
        self._emit(
            on_event,
            "provisioning.escalated",
            {
                "run_id": run.run_id,
                "iteration": run.current_iteration,
                "reason": safe_reason,
            },
        )

    def _cancel_run(
        self,
        run: ProvisioningRun,
        reason: str,
        on_event: RunEventHook | None,
        on_checkpoint: CheckpointHook | None,
    ) -> None:
        safe_reason = redact_text(reason)
        if run.state != "cancelled":
            self.guardrails.assert_transition(run.state, "cancelled")
            run.state = "cancelled"
        run.escalation_required = False
        run.escalation_reason = safe_reason
        run.completed_at = utc_now_iso()
        run.last_checkpoint_stage = "cancelled"
        self._save_checkpoint(on_checkpoint, run, "cancelled", "", ())
        self._emit(
            on_event,
            "provisioning.cancelled",
            {"run_id": run.run_id, "iteration": run.current_iteration, "reason": safe_reason},
        )

    @staticmethod
    def _save_checkpoint(
        on_checkpoint: CheckpointHook | None,
        run: ProvisioningRun,
        stage: str,
        pending_brief: str,
        pending_ids: tuple[str, ...],
    ) -> None:
        if on_checkpoint is not None:
            on_checkpoint(run, stage, pending_brief, pending_ids)

    @staticmethod
    def _emit(on_event: RunEventHook | None, action: str, metadata: dict[str, Any]) -> None:
        if on_event is not None:
            on_event(action, metadata)

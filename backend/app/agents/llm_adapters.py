from __future__ import annotations

from typing import Any, Callable

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.ports import OrchestratorContext
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import IncompleteProposalError, ToolGeneratorAgent
from backend.app.audit.events import redact_text
from backend.app.llm.models import EscalationPayload, ModelInvocationTelemetry
from backend.app.llm.resilient_client import LLMInvocationError, ResilientLLMClient, StructuredLLMResult
from backend.app.orchestration.models import (
    ArtifactRevision,
    FINDING_CATEGORIES,
    FINDING_SEVERITIES,
    ORCHESTRATOR_ACTIONS,
    OrchestratorDecision,
    ProvisioningRun,
    REVIEW_VERDICTS,
    ReviewFinding,
    ReviewReport,
    stable_prefixed_id,
)
from backend.app.provisioning.models import ToolProposal

TelemetryCallback = Callable[[ModelInvocationTelemetry], None]
CancelCheck = Callable[[], bool]


class CostBudgetExceededError(RuntimeError):
    """Raised before invoking an LLM provider when a run's `max_cost_usd` ceiling would be exceeded."""


def _assert_within_cost_budget(
    client: ResilientLLMClient,
    run: ProvisioningRun | None,
    *,
    role: str,
    risk_tier: str,
    sections: dict[str, Any],
) -> None:
    if run is None:
        return
    if run.total_estimated_cost_usd >= run.max_cost_usd:
        raise CostBudgetExceededError(
            f"pre-invocation cost budget reached (${run.total_estimated_cost_usd:.6f} >= ${run.max_cost_usd:.6f})"
        )
    profile = client.profile_registry.resolve(role, risk_tier)
    # Estimate minimum outbound input token cost before invoking provider
    approx_chars = sum(len(str(v)) for v in sections.values())
    est_input_tokens = min(profile.max_input_tokens, max(16, approx_chars // 4))
    min_call_cost = profile.estimate_cost_usd(est_input_tokens, 0)
    if run.total_estimated_cost_usd + min_call_cost > run.max_cost_usd:
        raise CostBudgetExceededError(
            f"pre-invocation cost budget exceeded: estimated cost (${run.total_estimated_cost_usd + min_call_cost:.6f}) "
            f"would exceed max_cost_usd (${run.max_cost_usd:.6f}) for profile '{profile.profile_id}'"
        )


def _validate_orchestrator_json(data: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    action = data.get("action")
    if action not in ORCHESTRATOR_ACTIONS:
        errors.append(f"invalid action: {action!r}; allowed actions: {sorted(ORCHESTRATOR_ACTIONS)}")
    if not str(data.get("rationale", "")).strip():
        errors.append("missing non-empty rationale")
    if action == "request_clarification":
        clar = data.get("clarification")
        if not isinstance(clar, dict) or not clar.get("concrete_questions_for_human"):
            errors.append("request_clarification requires clarification.concrete_questions_for_human")
    return errors


def _validate_generator_json(data: dict[str, Any]) -> list[str]:
    if data.get("refuse") is True:
        return []
    errors: list[str] = []
    src = data.get("source_files")
    tst = data.get("test_files")
    if not isinstance(src, dict) or not src or not all(isinstance(k, str) and isinstance(v, str) and v.strip() for k, v in src.items()):
        errors.append("source_files must be a non-empty object mapping relative filenames (e.g. 'tool_impl.py') to Python code strings")
    if not isinstance(tst, dict) or not tst or not all(isinstance(k, str) and isinstance(v, str) and v.strip() for k, v in tst.items()):
        errors.append("test_files must be a non-empty object mapping relative test filenames (e.g. 'test_tool_impl.py') to unittest code strings")
    overrides = data.get("manifest_overrides")
    if overrides is not None and not isinstance(overrides, dict):
        errors.append("manifest_overrides must be a JSON object when provided")
    return errors


def _validate_reviewer_json(data: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    verdict = data.get("verdict")
    if verdict not in REVIEW_VERDICTS:
        errors.append(f"invalid verdict: {verdict!r}; allowed verdicts: {sorted(REVIEW_VERDICTS)}")
    if not str(data.get("summary", "")).strip():
        errors.append("missing non-empty summary")
    findings = data.get("findings")
    if not isinstance(findings, list):
        errors.append("findings must be a list")
        return errors
    has_blocking = False
    for idx, f in enumerate(findings):
        if not isinstance(f, dict):
            errors.append(f"finding[{idx}] must be an object")
            continue
        if f.get("category") not in FINDING_CATEGORIES:
            errors.append(f"finding[{idx}] invalid category: {f.get('category')!r}; allowed: {sorted(FINDING_CATEGORIES)}")
        if f.get("severity") not in FINDING_SEVERITIES:
            errors.append(f"finding[{idx}] invalid severity: {f.get('severity')!r}; allowed: {sorted(FINDING_SEVERITIES)}")
        if f.get("severity") == "blocking":
            has_blocking = True
        for req in ("target", "rationale", "remediation"):
            if not str(f.get(req, "")).strip():
                errors.append(f"finding[{idx}] missing {req}")
    if verdict == "approved" and has_blocking:
        errors.append("verdict 'approved' forbidden when blocking findings exist; use 'changes_requested' or 'rejected'")
    return errors


def _attach_telemetry(run: ProvisioningRun | None, telemetry: ModelInvocationTelemetry, cb: TelemetryCallback | None) -> None:
    if run is not None:
        run.telemetry.append(telemetry)
        run.total_tokens_used += telemetry.input_tokens + telemetry.output_tokens
        run.total_estimated_cost_usd = round(run.total_estimated_cost_usd + telemetry.estimated_cost_usd, 6)
        extra_budget_units = (
            telemetry.format_retry_count
            + telemetry.transient_retry_count
            + (1 if telemetry.used_backup_failover else 0)
        )
        run.budget_units_used += extra_budget_units
    if cb is not None:
        cb(telemetry)


def _remaining_timeout_for(run: ProvisioningRun | None, run_context_holder: dict[str, Any] | None = None) -> float | None:
    if run_context_holder is not None:
        fn = run_context_holder.get("remaining_timeout_fn")
        if callable(fn):
            return max(0.0, float(fn()))
    if run is not None:
        return max(0.0, float(run.policy.total_timeout_seconds) - float(run.active_elapsed_seconds))
    return None


def _invoke_and_record(
    client: ResilientLLMClient,
    *,
    run: ProvisioningRun | None,
    run_id: str,
    trace_id: str,
    role: str,
    risk_tier: str,
    sections: dict[str, Any],
    validator: Any,
    on_telemetry: TelemetryCallback | None,
    cancel_check: CancelCheck | None,
    run_context_holder: dict[str, Any] | None = None,
) -> StructuredLLMResult:
    _assert_within_cost_budget(client, run, role=role, risk_tier=risk_tier, sections=sections)
    remaining_timeout = _remaining_timeout_for(run, run_context_holder)
    try:
        res = client.invoke_structured(
            run_id=run_id,
            trace_id=trace_id,
            role=role,
            risk_tier=risk_tier,
            sections=sections,
            validator=validator,
            cancel_check=cancel_check,
            remaining_timeout_seconds=remaining_timeout,
        )
    except LLMInvocationError as exc:
        for item in exc.attempt_telemetry or (exc.telemetry,):
            _attach_telemetry(run, item, on_telemetry)
        raise

    for item in res.attempt_telemetry or (res.telemetry,):
        _attach_telemetry(run, item, on_telemetry)
    return res


def _merge_reports(
    *,
    run_id: str,
    revision: ArtifactRevision,
    role: str,
    llm_data: dict[str, Any],
    baseline_report: ReviewReport,
    duration_ms: float,
) -> ReviewReport:
    """Merge semantic LLM findings with baseline defense-in-depth findings without weakening safety."""
    findings: list[ReviewFinding] = list(baseline_report.findings)
    seen_keys = {(f.rule_id, f.target, f.rationale) for f in findings}

    for idx, item in enumerate(llm_data.get("findings", []), start=1):
        rule_id = str(item.get("rule_id") or f"LLM-{role.upper()}-{idx}")
        target = redact_text(str(item["target"]))
        rationale = redact_text(str(item["rationale"]))
        remediation = redact_text(str(item["remediation"]))
        key = (rule_id, target, rationale)
        if key in seen_keys:
            continue
        seen_keys.add(key)
        findings.append(
            ReviewFinding(
                finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, role, rule_id, target, idx]),
                category=str(item["category"]),
                severity=str(item["severity"]),
                target=target,
                rationale=rationale,
                remediation=remediation,
                rule_id=rule_id,
            )
        )

    has_blocking = any(f.severity == "blocking" for f in findings)
    llm_verdict = str(llm_data["verdict"])
    if has_blocking:
        if "rejected" in {llm_verdict, baseline_report.verdict}:
            verdict = "rejected"
        else:
            verdict = "changes_requested"
    else:
        verdict = "approved"

    summary = redact_text(str(llm_data.get("summary") or baseline_report.summary))
    if has_blocking and "passed" in summary.lower() and baseline_report.blocking_findings:
        summary = baseline_report.summary

    return ReviewReport(
        report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, role, "llm"]),
        run_id=run_id,
        artifact_id=revision.artifact_id,
        revision_number=revision.revision_number,
        package_digest=revision.package_digest,
        reviewer_role=role,
        reviewer_kind="agent",
        verdict=verdict,
        findings=tuple(findings),
        summary=summary,
        duration_ms=round(duration_ms + baseline_report.duration_ms, 2),
    )


def create_llm_orchestrator_agent(
    client: ResilientLLMClient,
    *,
    agent_id: str = "llm_orchestrator_agent_v1",
    on_telemetry: TelemetryCallback | None = None,
    cancel_check: CancelCheck | None = None,
    clarification_ttl_hours: float = 24.0,
    run_context_holder: dict[str, Any] | None = None,
) -> OrchestratorAgent:
    def decider(context: OrchestratorContext) -> OrchestratorDecision:
        run = context.run
        sections: dict[str, Any] = {
            "run_state": {
                "run_id": run.run_id,
                "state": run.state,
                "current_iteration": run.current_iteration,
                "max_iterations": run.policy.max_iterations,
                "risk_tier": run.risk_tier,
                "available_optional_reviewers": list(context.available_optional_reviewers),
            },
            "request_text": run.request_text or context.proposal.description,
            "proposal": context.proposal.to_dict(),
            "graph": context.graph,
            "clarifications": [c.to_dict() if hasattr(c, "to_dict") else c for c in run.clarifications],
        }
        if context.latest_gate is not None:
            sections["latest_gate"] = context.latest_gate.to_dict()

        res = _invoke_and_record(
            client,
            run=run,
            run_id=run.run_id,
            trace_id=run.trace_id,
            role="orchestrator",
            risk_tier=run.risk_tier,
            sections=sections,
            validator=_validate_orchestrator_json,
            on_telemetry=on_telemetry,
            cancel_check=cancel_check,
            run_context_holder=run_context_holder,
        )
        data = res.data

        clarification_payload = None
        if data["action"] == "request_clarification":
            clar = data["clarification"]
            clarification_payload = EscalationPayload.create_clarification(
                run_id=run.run_id,
                step_number=context.step_number,
                blocking_reason=str(clar.get("blocking_reason") or data["rationale"]),
                missing_evidence_items=list(clar.get("missing_evidence_items", [])),
                questions=list(clar["concrete_questions_for_human"]),
                ttl_hours=clarification_ttl_hours,
            )

        return OrchestratorDecision(
            decision_id=stable_prefixed_id("orch", [run.run_id, context.step_number, data["action"], run.current_iteration]),
            run_id=run.run_id,
            step_number=context.step_number,
            orchestrator_agent_id=agent_id,
            action=str(data["action"]),
            rationale=redact_text(str(data["rationale"])),
            selected_optional_reviewers=tuple(str(r) for r in data.get("selected_optional_reviewers", [])),
            remediation_brief=redact_text(str(data.get("remediation_brief", ""))),
            executive_summary=redact_text(str(data.get("executive_summary", ""))),
            conflict_resolution_rationale=redact_text(str(data.get("conflict_resolution_rationale", ""))),
            clarification_payload=clarification_payload,
        )

    return OrchestratorAgent(agent_id=agent_id, model_decider=decider)


def create_llm_tool_generator_agent(
    client: ResilientLLMClient,
    *,
    run_context_holder: dict[str, Any],
    agent_id: str = "llm_tool_generator_v1",
    on_telemetry: TelemetryCallback | None = None,
    cancel_check: CancelCheck | None = None,
) -> ToolGeneratorAgent:
    def model_gen(
        proposal: ToolProposal,
        graph: dict[str, Any],
        revision_number: int,
        remediation_brief: str,
    ) -> tuple[dict[str, str], dict[str, str]]:
        run: ProvisioningRun | None = run_context_holder.get("run")
        run_id = run.run_id if run else f"run_{proposal.proposal_id}"
        trace_id = run.trace_id if run else f"trace_{proposal.proposal_id}"
        risk_tier = run.risk_tier if run else "standard"
        sections = {
            "request_text": (run.request_text if run and run.request_text else proposal.description),
            "proposal": proposal.to_dict(),
            "graph": graph,
            "revision_number": revision_number,
            "remediation_brief": remediation_brief,
            "clarifications": [c.to_dict() if hasattr(c, "to_dict") else c for c in (run.clarifications if run else [])],
        }
        res = _invoke_and_record(
            client,
            run=run,
            run_id=run_id,
            trace_id=trace_id,
            role="tool_generator",
            risk_tier=risk_tier,
            sections=sections,
            validator=_validate_generator_json,
            on_telemetry=on_telemetry,
            cancel_check=cancel_check,
            run_context_holder=run_context_holder,
        )
        if res.data.get("refuse") is True:
            missing = ", ".join(str(x) for x in res.data.get("missing_evidence", ["authorized data interface"]))
            raise IncompleteProposalError(f"LLM Tool Generator refused incomplete request: {missing}")
        overrides = res.data.get("manifest_overrides")
        if isinstance(overrides, dict) and overrides:
            return dict(res.data["source_files"]), dict(res.data["test_files"]), dict(overrides)
        return dict(res.data["source_files"]), dict(res.data["test_files"])

    return ToolGeneratorAgent(agent_id=agent_id, model_generator=model_gen)


def create_llm_security_reviewer_agent(
    client: ResilientLLMClient,
    *,
    run_context_holder: dict[str, Any],
    agent_id: str = "llm_security_reviewer_v1",
    on_telemetry: TelemetryCallback | None = None,
    cancel_check: CancelCheck | None = None,
) -> SecurityReviewerAgent:
    baseline = SecurityReviewerAgent()

    def model_rev(
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        baseline_report = baseline.review(run_id=run_id, revision=revision, proposal=proposal, graph=graph)
        run: ProvisioningRun | None = run_context_holder.get("run")
        trace_id = run.trace_id if run else f"trace_{run_id}"
        risk_tier = run.risk_tier if run else "standard"
        sec_sections = {
            "proposal": proposal.to_dict(),
            "manifest": revision.manifest,
            "source_files": revision.source_files,
            "test_files": revision.test_files,
        }
        res = _invoke_and_record(
            client,
            run=run,
            run_id=run_id,
            trace_id=trace_id,
            role="security_reviewer",
            risk_tier=risk_tier,
            sections=sec_sections,
            validator=_validate_reviewer_json,
            on_telemetry=on_telemetry,
            cancel_check=cancel_check,
            run_context_holder=run_context_holder,
        )
        return _merge_reports(
            run_id=run_id,
            revision=revision,
            role="security_reviewer",
            llm_data=res.data,
            baseline_report=baseline_report,
            duration_ms=res.telemetry.latency_ms,
        )

    return SecurityReviewerAgent(agent_id=agent_id, model_reviewer=model_rev)


def create_llm_optimization_reviewer_agent(
    client: ResilientLLMClient,
    *,
    run_context_holder: dict[str, Any],
    agent_id: str = "llm_optimization_reviewer_v1",
    on_telemetry: TelemetryCallback | None = None,
    cancel_check: CancelCheck | None = None,
) -> OptimizationReviewerAgent:
    baseline = OptimizationReviewerAgent()

    def model_rev(
        run_id: str,
        revision: ArtifactRevision,
        proposal: ToolProposal,
        graph: dict[str, Any],
    ) -> ReviewReport:
        baseline_report = baseline.review(run_id=run_id, revision=revision, proposal=proposal, graph=graph)
        run: ProvisioningRun | None = run_context_holder.get("run")
        trace_id = run.trace_id if run else f"trace_{run_id}"
        risk_tier = run.risk_tier if run else "standard"
        opt_sections = {
            "proposal": proposal.to_dict(),
            "manifest": revision.manifest,
            "source_files": revision.source_files,
            "test_files": revision.test_files,
        }
        res = _invoke_and_record(
            client,
            run=run,
            run_id=run_id,
            trace_id=trace_id,
            role="optimization_reviewer",
            risk_tier=risk_tier,
            sections=opt_sections,
            validator=_validate_reviewer_json,
            on_telemetry=on_telemetry,
            cancel_check=cancel_check,
            run_context_holder=run_context_holder,
        )
        return _merge_reports(
            run_id=run_id,
            revision=revision,
            role="optimization_reviewer",
            llm_data=res.data,
            baseline_report=baseline_report,
            duration_ms=res.telemetry.latency_ms,
        )

    return OptimizationReviewerAgent(agent_id=agent_id, model_reviewer=model_rev)


# Aliases matching task specification identifiers
create_llm_orchestrator_decider = create_llm_orchestrator_agent
create_llm_tool_generator = create_llm_tool_generator_agent
create_llm_security_reviewer = create_llm_security_reviewer_agent
create_llm_optimization_reviewer = create_llm_optimization_reviewer_agent

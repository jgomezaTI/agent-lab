from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
import time
from typing import Any

from backend.app.agents.ports import ArtifactReviewerPort
from backend.app.audit.events import redact_text
from backend.app.orchestration.models import (
    ArtifactRevision,
    ConsolidatedGateDecision,
    ReviewFinding,
    ReviewReport,
    ReviewerPolicy,
    stable_prefixed_id,
)
from backend.app.provisioning.models import ToolProposal


def _redact_finding(finding: ReviewFinding) -> ReviewFinding:
    return ReviewFinding(
        finding_id=finding.finding_id,
        category=finding.category,
        severity=finding.severity,
        target=redact_text(finding.target),
        rationale=redact_text(finding.rationale),
        remediation=redact_text(finding.remediation),
        rule_id=finding.rule_id,
    )


def _redact_report(report: ReviewReport) -> ReviewReport:
    return ReviewReport(
        report_id=report.report_id,
        run_id=report.run_id,
        artifact_id=report.artifact_id,
        revision_number=report.revision_number,
        package_digest=report.package_digest,
        reviewer_role=report.reviewer_role,
        reviewer_kind=report.reviewer_kind,
        verdict=report.verdict,
        findings=tuple(_redact_finding(f) for f in report.findings),
        summary=redact_text(report.summary),
        duration_ms=report.duration_ms,
        created_at=report.created_at,
    )


def _fail_closed_report(
    *,
    run_id: str,
    revision: ArtifactRevision,
    reviewer_role: str,
    reviewer_kind: str,
    reason: str,
    duration_ms: float,
    rule_id: str = "GATE-FAIL-CLOSED",
) -> ReviewReport:
    safe_reason = redact_text(reason)
    finding = ReviewFinding(
        finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, reviewer_role, rule_id]),
        category="deterministic_safety" if reviewer_kind == "deterministic" else "security",
        severity="blocking",
        target=reviewer_role,
        rationale=f"Reviewer '{reviewer_role}' failed closed: {safe_reason}",
        remediation=f"Resolve failure in reviewer '{reviewer_role}' and re-run validation before approval.",
        rule_id=rule_id,
    )
    return ReviewReport(
        report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, reviewer_role, "failed"]),
        run_id=run_id,
        artifact_id=revision.artifact_id,
        revision_number=revision.revision_number,
        package_digest=revision.package_digest,
        reviewer_role=reviewer_role,
        reviewer_kind=reviewer_kind if reviewer_kind in {"deterministic", "agent"} else "agent",
        verdict="rejected",
        findings=(finding,),
        summary=f"Fail-closed rejection for {reviewer_role}: {safe_reason}",
        duration_ms=max(0.0, duration_ms),
    )


def execute_reviews_in_parallel(
    *,
    run_id: str,
    revision: ArtifactRevision,
    proposal: ToolProposal,
    graph: dict[str, Any],
    reviewers: list[ArtifactReviewerPort],
    missing_mandatory_roles: list[str],
    step_timeout_seconds: float,
) -> list[ReviewReport]:
    """Run all deterministic and agent reviewers concurrently with fail-closed wrapping."""
    reports: list[ReviewReport] = []

    for missing_role in sorted(missing_mandatory_roles):
        kind = "deterministic" if missing_role in {"contract_validation", "static_safety", "sandbox_tests"} else "agent"
        reports.append(
            _fail_closed_report(
                run_id=run_id,
                revision=revision,
                reviewer_role=missing_role,
                reviewer_kind=kind,
                reason="mandatory reviewer role is not registered",
                duration_ms=0.0,
                rule_id="GATE-MISSING-REVIEWER",
            )
        )

    if not reviewers:
        return reports

    def _run_one(reviewer: ArtifactReviewerPort) -> ReviewReport:
        started = time.monotonic()
        raw = reviewer.review(run_id=run_id, revision=revision, proposal=proposal, graph=graph)
        elapsed_ms = round((time.monotonic() - started) * 1000.0, 2)
        if not isinstance(raw, ReviewReport):
            return _fail_closed_report(
                run_id=run_id,
                revision=revision,
                reviewer_role=reviewer.reviewer_role,
                reviewer_kind=reviewer.reviewer_kind,
                reason=f"malformed report type: {type(raw).__name__}",
                duration_ms=elapsed_ms,
                rule_id="GATE-MALFORMED-REPORT",
            )
        if raw.package_digest != revision.package_digest or raw.revision_number != revision.revision_number:
            return _fail_closed_report(
                run_id=run_id,
                revision=revision,
                reviewer_role=reviewer.reviewer_role,
                reviewer_kind=reviewer.reviewer_kind,
                reason="report digest or revision_number mismatch",
                duration_ms=elapsed_ms,
                rule_id="GATE-DIGEST-MISMATCH",
            )
        return _redact_report(raw)

    max_workers = max(1, min(len(reviewers), 8))
    executor = ThreadPoolExecutor(max_workers=max_workers)
    try:
        future_map = {executor.submit(_run_one, rev): (rev, time.monotonic()) for rev in reviewers}
        for future, (rev, submitted_at) in future_map.items():
            remaining = max(0.01, step_timeout_seconds - (time.monotonic() - submitted_at))
            try:
                report = future.result(timeout=remaining)
            except FuturesTimeoutError:
                elapsed_ms = round((time.monotonic() - submitted_at) * 1000.0, 2)
                report = _fail_closed_report(
                    run_id=run_id,
                    revision=revision,
                    reviewer_role=rev.reviewer_role,
                    reviewer_kind=rev.reviewer_kind,
                    reason=f"reviewer timed out after {step_timeout_seconds}s",
                    duration_ms=elapsed_ms,
                    rule_id="GATE-TIMEOUT",
                )
            except Exception as exc:  # noqa: BLE001 - intentional fail-closed boundary
                elapsed_ms = round((time.monotonic() - submitted_at) * 1000.0, 2)
                report = _fail_closed_report(
                    run_id=run_id,
                    revision=revision,
                    reviewer_role=rev.reviewer_role,
                    reviewer_kind=rev.reviewer_kind,
                    reason=f"{type(exc).__name__}: {exc}",
                    duration_ms=elapsed_ms,
                    rule_id="GATE-EXCEPTION",
                )
            reports.append(report)
    finally:
        executor.shutdown(wait=False, cancel_futures=True)

    return sorted(reports, key=lambda r: (r.reviewer_kind, r.reviewer_role))


def _detect_conflicts(findings: list[ReviewFinding]) -> tuple[str, ...]:
    high_priority_targets: dict[str, list[ReviewFinding]] = {}
    opt_targets: dict[str, list[ReviewFinding]] = {}
    for finding in findings:
        base_target = finding.target.split(":", 1)[0]
        if finding.category in {"deterministic_safety", "contract", "security"}:
            high_priority_targets.setdefault(base_target, []).append(finding)
        elif finding.category in {"optimization", "quality"}:
            opt_targets.setdefault(base_target, []).append(finding)

    conflicts: list[str] = []
    for target in sorted(set(high_priority_targets) & set(opt_targets)):
        sec_ids = ", ".join(sorted(f.finding_id for f in high_priority_targets[target]))
        opt_ids = ", ".join(sorted(f.finding_id for f in opt_targets[target]))
        conflicts.append(
            f"Target '{target}' has both security/contract findings ({sec_ids}) and optimization/quality findings ({opt_ids}); security and contract compliance take precedence."
        )
    return tuple(conflicts)


def consolidate_gate_decision(
    *,
    run_id: str,
    revision: ArtifactRevision,
    reports: list[ReviewReport],
    policy: ReviewerPolicy,
    current_iteration: int,
) -> ConsolidatedGateDecision:
    """Deterministically consolidate parallel review reports into a gate decision."""
    sorted_reports = tuple(sorted((_redact_report(r) for r in reports), key=lambda r: (r.reviewer_kind, r.reviewer_role)))
    by_role = {r.reviewer_role: r for r in sorted_reports}

    mandatory_det = list(policy.mandatory_deterministic_checks)
    mandatory_agents = list(policy.mandatory_reviewer_roles)

    passed_deterministic = all(
        (role in by_role and by_role[role].reviewer_kind == "deterministic" and by_role[role].verdict == "approved")
        for role in mandatory_det
    )
    passed_agent_reviews = all(
        (role in by_role and by_role[role].verdict == "approved")
        for role in mandatory_agents
    )
    # Any additional optional reviewer that executed and rejected/requested changes also blocks.
    all_reports_approved = all(r.verdict == "approved" for r in sorted_reports)

    all_findings = [f for r in sorted_reports for f in r.findings]
    blocking = sorted(
        (f for f in all_findings if f.severity == "blocking"),
        key=lambda f: (policy.priority_rank(f.category), f.target, f.finding_id),
    )
    advisory = sorted(
        (f for f in all_findings if f.severity == "advisory"),
        key=lambda f: (policy.priority_rank(f.category), f.target, f.finding_id),
    )
    conflicts = _detect_conflicts(all_findings)

    if passed_deterministic and passed_agent_reviews and all_reports_approved and not blocking:
        outcome = "ready_for_human_review"
    elif current_iteration >= policy.max_iterations:
        outcome = "validation_failed"
    else:
        outcome = "revision_required"

    gate_id = stable_prefixed_id(
        "gate",
        [run_id, revision.revision_number, revision.package_digest, [r.report_id for r in sorted_reports]],
    )
    return ConsolidatedGateDecision(
        gate_id=gate_id,
        run_id=run_id,
        artifact_id=revision.artifact_id,
        revision_number=revision.revision_number,
        package_digest=revision.package_digest,
        reports=sorted_reports,
        outcome=outcome,
        blocking_findings=tuple(blocking),
        advisory_findings=tuple(advisory),
        conflicts_detected=conflicts,
        passed_deterministic=passed_deterministic,
        passed_agent_reviews=passed_agent_reviews and all_reports_approved,
    )

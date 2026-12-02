from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from backend.app.orchestration.models import (
    HumanApprovalDecision,
    ProvisioningRun,
    stable_prefixed_id,
    utc_now_iso,
)
from .models import GeneratedArtifact, ToolProposal, ValidationCheck
from .provenance import artifact_id, package_digest


def build_artifact(
    proposal: ToolProposal,
    source_commit: str,
    graph_id: str,
    checks: list[ValidationCheck],
    version: str = "0.1.0",
) -> GeneratedArtifact:
    manifest = {"proposal": proposal.to_dict(), "source_commit": source_commit, "graph_id": graph_id, "version": version}
    return GeneratedArtifact(
        artifact_id=artifact_id(proposal.proposal_id, source_commit, graph_id),
        artifact_version=version,
        proposal_id=proposal.proposal_id,
        source_commit=source_commit,
        graph_id=graph_id,
        package_digest=package_digest(manifest),
        checks=checks,
    )


def approve_artifact(artifact: GeneratedArtifact, approver: str) -> GeneratedArtifact:
    if not all(check.status == "passed" for check in artifact.checks):
        raise ValueError("artifact cannot be approved while validation checks are failing")
    artifact.approved_by = approver
    artifact.approved_at = datetime.now(timezone.utc).isoformat()
    artifact.lifecycle_state = "approved"
    return artifact


def approve_artifact_revision(
    run: ProvisioningRun,
    *,
    approver: str,
    expected_digest: str,
    rationale: str = "Approved after inspecting consolidated review summary.",
) -> HumanApprovalDecision:
    if run.state != "review":
        raise ValueError(f"run must be in 'review' state to approve (current: {run.state!r})")
    revision = run.latest_revision
    gate = run.latest_gate
    if revision is None or gate is None:
        raise ValueError("run lacks an evaluated artifact revision and gate decision")
    if gate.outcome != "ready_for_human_review" or gate.blocking_findings or not (
        gate.passed_deterministic and gate.passed_agent_reviews
    ):
        raise ValueError("artifact revision cannot be approved while checks or reviews are failing")
    if revision.package_digest != expected_digest or gate.package_digest != expected_digest:
        raise ValueError("approval digest mismatch: expected_digest does not match active evaluated revision")
    if gate.revision_number != revision.revision_number:
        raise ValueError("gate decision does not match latest artifact revision number")

    decision = HumanApprovalDecision(
        decision_id=stable_prefixed_id("hum", [run.run_id, revision.revision_number, expected_digest, "approved"]),
        run_id=run.run_id,
        artifact_id=revision.artifact_id,
        revision_number=revision.revision_number,
        package_digest=expected_digest,
        gate_id=gate.gate_id,
        decision="approved",
        decided_by=approver,
        rationale=rationale,
    )
    run.human_decision = decision
    run.state = "approved"
    run.completed_at = utc_now_iso()
    return decision


def reject_artifact_revision(
    run: ProvisioningRun,
    *,
    approver: str,
    expected_digest: str,
    rationale: str,
) -> HumanApprovalDecision:
    if run.state not in {"review", "approved"}:
        raise ValueError(f"run must be in 'review' or 'approved' state to reject (current: {run.state!r})")
    revision = run.latest_revision
    gate = run.latest_gate
    if revision is None or gate is None:
        raise ValueError("run lacks an evaluated artifact revision and gate decision")
    if revision.package_digest != expected_digest:
        raise ValueError("rejection digest mismatch: expected_digest does not match active revision")

    decision = HumanApprovalDecision(
        decision_id=stable_prefixed_id("hum", [run.run_id, revision.revision_number, expected_digest, "rejected"]),
        run_id=run.run_id,
        artifact_id=revision.artifact_id,
        revision_number=revision.revision_number,
        package_digest=expected_digest,
        gate_id=gate.gate_id,
        decision="rejected",
        decided_by=approver,
        rationale=rationale,
    )
    run.human_decision = decision
    run.state = "rejected"
    run.completed_at = utc_now_iso()
    return decision


def build_human_review_summary(run: ProvisioningRun) -> dict[str, Any]:
    revision = run.latest_revision
    gate = run.latest_gate
    exec_summaries = [d.executive_summary for d in run.orchestrator_decisions if d.executive_summary]
    return {
        "run_id": run.run_id,
        "trace_id": run.trace_id,
        "state": run.state,
        "customer_id": run.customer_id,
        "product_id": run.product_id,
        "environment": run.environment,
        "provenance": {
            "proposal_id": run.proposal_id,
            "graph_id": run.graph_id,
            "source_commit": run.source_commit,
            "artifact_id": revision.artifact_id if revision else "",
            "revision_number": revision.revision_number if revision else 0,
            "package_digest": revision.package_digest if revision else "",
        },
        "iterations": run.current_iteration,
        "executive_summary": exec_summaries[-1] if exec_summaries else "",
        "deterministic_checks": [
            {"role": r.reviewer_role, "verdict": r.verdict, "summary": r.summary}
            for r in (gate.reports if gate else ())
            if r.reviewer_kind == "deterministic"
        ],
        "agent_reviews": [
            {
                "role": r.reviewer_role,
                "verdict": r.verdict,
                "blocking_count": len(r.blocking_findings),
                "advisory_count": len(r.advisory_findings),
                "summary": r.summary,
            }
            for r in (gate.reports if gate else ())
            if r.reviewer_kind == "agent"
        ],
        "blocking_findings": [f.to_dict() for f in (gate.blocking_findings if gate else ())],
        "advisory_findings": [f.to_dict() for f in (gate.advisory_findings if gate else ())],
        "conflicts_detected": list(gate.conflicts_detected) if gate else [],
        "human_decision": run.human_decision.to_dict() if run.human_decision else None,
    }


def to_generated_artifact(run: ProvisioningRun) -> GeneratedArtifact:
    revision = run.latest_revision
    gate = run.latest_gate
    if revision is None or gate is None:
        raise ValueError("cannot convert run without revision and gate decision")
    checks = [
        ValidationCheck(
            name=report.reviewer_role,
            status="passed" if report.verdict == "approved" else "failed",
            evidence=report.summary,
        )
        for report in gate.reports
    ]
    approved_by = ""
    approved_at = ""
    if run.human_decision and run.human_decision.decision == "approved":
        approved_by = run.human_decision.decided_by
        approved_at = run.human_decision.decided_at
    return GeneratedArtifact(
        artifact_id=revision.artifact_id,
        artifact_version=revision.artifact_version,
        proposal_id=revision.proposal_id,
        source_commit=revision.source_commit,
        graph_id=revision.graph_id,
        package_digest=revision.package_digest,
        checks=checks,
        lifecycle_state=run.state,
        approved_by=approved_by,
        approved_at=approved_at,
    )

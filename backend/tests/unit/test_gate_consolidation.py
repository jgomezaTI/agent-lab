import time
import unittest

from backend.app.orchestration.gate import consolidate_gate_decision, execute_reviews_in_parallel
from backend.app.orchestration.models import (
    ArtifactRevision,
    ReviewFinding,
    ReviewReport,
    ReviewerPolicy,
)
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    make_valid_proposal,
)


def _make_revision() -> ArtifactRevision:
    proposal = make_valid_proposal()
    return ArtifactRevision.create(
        artifact_id="artifact_gate_0001",
        artifact_version="0.1.0",
        revision_number=1,
        proposal_id=proposal.proposal_id,
        graph_id=SAMPLE_GRAPH["graph_id"],
        source_commit=SAMPLE_SOURCE_COMMIT,
        source_files={"tool_impl.py": CLEAN_TOOL_SOURCE},
        test_files={"test_tool_impl.py": CLEAN_TOOL_TEST},
        manifest={
            "name": proposal.name,
            "permissions": proposal.permissions,
            "data_sources": proposal.data_sources,
            "risk_level": proposal.risk_level,
            "input_schema": proposal.input_schema,
            "output_schema": proposal.output_schema,
        },
        created_by="tool_generator_agent",
    )


class _CrashingReviewer:
    reviewer_role = "security_reviewer"
    reviewer_kind = "agent"

    def review(self, *, run_id, revision, proposal, graph):
        raise RuntimeError("boom with Bearer supersecrettoken12345")


class _SlowReviewer:
    reviewer_role = "optimization_reviewer"
    reviewer_kind = "agent"

    def review(self, *, run_id, revision, proposal, graph):
        time.sleep(0.5)
        raise RuntimeError("should have timed out")


class _StaticFindingReviewer:
    def __init__(self, role: str, kind: str, finding: ReviewFinding) -> None:
        self.reviewer_role = role
        self.reviewer_kind = kind
        self._finding = finding

    def review(self, *, run_id, revision, proposal, graph) -> ReviewReport:
        return ReviewReport(
            report_id=f"rep_{self.reviewer_role}",
            run_id=run_id,
            artifact_id=revision.artifact_id,
            revision_number=revision.revision_number,
            package_digest=revision.package_digest,
            reviewer_role=self.reviewer_role,
            reviewer_kind=self.reviewer_kind,
            verdict="changes_requested",
            findings=(self._finding,),
            summary=f"Finding from {self.reviewer_role} token=ghp_abcdef1234567890abcdef",
            duration_ms=1.0,
        )


class TestGateConsolidation(unittest.TestCase):
    def test_crashing_and_timing_out_reviewers_fail_closed_with_redaction(self) -> None:
        revision = _make_revision()
        proposal = make_valid_proposal()
        reports = execute_reviews_in_parallel(
            run_id="run_gate_01",
            revision=revision,
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            reviewers=[_CrashingReviewer(), _SlowReviewer()],
            missing_mandatory_roles=["contract_validation"],
            step_timeout_seconds=0.05,
        )
        by_role = {r.reviewer_role: r for r in reports}
        self.assertEqual(by_role["security_reviewer"].verdict, "rejected")
        self.assertNotIn("supersecrettoken12345", by_role["security_reviewer"].summary)
        self.assertIn("[REDACTED]", by_role["security_reviewer"].summary)
        self.assertEqual(by_role["optimization_reviewer"].verdict, "rejected")
        self.assertEqual(by_role["optimization_reviewer"].findings[0].rule_id, "GATE-TIMEOUT")
        self.assertEqual(by_role["contract_validation"].findings[0].rule_id, "GATE-MISSING-REVIEWER")

    def test_priority_ordering_and_conflict_detection(self) -> None:
        revision = _make_revision()
        proposal = make_valid_proposal()
        opt_finding = ReviewFinding(
            finding_id="find_opt_1",
            category="optimization",
            severity="blocking",
            target="tool_impl.py:10",
            rationale="Avoid redundant lookup.",
            remediation="Cache within request.",
            rule_id="OPT-001",
        )
        sec_finding = ReviewFinding(
            finding_id="find_sec_1",
            category="security",
            severity="blocking",
            target="tool_impl.py:10",
            rationale="Missing customer_id check.",
            remediation="Enforce customer_id isolation.",
            rule_id="SEC-002",
        )
        reports = execute_reviews_in_parallel(
            run_id="run_gate_02",
            revision=revision,
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            reviewers=[
                _StaticFindingReviewer("optimization_reviewer", "agent", opt_finding),
                _StaticFindingReviewer("security_reviewer", "agent", sec_finding),
            ],
            missing_mandatory_roles=[],
            step_timeout_seconds=5.0,
        )
        gate = consolidate_gate_decision(
            run_id="run_gate_02",
            revision=revision,
            reports=reports,
            policy=ReviewerPolicy(),
            current_iteration=1,
        )
        self.assertEqual(gate.outcome, "revision_required")
        self.assertEqual([f.category for f in gate.blocking_findings], ["security", "optimization"])
        self.assertTrue(gate.conflicts_detected)
        self.assertIn("precedence", gate.conflicts_detected[0])
        for report in gate.reports:
            self.assertNotIn("ghp_abcdef", report.summary)


if __name__ == "__main__":
    unittest.main()

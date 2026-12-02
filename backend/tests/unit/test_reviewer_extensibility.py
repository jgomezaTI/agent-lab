import unittest

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.orchestration.models import (
    ReviewFinding,
    ReviewReport,
    ReviewerPolicy,
    stable_prefixed_id,
)
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.tests.fixtures.provisioning_fixtures import (
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    make_valid_proposal,
)


class _ComplianceReviewer:
    reviewer_role = "compliance_reviewer"
    reviewer_kind = "agent"

    def __init__(self, *, should_block: bool) -> None:
        self._should_block = should_block

    def review(self, *, run_id, revision, proposal, graph) -> ReviewReport:
        if self._should_block:
            finding = ReviewFinding(
                finding_id=stable_prefixed_id("find", [run_id, revision.revision_number, "COMP-001"]),
                category="compliance",
                severity="blocking",
                target="manifest.data_sources",
                rationale="Data residency policy tag is required for compliance review.",
                remediation="Attach approved data classification tag in manifest.",
                rule_id="COMP-001",
            )
            return ReviewReport(
                report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, self.reviewer_role]),
                run_id=run_id,
                artifact_id=revision.artifact_id,
                revision_number=revision.revision_number,
                package_digest=revision.package_digest,
                reviewer_role=self.reviewer_role,
                reviewer_kind=self.reviewer_kind,
                verdict="changes_requested",
                findings=(finding,),
                summary="Compliance review blocked artifact.",
                duration_ms=1.0,
            )
        return ReviewReport(
            report_id=stable_prefixed_id("rep", [run_id, revision.revision_number, self.reviewer_role]),
            run_id=run_id,
            artifact_id=revision.artifact_id,
            revision_number=revision.revision_number,
            package_digest=revision.package_digest,
            reviewer_role=self.reviewer_role,
            reviewer_kind=self.reviewer_kind,
            verdict="approved",
            findings=(),
            summary="Compliance review passed.",
            duration_ms=1.0,
        )


class TestReviewerExtensibility(unittest.TestCase):
    def test_custom_compliance_reviewer_participates_and_blocks_without_gate_changes(self) -> None:
        registry = ReviewerRegistry()
        registry.register(SecurityReviewerAgent(), mandatory=True)
        registry.register(OptimizationReviewerAgent(), mandatory=True)
        registry.register(_ComplianceReviewer(should_block=True), mandatory=False)

        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=registry,
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_ext_block",
            policy=ReviewerPolicy(max_iterations=1),
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertIsNotNone(run.latest_gate)
        roles = {r.reviewer_role for r in run.latest_gate.reports}
        self.assertIn("compliance_reviewer", roles)
        self.assertTrue(any(f.rule_id == "COMP-001" for f in run.latest_gate.blocking_findings))

    def test_custom_compliance_reviewer_approves_clean_artifact(self) -> None:
        registry = ReviewerRegistry()
        registry.register(SecurityReviewerAgent(), mandatory=True)
        registry.register(OptimizationReviewerAgent(), mandatory=True)
        registry.register(_ComplianceReviewer(should_block=False), mandatory=False)

        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=registry,
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_ext_pass",
        )
        self.assertEqual(run.state, "review")
        self.assertIn("compliance_reviewer", {r.reviewer_role for r in run.latest_gate.reports})


if __name__ == "__main__":
    unittest.main()

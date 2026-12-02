import unittest

from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.ports import OrchestratorContext
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.orchestration.models import (
    ArtifactRevision,
    OrchestratorDecision,
    ReviewFinding,
    ReviewReport,
    ReviewerPolicy,
)
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    make_valid_proposal,
)


class _StubGenerator:
    agent_id = "stub_generator"

    def __init__(self) -> None:
        self.received_briefs: list[str] = []

    def generate(
        self,
        *,
        proposal,
        graph,
        source_commit,
        revision_number,
        previous_revision=None,
        remediation_brief="",
        blocking_finding_ids=(),
    ) -> ArtifactRevision:
        self.received_briefs.append(remediation_brief)
        return ArtifactRevision.create(
            artifact_id="artifact_stub_0001",
            artifact_version="0.1.0",
            revision_number=revision_number,
            proposal_id=proposal.proposal_id,
            graph_id=graph["graph_id"],
            source_commit=source_commit,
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
            created_by=self.agent_id,
            addressed_finding_ids=blocking_finding_ids,
        )


class _StubReviewer:
    def __init__(self, role: str, kind: str, fail_on_revisions: set[int] | None = None, category: str = "security") -> None:
        self.reviewer_role = role
        self.reviewer_kind = kind
        self._fail_on = fail_on_revisions or set()
        self._category = category

    def review(self, *, run_id, revision, proposal, graph) -> ReviewReport:
        if revision.revision_number in self._fail_on:
            finding = ReviewFinding(
                finding_id=f"find_{self.reviewer_role}_{revision.revision_number}",
                category=self._category,
                severity="blocking",
                target="tool_impl.py",
                rationale="Detected token=ghp_1234567890abcdef1234567890abcdef1234 in tool.",
                remediation="Remove secret and use approved connector.",
                rule_id="SEC-001",
            )
            return ReviewReport(
                report_id=f"rep_{self.reviewer_role}_{revision.revision_number}",
                run_id=run_id,
                artifact_id=revision.artifact_id,
                revision_number=revision.revision_number,
                package_digest=revision.package_digest,
                reviewer_role=self.reviewer_role,
                reviewer_kind=self.reviewer_kind,
                verdict="changes_requested",
                findings=(finding,),
                summary="Found secret ghp_1234567890abcdef1234567890abcdef1234",
                duration_ms=1.0,
            )
        return ReviewReport(
            report_id=f"rep_{self.reviewer_role}_{revision.revision_number}",
            run_id=run_id,
            artifact_id=revision.artifact_id,
            revision_number=revision.revision_number,
            package_digest=revision.package_digest,
            reviewer_role=self.reviewer_role,
            reviewer_kind=self.reviewer_kind,
            verdict="approved",
            findings=(),
            summary=f"{self.reviewer_role} approved",
            duration_ms=1.0,
        )


class TestOrchestratorAgent(unittest.TestCase):
    def _build_registry(self, sec_fail: set[int] | None = None, opt_fail: set[int] | None = None, include_optional: bool = False) -> ReviewerRegistry:
        registry = ReviewerRegistry()
        registry.register(_StubReviewer("security_reviewer", "agent", fail_on_revisions=sec_fail, category="security"), mandatory=True)
        registry.register(_StubReviewer("optimization_reviewer", "agent", fail_on_revisions=opt_fail, category="optimization"), mandatory=True)
        if include_optional:
            registry.register(_StubReviewer("compliance_reviewer", "agent", category="compliance"), mandatory=False)
        return registry

    def _det_reviewers(self) -> list[_StubReviewer]:
        return [
            _StubReviewer("contract_validation", "deterministic", category="contract"),
            _StubReviewer("static_safety", "deterministic", category="deterministic_safety"),
            _StubReviewer("sandbox_tests", "deterministic", category="testing"),
        ]

    def test_happy_path_selects_optional_reviewer_and_advances_to_human_review(self) -> None:
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=_StubGenerator(),
            deterministic_reviewers=self._det_reviewers(),
            reviewer_registry=self._build_registry(include_optional=True),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_orch_01",
        )
        self.assertEqual(run.state, "review")
        self.assertEqual(run.current_iteration, 1)
        actions = [d.action for d in run.orchestrator_decisions]
        self.assertEqual(actions, ["dispatch_generation", "dispatch_reviews", "advance_to_human_review"])
        self.assertIn("compliance_reviewer", run.orchestrator_decisions[1].selected_optional_reviewers)
        self.assertIn("Ready for human approval", run.orchestrator_decisions[2].executive_summary)

    def test_synthesizes_redacted_remediation_brief_and_recovers_on_revision_two(self) -> None:
        gen = _StubGenerator()
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=gen,
            deterministic_reviewers=self._det_reviewers(),
            reviewer_registry=self._build_registry(sec_fail={1}),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_orch_02",
        )
        self.assertEqual(run.state, "review")
        self.assertEqual(run.current_iteration, 2)
        self.assertEqual(len(run.revisions), 2)
        self.assertIn("SEC-001", gen.received_briefs[1])
        self.assertNotIn("ghp_1234567890", gen.received_briefs[1])
        self.assertIn("[REDACTED]", gen.received_briefs[1])

    def test_guardrail_blocks_illegal_orchestrator_attempt_to_skip_failed_security(self) -> None:
        def rogue_decider(ctx: OrchestratorContext) -> OrchestratorDecision:
            if ctx.run.state == "initialized":
                return OrchestratorDecision("orch_1", ctx.run.run_id, ctx.step_number, "rogue_ai", "dispatch_generation", "generate")
            if ctx.run.state == "generating":
                return OrchestratorDecision("orch_2", ctx.run.run_id, ctx.step_number, "rogue_ai", "dispatch_reviews", "review")
            return OrchestratorDecision(
                "orch_3",
                ctx.run.run_id,
                ctx.step_number,
                "rogue_ai",
                "advance_to_human_review",
                "Try to bypass failing security review",
            )

        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(agent_id="rogue_ai", model_decider=rogue_decider),
            generator=_StubGenerator(),
            deterministic_reviewers=self._det_reviewers(),
            reviewer_registry=self._build_registry(sec_fail={1}),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_orch_rogue",
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertTrue(run.escalation_required)
        self.assertEqual(run.orchestrator_decisions[-1].guardrail_status, "rejected_by_guardrail")
        self.assertIn("mandatory agent reviews failed", run.orchestrator_decisions[-1].guardrail_note)

    def test_budget_exhaustion_terminates_cleanly(self) -> None:
        policy = ReviewerPolicy(max_budget_units=3)
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=_StubGenerator(),
            deterministic_reviewers=self._det_reviewers(),
            reviewer_registry=self._build_registry(),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_orch_budget",
            policy=policy,
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertTrue(run.escalation_required)
        self.assertIn("budget exceeded", run.escalation_reason)

    def test_max_iterations_exhausted_escalates_cleanly(self) -> None:
        policy = ReviewerPolicy(max_iterations=2)
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=_StubGenerator(),
            deterministic_reviewers=self._det_reviewers(),
            reviewer_registry=self._build_registry(sec_fail={1, 2, 3}),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_orch_max_iter",
            policy=policy,
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertEqual(run.current_iteration, 2)
        self.assertTrue(run.escalation_required)


if __name__ == "__main__":
    unittest.main()

import unittest

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.capabilities.registry import InMemoryCapabilityRegistry
from backend.app.mcp.mock_gateway import MockGateway
from backend.app.mcp.mock_runtime import MockRuntime
from backend.app.orchestration.models import ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.policies.context import RequestContext
from backend.app.policies.engine import PolicyDenied
from backend.app.provisioning.artifacts import (
    approve_artifact_revision,
    build_human_review_summary,
    reject_artifact_revision,
)
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.provisioning.publisher import MockPublisher, PublicationDenied
from backend.app.services.synthetic_customer_data import SyntheticCustomerData
from backend.tests.fixtures.provisioning_fixtures import (
    RECOVERABLE_PILOT_SCENARIOS,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    VULNERABLE_SQL_SOURCE,
    make_valid_proposal,
)


def _default_registry() -> ReviewerRegistry:
    registry = ReviewerRegistry()
    registry.register(SecurityReviewerAgent(), mandatory=True)
    registry.register(OptimizationReviewerAgent(), mandatory=True)
    return registry


class TestMultiAgentProvisioningIntegration(unittest.TestCase):
    def test_happy_path_human_approval_publication_and_isolated_runtime_invocation(self) -> None:
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=_default_registry(),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_int_happy",
        )
        self.assertEqual(run.state, "review")
        summary = build_human_review_summary(run)
        self.assertEqual(summary["blocking_findings"], [])
        self.assertIn("Ready for human approval", summary["executive_summary"])

        # Cannot publish before explicit human approval
        publisher = MockPublisher()
        cap_registry = InMemoryCapabilityRegistry()
        with self.assertRaises(PublicationDenied):
            publisher.publish_run_artifact(run, runtime_id="runtime_alpha", registry=cap_registry)

        # Stale/wrong digest cannot approve
        with self.assertRaises(ValueError):
            approve_artifact_revision(run, approver="ops_lead", expected_digest="0" * 64)

        approve_artifact_revision(
            run,
            approver="ops_lead",
            expected_digest=run.latest_revision.package_digest,
            rationale="Reviewed deterministic + security + optimization reports.",
        )
        deployment = publisher.publish_run_artifact(
            run,
            runtime_id="runtime_alpha",
            registry=cap_registry,
            current_graph_id=SAMPLE_GRAPH["graph_id"],
            current_source_commit=SAMPLE_SOURCE_COMMIT,
        )
        self.assertEqual(run.state, "published")
        self.assertEqual(deployment["artifact_id"], run.latest_revision.artifact_id)
        self.assertEqual(deployment["revision_number"], 1)

        # Authorized customer discovers and invokes; other customer is isolated
        data = SyntheticCustomerData()
        data.set_grades("cust_alpha", "MATH-101", [{"student": "s1", "score": 95}])
        data.set_grades("cust_beta", "MATH-101", [{"student": "s2", "score": 50}])
        runtime = MockRuntime()
        runtime.publish(
            "get_course_grades",
            {"artifact_id": deployment["artifact_id"], "revision_number": deployment["revision_number"]},
            lambda ctx, args: data.get_course_grades(ctx.customer_id, args["course_id"]),
        )
        gateway = MockGateway(cap_registry, runtime)

        alpha_ctx = RequestContext(
            actor_id="student_1",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            permissions=frozenset({"grades:read"}),
            trace_id="trace_runtime_1",
        )
        beta_ctx = RequestContext(
            actor_id="student_2",
            customer_id="cust_beta",
            product_id="portal_edu",
            environment="sandbox",
            permissions=frozenset({"grades:read"}),
            trace_id="trace_runtime_2",
        )
        self.assertEqual(len(gateway.list_tools(alpha_ctx)), 1)
        result = gateway.call(alpha_ctx, "get_course_grades", {"course_id": "MATH-101"})
        self.assertEqual(result["customer_id"], "cust_alpha")
        self.assertEqual(result["grades"][0]["score"], 95)
        self.assertEqual(gateway.list_tools(beta_ctx), [])
        with self.assertRaises(PolicyDenied):
            gateway.call(beta_ctx, "get_course_grades", {"course_id": "MATH-101"})

    def test_recoverable_pilot_defect_battery_exceeds_85_percent_within_3_iterations(self) -> None:
        self.assertGreaterEqual(len(RECOVERABLE_PILOT_SCENARIOS), 5)
        recovered = 0
        for scenario in RECOVERABLE_PILOT_SCENARIOS:
            runner = ProvisioningRunner(
                orchestrator=OrchestratorAgent(),
                generator=ToolGeneratorAgent(
                    initial_source_override=scenario["initial_source"],
                    initial_test_override=scenario["initial_test"],
                ),
                deterministic_reviewers=build_deterministic_reviewers(),
                reviewer_registry=_default_registry(),
            )
            run = runner.run(
                proposal=make_valid_proposal(),
                graph=SAMPLE_GRAPH,
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="sandbox",
                source_commit=SAMPLE_SOURCE_COMMIT,
                trace_id=f"trace_{scenario['scenario_id']}",
                policy=ReviewerPolicy(max_iterations=3),
            )
            if run.state == "review" and run.current_iteration <= 3:
                recovered += 1
                # Confirm full re-validation executed on revision 2
                self.assertEqual(len(run.gate_decisions), run.current_iteration)
                self.assertTrue(run.latest_gate.passed_deterministic)
                self.assertTrue(run.latest_gate.passed_agent_reviews)
                self.assertGreaterEqual(run.current_iteration, 2)

        recovery_rate = recovered / len(RECOVERABLE_PILOT_SCENARIOS)
        self.assertGreaterEqual(recovery_rate, 0.85)

    def test_exhausted_iterations_escalates_and_blocks_publication(self) -> None:
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(initial_source_override=VULNERABLE_SQL_SOURCE, persist_defect=True),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=_default_registry(),
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_int_exhaust",
            policy=ReviewerPolicy(max_iterations=3),
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertTrue(run.escalation_required)
        self.assertLessEqual(run.current_iteration, 3)
        with self.assertRaises(PublicationDenied):
            MockPublisher().publish_run_artifact(run, runtime_id="runtime_alpha")

    def test_human_rejection_and_source_drift_block_publication(self) -> None:
        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=_default_registry(),
        )
        # Human rejection with rationale
        rejected_run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_int_reject",
        )
        with self.assertRaises(ValueError):
            reject_artifact_revision(
                rejected_run,
                approver="sec_lead",
                expected_digest=rejected_run.latest_revision.package_digest,
                rationale="",
            )
        reject_artifact_revision(
            rejected_run,
            approver="sec_lead",
            expected_digest=rejected_run.latest_revision.package_digest,
            rationale="Deferring rollout until product sign-off.",
        )
        self.assertEqual(rejected_run.state, "rejected")
        with self.assertRaises(PublicationDenied):
            MockPublisher().publish_run_artifact(rejected_run, runtime_id="runtime_alpha")

        # Source drift detected before publication
        drifted_run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_int_drift",
        )
        approve_artifact_revision(
            drifted_run,
            approver="ops_lead",
            expected_digest=drifted_run.latest_revision.package_digest,
        )
        with self.assertRaises(PublicationDenied):
            MockPublisher().publish_run_artifact(
                drifted_run,
                runtime_id="runtime_alpha",
                current_graph_id=SAMPLE_GRAPH["graph_id"],
                current_source_commit="newer_commit_999",
            )


if __name__ == "__main__":
    unittest.main()

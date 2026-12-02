import json
import unittest

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.audit.events import InMemoryAuditSink
from backend.app.capabilities.registry import InMemoryCapabilityRegistry
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.policies.context import RequestContext
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.provisioning.publisher import MockPublisher
from backend.app.services.audited_workflow import AuditedMultiAgentProvisioningService
from backend.tests.fixtures.provisioning_fixtures import (
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    VULNERABLE_SECRET_SOURCE,
    make_valid_proposal,
)


class TestProvisioningAudit(unittest.TestCase):
    def test_chronological_trace_replay_and_secret_redaction_across_two_iterations(self) -> None:
        registry = ReviewerRegistry()
        registry.register(SecurityReviewerAgent(), mandatory=True)
        registry.register(OptimizationReviewerAgent(), mandatory=True)

        runner = ProvisioningRunner(
            orchestrator=OrchestratorAgent(),
            generator=ToolGeneratorAgent(initial_source_override=VULNERABLE_SECRET_SOURCE),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=registry,
        )
        audit = InMemoryAuditSink()
        publisher = MockPublisher()
        service = AuditedMultiAgentProvisioningService(runner=runner, publisher=publisher, audit=audit)

        ctx = RequestContext(
            actor_id="platform_operator",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            permissions=frozenset({"grades:read"}),
            trace_id="trace_audit_2iter",
        )
        run = service.execute_provisioning(
            context=ctx,
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            source_commit=SAMPLE_SOURCE_COMMIT,
        )
        self.assertEqual(run.state, "review")
        self.assertEqual(run.current_iteration, 2)

        service.approve_revision(
            context=ctx,
            run=run,
            expected_digest=run.latest_revision.package_digest,
            rationale="Approved with Bearer secret_token_should_redact_999",
        )
        cap_registry = InMemoryCapabilityRegistry()
        service.publish_run(
            context=ctx,
            run=run,
            runtime_id="runtime_alpha",
            registry=cap_registry,
            current_graph_id=SAMPLE_GRAPH["graph_id"],
            current_source_commit=SAMPLE_SOURCE_COMMIT,
        )

        trace_events = audit.by_trace("trace_audit_2iter")
        actions = [e["action"] for e in trace_events]
        self.assertEqual(actions[0], "provisioning.started")
        self.assertIn("orchestrator.decision", actions)
        self.assertIn("revision.generated", actions)
        self.assertIn("review.completed", actions)
        self.assertIn("revision.requested", actions)
        self.assertIn("provisioning.ready_for_human_review", actions)
        self.assertIn("human.approval", actions)
        self.assertEqual(actions[-1], "artifact.publication")

        # Verify zero secret leakage across audit events, review reports, and orchestrator briefs
        serialized_audit = json.dumps(trace_events)
        self.assertNotIn("ghp_1234567890", serialized_audit)
        self.assertNotIn("secret_token_should_redact_999", serialized_audit)
        self.assertIn("[REDACTED]", serialized_audit)

        serialized_run = json.dumps(
            {
                "decisions": [d.to_dict() for d in run.orchestrator_decisions],
                "gates": [g.to_dict() for g in run.gate_decisions],
            }
        )
        self.assertNotIn("ghp_1234567890", serialized_run)


if __name__ == "__main__":
    unittest.main()

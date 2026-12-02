import json
from pathlib import Path
import re
import unittest

from backend.app.orchestration.models import (
    ArtifactRevision,
    ConsolidatedGateDecision,
    HumanApprovalDecision,
    OrchestratorDecision,
    ProvisioningRun,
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

CONTRACTS_DIR = Path(__file__).resolve().parents[3] / "contracts"
SPEC_CONTRACTS_DIR = (
    Path(__file__).resolve().parents[3]
    / "specs"
    / "002-multi-agent-tool-provisioning"
    / "contracts"
)


class TestProvisioningContracts(unittest.TestCase):
    def test_runtime_contracts_match_spec_contracts(self) -> None:
        for name in (
            "artifact-revision.schema.json",
            "review-report.schema.json",
            "provisioning-run.schema.json",
        ):
            spec_data = json.loads((SPEC_CONTRACTS_DIR / name).read_text(encoding="utf-8"))
            runtime_data = json.loads((CONTRACTS_DIR / name).read_text(encoding="utf-8"))
            self.assertEqual(spec_data, runtime_data)

    def test_environment_enum_matches_capability_registry_contract(self) -> None:
        cap_schema = json.loads((CONTRACTS_DIR / "capability-registry.schema.json").read_text(encoding="utf-8"))
        run_schema = json.loads((CONTRACTS_DIR / "provisioning-run.schema.json").read_text(encoding="utf-8"))
        self.assertEqual(
            cap_schema["properties"]["environment"]["enum"],
            run_schema["properties"]["environment"]["enum"],
        )

    def test_artifact_revision_digest_and_relative_path_constraints(self) -> None:
        proposal = make_valid_proposal()
        revision = ArtifactRevision.create(
            artifact_id="artifact_grades_01",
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
                "dependencies": [],
            },
            created_by="tool_generator_agent",
        )
        payload = revision.to_dict()
        self.assertRegex(payload["package_digest"], r"^[a-f0-9]{64}$")
        schema = json.loads((CONTRACTS_DIR / "artifact-revision.schema.json").read_text(encoding="utf-8"))
        for req in schema["required"]:
            self.assertIn(req, payload)

        with self.assertRaises(ValueError):
            ArtifactRevision.create(
                artifact_id="artifact_grades_01",
                artifact_version="0.1.0",
                revision_number=1,
                proposal_id=proposal.proposal_id,
                graph_id=SAMPLE_GRAPH["graph_id"],
                source_commit=SAMPLE_SOURCE_COMMIT,
                source_files={"../escape.py": CLEAN_TOOL_SOURCE},
                test_files={"test_tool_impl.py": CLEAN_TOOL_TEST},
                manifest=revision.manifest,
                created_by="tool_generator_agent",
            )

    def test_review_report_forbids_approved_with_blocking_finding(self) -> None:
        proposal = make_valid_proposal()
        revision = ArtifactRevision.create(
            artifact_id="artifact_grades_01",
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
        blocking = ReviewFinding(
            finding_id="find_sec_001",
            category="security",
            severity="blocking",
            target="tool_impl.py",
            rationale="Raw SQL query detected.",
            remediation="Use approved parameterized connector.",
            rule_id="SEC-001",
        )
        with self.assertRaises(ValueError):
            ReviewReport(
                report_id="rep_001",
                run_id="run_001",
                artifact_id=revision.artifact_id,
                revision_number=1,
                package_digest=revision.package_digest,
                reviewer_role="security_reviewer",
                reviewer_kind="agent",
                verdict="approved",
                findings=(blocking,),
                summary="Invalid approved report",
                duration_ms=1.0,
            )

    def test_provisioning_run_and_human_decision_contract_fields(self) -> None:
        proposal = make_valid_proposal()
        policy = ReviewerPolicy()
        revision = ArtifactRevision.create(
            artifact_id="artifact_grades_01",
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
        report = ReviewReport(
            report_id="rep_sec_01",
            run_id="run_0001",
            artifact_id=revision.artifact_id,
            revision_number=1,
            package_digest=revision.package_digest,
            reviewer_role="security_reviewer",
            reviewer_kind="agent",
            verdict="approved",
            findings=(),
            summary="Clean security review",
            duration_ms=2.5,
        )
        gate = ConsolidatedGateDecision(
            gate_id="gate_0001",
            run_id="run_0001",
            artifact_id=revision.artifact_id,
            revision_number=1,
            package_digest=revision.package_digest,
            reports=(report,),
            outcome="ready_for_human_review",
            blocking_findings=(),
            advisory_findings=(),
            conflicts_detected=(),
            passed_deterministic=True,
            passed_agent_reviews=True,
        )
        decision = OrchestratorDecision(
            decision_id="orch_0001",
            run_id="run_0001",
            step_number=1,
            orchestrator_agent_id="orchestrator_agent_v1",
            action="advance_to_human_review",
            rationale="All checks passed.",
            executive_summary="Ready for human sign-off.",
        )
        human = HumanApprovalDecision(
            decision_id="hum_0001",
            run_id="run_0001",
            artifact_id=revision.artifact_id,
            revision_number=1,
            package_digest=revision.package_digest,
            gate_id=gate.gate_id,
            decision="approved",
            decided_by="security_owner",
            rationale="Verified provenance and tests.",
        )
        run = ProvisioningRun(
            run_id="run_0001",
            trace_id="trace_0001",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            proposal_id=proposal.proposal_id,
            graph_id=SAMPLE_GRAPH["graph_id"],
            source_commit=SAMPLE_SOURCE_COMMIT,
            policy=policy,
            orchestrator_agent_id="orchestrator_agent_v1",
            state="approved",
            current_iteration=1,
            orchestrator_decisions=[decision],
            revisions=[revision],
            gate_decisions=[gate],
            human_decision=human,
        )
        run_schema = json.loads((CONTRACTS_DIR / "provisioning-run.schema.json").read_text(encoding="utf-8"))
        serialized = run.to_dict()
        for req in run_schema["required"]:
            self.assertIn(req, serialized)
        self.assertIn(serialized["environment"], run_schema["properties"]["environment"]["enum"])
        self.assertTrue(re.match(r"^[a-f0-9]{64}$", serialized["human_decision"]["package_digest"]))

        with self.assertRaises(ValueError):
            HumanApprovalDecision(
                decision_id="hum_0002",
                run_id="run_0001",
                artifact_id=revision.artifact_id,
                revision_number=1,
                package_digest=revision.package_digest,
                gate_id=gate.gate_id,
                decision="rejected",
                decided_by="security_owner",
                rationale="   ",
            )


if __name__ == "__main__":
    unittest.main()

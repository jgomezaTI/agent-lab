import unittest

from backend.app.agents.tool_generator import IncompleteProposalError, ToolGeneratorAgent
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.tests.fixtures.provisioning_fixtures import (
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    VULNERABLE_NO_ISOLATION_SOURCE,
    make_incomplete_proposal,
    make_valid_proposal,
)


class TestToolGenerator(unittest.TestCase):
    def test_generates_deterministic_artifact_passing_all_deterministic_checks(self) -> None:
        proposal = make_valid_proposal()
        generator = ToolGeneratorAgent()
        rev1 = generator.generate(
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            source_commit=SAMPLE_SOURCE_COMMIT,
            revision_number=1,
        )
        rev1_repeat = generator.generate(
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            source_commit=SAMPLE_SOURCE_COMMIT,
            revision_number=1,
        )
        self.assertEqual(rev1.package_digest, rev1_repeat.package_digest)
        self.assertEqual(rev1.proposal_id, proposal.proposal_id)
        self.assertEqual(rev1.graph_id, SAMPLE_GRAPH["graph_id"])
        self.assertEqual(rev1.source_commit, SAMPLE_SOURCE_COMMIT)

        for reviewer in build_deterministic_reviewers():
            report = reviewer.review(run_id="run_gen_01", revision=rev1, proposal=proposal, graph=SAMPLE_GRAPH)
            self.assertEqual(report.verdict, "approved", msg=f"{reviewer.reviewer_role}: {report.findings}")

    def test_refuses_incomplete_proposal_with_missing_evidence(self) -> None:
        generator = ToolGeneratorAgent()
        with self.assertRaises(IncompleteProposalError):
            generator.generate(
                proposal=make_incomplete_proposal(),
                graph=SAMPLE_GRAPH,
                source_commit=SAMPLE_SOURCE_COMMIT,
                revision_number=1,
            )

    def test_remediation_produces_revision_two_with_new_digest_and_addressed_findings(self) -> None:
        proposal = make_valid_proposal()
        generator = ToolGeneratorAgent(initial_source_override=VULNERABLE_NO_ISOLATION_SOURCE)
        rev1 = generator.generate(
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            source_commit=SAMPLE_SOURCE_COMMIT,
            revision_number=1,
        )
        rev2 = generator.generate(
            proposal=proposal,
            graph=SAMPLE_GRAPH,
            source_commit=SAMPLE_SOURCE_COMMIT,
            revision_number=2,
            previous_revision=rev1,
            remediation_brief="Add customer_id and product_id isolation checks.",
            blocking_finding_ids=("find_sec_001",),
        )
        self.assertEqual(rev2.artifact_id, rev1.artifact_id)
        self.assertEqual(rev2.revision_number, 2)
        self.assertNotEqual(rev2.package_digest, rev1.package_digest)
        self.assertEqual(rev2.addressed_finding_ids, ("find_sec_001",))
        self.assertIn("customer_id", rev2.source_files["tool_impl.py"])


if __name__ == "__main__":
    unittest.main()

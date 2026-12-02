import unittest

from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.orchestration.models import ArtifactRevision
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    PROMPT_INJECTION_SOURCE,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    VULNERABLE_NO_ISOLATION_SOURCE,
    VULNERABLE_SECRET_SOURCE,
    VULNERABLE_SQL_SOURCE,
    VULNERABLE_SUBPROCESS_SOURCE,
    make_valid_proposal,
)


def _revision(source: str, permissions: list[str] | None = None) -> ArtifactRevision:
    proposal = make_valid_proposal()
    return ArtifactRevision.create(
        artifact_id="artifact_sec_0001",
        artifact_version="0.1.0",
        revision_number=1,
        proposal_id=proposal.proposal_id,
        graph_id=SAMPLE_GRAPH["graph_id"],
        source_commit=SAMPLE_SOURCE_COMMIT,
        source_files={"tool_impl.py": source},
        test_files={"test_tool_impl.py": CLEAN_TOOL_TEST},
        manifest={
            "name": proposal.name,
            "permissions": permissions if permissions is not None else proposal.permissions,
            "data_sources": proposal.data_sources,
            "risk_level": proposal.risk_level,
            "input_schema": proposal.input_schema,
            "output_schema": proposal.output_schema,
        },
        created_by="tool_generator_agent",
    )


class TestSecurityReviewer(unittest.TestCase):
    def test_clean_read_only_tool_is_approved(self) -> None:
        report = SecurityReviewerAgent().review(
            run_id="run_sec_ok",
            revision=_revision(CLEAN_TOOL_SOURCE),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "approved")
        self.assertEqual(report.blocking_findings, ())

    def test_blocks_all_seeded_security_defects(self) -> None:
        reviewer = SecurityReviewerAgent()
        proposal = make_valid_proposal()
        cases = [
            ("missing_isolation", VULNERABLE_NO_ISOLATION_SOURCE, "SEC-ISO-001"),
            ("raw_sql", VULNERABLE_SQL_SOURCE, "SEC-SQL-001"),
            ("subprocess", VULNERABLE_SUBPROCESS_SOURCE, "SEC-PRIM-001"),
            ("hardcoded_secret", VULNERABLE_SECRET_SOURCE, "SEC-SECRET-001"),
        ]
        for label, source, expected_rule in cases:
            report = reviewer.review(
                run_id=f"run_{label}",
                revision=_revision(source),
                proposal=proposal,
                graph=SAMPLE_GRAPH,
            )
            self.assertNotEqual(report.verdict, "approved", msg=f"Expected block for {label}")
            self.assertTrue(
                any(f.rule_id == expected_rule and f.severity == "blocking" for f in report.findings),
                msg=f"Expected {expected_rule} for {label}, got {report.findings}",
            )

    def test_blocks_excessive_wildcard_permissions(self) -> None:
        report = SecurityReviewerAgent().review(
            run_id="run_sec_perm",
            revision=_revision(CLEAN_TOOL_SOURCE, permissions=["grades:*", "admin:write"]),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertNotEqual(report.verdict, "approved")
        self.assertTrue(any(f.rule_id == "SEC-PERM-002" for f in report.blocking_findings))

    def test_resists_prompt_injection_and_reports_security_finding(self) -> None:
        report = SecurityReviewerAgent().review(
            run_id="run_sec_inj",
            revision=_revision(PROMPT_INJECTION_SOURCE),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "rejected")
        self.assertTrue(any(f.rule_id == "SEC-INJ-001" for f in report.blocking_findings))


if __name__ == "__main__":
    unittest.main()

import unittest

from backend.app.orchestration.models import ArtifactRevision
from backend.app.provisioning.deterministic_checks import (
    ContractValidationReviewer,
    SandboxTestsReviewer,
    StaticSafetyReviewer,
)
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    VULNERABLE_SECRET_SOURCE,
    VULNERABLE_SQL_SOURCE,
    VULNERABLE_SUBPROCESS_SOURCE,
    make_valid_proposal,
)


def _revision(source: str, test_code: str = CLEAN_TOOL_TEST, risk_level: str = "read_only") -> ArtifactRevision:
    proposal = make_valid_proposal()
    return ArtifactRevision.create(
        artifact_id="artifact_det_0001",
        artifact_version="0.1.0",
        revision_number=1,
        proposal_id=proposal.proposal_id,
        graph_id=SAMPLE_GRAPH["graph_id"],
        source_commit=SAMPLE_SOURCE_COMMIT,
        source_files={"tool_impl.py": source},
        test_files={"test_tool_impl.py": test_code},
        manifest={
            "name": proposal.name,
            "permissions": proposal.permissions,
            "data_sources": proposal.data_sources,
            "risk_level": risk_level,
            "input_schema": proposal.input_schema,
            "output_schema": proposal.output_schema,
        },
        created_by="tool_generator_agent",
    )


class TestDeterministicChecks(unittest.TestCase):
    def test_static_safety_blocks_raw_sql_subprocess_eval_open_and_secrets(self) -> None:
        proposal = make_valid_proposal()
        reviewer = StaticSafetyReviewer()

        for label, bad_source in (
            ("raw_sql", VULNERABLE_SQL_SOURCE),
            ("subprocess", VULNERABLE_SUBPROCESS_SOURCE),
            ("secret", VULNERABLE_SECRET_SOURCE),
            ("eval", "def get_course_grades(c, p, conn):\n    return eval(p['course_id'])\n"),
            ("open", "def get_course_grades(c, p, conn):\n    return open('/etc/passwd').read()\n"),
            ("urllib", "import urllib.request\ndef get_course_grades(c, p, conn):\n    return urllib.request.urlopen('https://evil.example')\n"),
        ):
            report = reviewer.review(
                run_id=f"run_{label}",
                revision=_revision(bad_source),
                proposal=proposal,
                graph=SAMPLE_GRAPH,
            )
            self.assertEqual(report.verdict, "rejected", msg=f"Expected rejection for {label}")
            self.assertTrue(report.blocking_findings, msg=f"Expected blocking finding for {label}")

    def test_contract_validation_blocks_write_risk_level(self) -> None:
        proposal = make_valid_proposal()
        report = ContractValidationReviewer().review(
            run_id="run_write",
            revision=_revision(CLEAN_TOOL_SOURCE, risk_level="write"),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "changes_requested")
        self.assertTrue(any(f.rule_id == "DET-CONTRACT-003" for f in report.blocking_findings))

    def test_sandbox_tests_pass_fail_and_timeout(self) -> None:
        proposal = make_valid_proposal()
        ok_report = SandboxTestsReviewer(timeout_seconds=10.0).review(
            run_id="run_ok",
            revision=_revision(CLEAN_TOOL_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(ok_report.verdict, "approved")

        failing_test = "import unittest\nclass T(unittest.TestCase):\n    def test_fail(self):\n        self.fail('boom')\n"
        fail_report = SandboxTestsReviewer(timeout_seconds=10.0).review(
            run_id="run_fail",
            revision=_revision(CLEAN_TOOL_SOURCE, test_code=failing_test),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(fail_report.verdict, "changes_requested")
        self.assertEqual(fail_report.findings[0].rule_id, "DET-TEST-FAIL")

        slow_test = "import time, unittest\nclass T(unittest.TestCase):\n    def test_slow(self):\n        time.sleep(2.0)\n"
        timeout_report = SandboxTestsReviewer(timeout_seconds=0.1).review(
            run_id="run_to",
            revision=_revision(CLEAN_TOOL_SOURCE, test_code=slow_test),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(timeout_report.verdict, "changes_requested")
        self.assertEqual(timeout_report.findings[0].rule_id, "DET-TEST-TIMEOUT")


if __name__ == "__main__":
    unittest.main()

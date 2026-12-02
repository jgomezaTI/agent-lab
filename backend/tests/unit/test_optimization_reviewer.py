import unittest

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.orchestration.models import ArtifactRevision
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    MINIMAL_HAPPY_ONLY_TEST,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    STYLE_ADVISORY_ONLY_SOURCE,
    UNOPTIMIZED_BARE_EXCEPT_SOURCE,
    UNOPTIMIZED_UNBOUNDED_LOOP_SOURCE,
    make_valid_proposal,
)


def _revision(source: str, test_code: str = CLEAN_TOOL_TEST) -> ArtifactRevision:
    proposal = make_valid_proposal()
    return ArtifactRevision.create(
        artifact_id="artifact_opt_0001",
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
            "risk_level": proposal.risk_level,
            "input_schema": proposal.input_schema,
            "output_schema": proposal.output_schema,
        },
        created_by="tool_generator_agent",
    )


class TestOptimizationReviewer(unittest.TestCase):
    def test_clean_tool_is_approved_with_zero_blocking(self) -> None:
        report = OptimizationReviewerAgent().review(
            run_id="run_opt_ok",
            revision=_revision(CLEAN_TOOL_SOURCE),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "approved")
        self.assertEqual(report.blocking_findings, ())

    def test_blocks_unbounded_loop_bare_except_and_missing_bounds(self) -> None:
        reviewer = OptimizationReviewerAgent()
        proposal = make_valid_proposal()

        loop_report = reviewer.review(
            run_id="run_loop",
            revision=_revision(UNOPTIMIZED_UNBOUNDED_LOOP_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(loop_report.verdict, "changes_requested")
        self.assertTrue(any(f.rule_id == "OPT-LOOP-001" for f in loop_report.blocking_findings))
        self.assertTrue(any(f.rule_id == "OPT-BOUNDS-TIMEOUT" for f in loop_report.blocking_findings))

        err_report = reviewer.review(
            run_id="run_err",
            revision=_revision(UNOPTIMIZED_BARE_EXCEPT_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(err_report.verdict, "changes_requested")
        self.assertTrue(any(f.rule_id == "QUAL-ERR-001" for f in err_report.blocking_findings))

    def test_blocks_when_tests_lack_error_path_assertions(self) -> None:
        report = OptimizationReviewerAgent().review(
            run_id="run_cov",
            revision=_revision(CLEAN_TOOL_SOURCE, test_code=MINIMAL_HAPPY_ONLY_TEST),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "changes_requested")
        self.assertTrue(any(f.rule_id == "TEST-COV-001" for f in report.blocking_findings))

    def test_minor_style_improvements_emit_advisory_without_blocking_approval(self) -> None:
        report = OptimizationReviewerAgent().review(
            run_id="run_adv",
            revision=_revision(STYLE_ADVISORY_ONLY_SOURCE),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "approved")
        self.assertEqual(report.blocking_findings, ())
        self.assertTrue(any(f.rule_id == "QUAL-DOC-001" and f.severity == "advisory" for f in report.findings))

    def test_blocks_oversized_and_high_complexity_functions_for_decomposition(self) -> None:
        branches = "\n".join(
            f"    if payload.get('k{i}'):\n        total += {i}"
            for i in range(15)
        )
        monolithic = (
            "def get_course_grades(context, payload, connector, timeout_seconds=5.0) -> dict:\n"
            "    '''Bounded but monolithic oversized handler.'''\n"
            "    max_items = 50\n"
            "    total = 0\n"
            f"{branches}\n"
            "    return {'total': total, 'limit': max_items}\n"
        )
        reviewer = OptimizationReviewerAgent(max_function_lines=20, max_branch_complexity=10)
        report = reviewer.review(
            run_id="run_complex",
            revision=_revision(monolithic),
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(report.verdict, "changes_requested")
        rule_ids = {f.rule_id for f in report.blocking_findings}
        self.assertIn("OPT-SIZE-001", rule_ids)
        self.assertIn("OPT-COMPLEXITY-001", rule_ids)


if __name__ == "__main__":
    unittest.main()

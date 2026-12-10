from __future__ import annotations

import unittest

from backend.app.code_change import (
    CodeChangeBudget,
    DeterministicOptimizationDiffReviewer,
    DeterministicSecurityDiffReviewer,
    DiffScopeGuard,
)
from backend.app.repo_registry.path_policy import PathPolicyEvaluator


def _make_diff(path: str, added_line: str, *, deleted: bool = False) -> str:
    if deleted:
        return (
            f"diff --git a/{path} b/{path}\n"
            f"deleted file mode 100644\n"
            f"--- a/{path}\n"
            f"+++ /dev/null\n"
            f"@@ -1,1 +0,0 @@\n"
            f"-old test line\n"
        )
    return (
        f"diff --git a/{path} b/{path}\n"
        f"--- a/{path}\n"
        f"+++ b/{path}\n"
        f"@@ -1,1 +1,2 @@\n"
        f" existing\n"
        f"+{added_line}\n"
    )


class TestDiffScopeGuardAndReviewers(unittest.TestCase):
    def setUp(self) -> None:
        self.policy = PathPolicyEvaluator(
            allowed_paths=["classes/**", "src/**", "tests/**"],
            forbidden_paths=["db/install.xml", "config.php"],
        )
        self.budget = CodeChangeBudget(max_changed_files=5, max_changed_lines=50, allow_test_deletion=False)
        self.guard = DiffScopeGuard(path_policy=self.policy, budget=self.budget)

    def test_approves_clean_parameterized_diff(self) -> None:
        diff = _make_diff("classes/report/progress.php", "$rows = $DB->get_records_sql('SELECT id, costcenter FROM {user} WHERE id = ?', [$uid]);")
        res = self.guard.evaluate(diff)
        self.assertTrue(res.passed, msg=res.findings)
        self.assertFalse(res.high_risk_migration)
        self.assertEqual(res.changed_files, ("classes/report/progress.php",))

    def test_blocks_out_of_scope_and_forbidden_paths(self) -> None:
        r_out = self.guard.evaluate(_make_diff("vendor/lib.php", "$x = 1;"))
        self.assertFalse(r_out.passed)
        self.assertIn("out_of_scope_path", {f.rule_id for f in r_out.findings})

        r_forb = self.guard.evaluate(_make_diff(".github/workflows/deploy.yml", "run: echo hi"))
        self.assertFalse(r_forb.passed)
        self.assertIn("forbidden_path", {f.rule_id for f in r_forb.findings})

    def test_blocks_hardcoded_secrets_unsafe_sinks_ddl_and_test_deletion(self) -> None:
        secret_diff = _make_diff("classes/client.php", "$key = 'sk-LIVEKEY1234567890123456';")
        r_sec = self.guard.evaluate(secret_diff)
        self.assertFalse(r_sec.passed)
        self.assertIn("hardcoded_secret", {f.rule_id for f in r_sec.findings})

        shell_diff = _make_diff("classes/client.php", "$out = shell_exec($cmd);")
        r_sh = self.guard.evaluate(shell_diff)
        self.assertFalse(r_sh.passed)
        self.assertIn("unsafe_sink", {f.rule_id for f in r_sh.findings})

        sql_diff = _make_diff("classes/report.php", '$sql = "SELECT * FROM mdl_user WHERE id = " . $userid;')
        r_sql = self.guard.evaluate(sql_diff)
        self.assertFalse(r_sql.passed)
        self.assertIn("unsafe_sink", {f.rule_id for f in r_sql.findings})

        py_sql_diff = _make_diff("src/repo.py", 'q = f"SELECT id FROM users WHERE email = {user_email}"')
        r_py = self.guard.evaluate(py_sql_diff)
        self.assertFalse(r_py.passed)
        self.assertIn("unsafe_sink", {f.rule_id for f in r_py.findings})

        ddl_diff = _make_diff("classes/migrate.php", "$DB->execute('DROP TABLE mdl_enrolments');")
        r_ddl = self.guard.evaluate(ddl_diff)
        self.assertFalse(r_ddl.passed)
        self.assertTrue(r_ddl.high_risk_migration)
        self.assertIn("high_risk_migration", {f.rule_id for f in r_ddl.findings})

        del_test_diff = _make_diff("tests/test_report.py", "", deleted=True)
        r_del = self.guard.evaluate(del_test_diff)
        self.assertFalse(r_del.passed)
        self.assertIn("unauthorized_test_deletion", {f.rule_id for f in r_del.findings})

    def test_blocks_budget_overflow_and_reviewers_evaluate_residual_issues(self) -> None:
        tiny_budget = CodeChangeBudget(max_changed_files=1, max_changed_lines=10)
        guard = DiffScopeGuard(path_policy=self.policy, budget=tiny_budget)
        big_diff = _make_diff("src/a.py", "x = 1") + _make_diff("src/b.py", "y = 2")
        res = guard.evaluate(big_diff)
        self.assertFalse(res.passed)
        self.assertIn("budget_exceeded", {f.rule_id for f in res.findings})

        sec_rev = DeterministicSecurityDiffReviewer()
        v_bad, _ = sec_rev.review(
            summary="test",
            unified_diff=_make_diff("src/http.py", "requests.get(url, verify=False)"),
            tier1_report=None,
            tier2_report=None,
            iteration=1,
        )
        self.assertEqual(v_bad.verdict, "rejected")

        opt_rev = DeterministicOptimizationDiffReviewer()
        v_opt, _ = opt_rev.review(
            summary="test",
            unified_diff=_make_diff("src/query.py", 'sql = "SELECT * FROM enrollments;"'),
            tier1_report=None,
            tier2_report=None,
            iteration=1,
        )
        self.assertEqual(v_opt.verdict, "changes_requested")


if __name__ == "__main__":
    unittest.main()

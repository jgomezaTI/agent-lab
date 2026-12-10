from __future__ import annotations

import os
from pathlib import Path
import sys
import tempfile
import unittest

from backend.app.code_change import (
    GitHubActionsTier2Runner,
    LocalDockerComposeTier2Runner,
    VerificationOrchestrator,
    VerificationProfile,
)


class TestVerificationOrchestrator(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.ws = Path(self._tmp.name)
        (self.ws / "src").mkdir()
        (self.ws / "tests").mkdir()
        (self.ws / "src" / "report.py").write_text(
            "def get_columns():\n    return ['fullname', 'cost_center']\n",
            encoding="utf-8",
        )
        (self.ws / "tests" / "test_report.py").write_text(
            "import os, unittest\n"
            "from src.report import get_columns\n"
            "class T(unittest.TestCase):\n"
            "    def test_cols(self):\n"
            "        self.assertIn('cost_center', get_columns())\n"
            "        self.assertNotIn('AGENTLAB_TEST_SECRET', os.environ)\n"
            "        self.assertNotIn('OPENAI_API_KEY', os.environ)\n",
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_tier1_sanitized_env_and_tier2_none_pass(self) -> None:
        os.environ["AGENTLAB_TEST_SECRET"] = "super_secret_should_not_leak"
        os.environ["OPENAI_API_KEY"] = "sk-should-not-leak-1234567890"
        try:
            profile = VerificationProfile(
                profile_id="py_fast",
                product_id="masclientadmin",
                tier1_commands=(
                    (sys.executable, "-m", "py_compile", "src/report.py"),
                    (sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
                ),
                tier1_timeout_seconds=30,
                tier2_runner="none",
            )
            orch = VerificationOrchestrator()
            t1, t2 = orch.verify(
                workspace_path=self.ws,
                profile=profile,
                feature_branch="feat-cost-center",
                head_sha="a" * 40,
            )
            self.assertEqual(t1.status, "passed", msg=t1.redacted_log_excerpt)
            self.assertEqual(t1.exit_code, 0)
            self.assertEqual(t2.status, "skipped")
            self.assertEqual(t2.runner_kind, "none")
        finally:
            os.environ.pop("AGENTLAB_TEST_SECRET", None)
            os.environ.pop("OPENAI_API_KEY", None)

    def test_tier1_kills_hung_infinite_loop_as_timed_out(self) -> None:
        (self.ws / "tests" / "test_hang.py").write_text(
            "import time, unittest\n"
            "class Hang(unittest.TestCase):\n"
            "    def test_hang(self):\n"
            "        while True:\n"
            "            time.sleep(0.2)\n",
            encoding="utf-8",
        )
        profile = VerificationProfile(
            profile_id="py_timeout",
            product_id="masclientadmin",
            tier1_commands=((sys.executable, "-m", "unittest", "tests/test_hang.py"),),
            tier1_timeout_seconds=5,
            tier2_runner="none",
        )
        orch = VerificationOrchestrator()
        t1, t2 = orch.verify(
            workspace_path=self.ws,
            profile=profile,
            feature_branch="feat-hang",
            head_sha="b" * 40,
        )
        self.assertEqual(t1.status, "timed_out")
        self.assertEqual(t1.exit_code, 124)
        self.assertEqual(t2.status, "skipped")

    def test_tier2_docker_compose_and_github_actions_gating(self) -> None:
        compose_profile = VerificationProfile(
            profile_id="ticketera_compose",
            product_id="mas_ticketera",
            tier1_commands=((sys.executable, "-m", "py_compile", "src/report.py"),),
            tier2_runner="local_docker_compose",
            tier2_compose_files=("compose.portable.yml", "compose.qa.yml"),
            tier2_command=("run", "--rm", "app", "php", "artisan", "test"),
        )
        # Failing compose blocks
        orch_fail = VerificationOrchestrator(
            compose_runner=LocalDockerComposeTier2Runner(
                executor=lambda cmd, cwd, timeout: (1, "2 passed, 1 failed in compose QA")
            )
        )
        t1, t2 = orch_fail.verify(
            workspace_path=self.ws,
            profile=compose_profile,
            feature_branch="feat-filter",
            head_sha="c" * 40,
        )
        self.assertEqual(t1.status, "passed")
        self.assertEqual(t2.status, "failed")
        self.assertEqual(t2.runner_kind, "local_docker_compose")

        # GitHub Actions CI pass & timeout
        gh_profile = VerificationProfile(
            profile_id="ticketera_gha",
            product_id="mas_ticketera",
            tier1_commands=((sys.executable, "-m", "py_compile", "src/report.py"),),
            tier2_runner="github_actions_ci",
            tier2_workflow_name="qa-ci.yml",
        )
        orch_gh_ok = VerificationOrchestrator(
            github_actions_runner=GitHubActionsTier2Runner(
                check_fetcher=lambda wf, br, sha, to: ("passed", f"{wf} green on {br}")
            )
        )
        _, t2_ok = orch_gh_ok.verify(
            workspace_path=self.ws,
            profile=gh_profile,
            feature_branch="feat-filter",
            head_sha="c" * 40,
        )
        self.assertEqual(t2_ok.status, "passed")

        orch_gh_to = VerificationOrchestrator(
            github_actions_runner=GitHubActionsTier2Runner(
                check_fetcher=lambda wf, br, sha, to: ("timed_out", "CI workflow exceeded timeout")
            )
        )
        _, t2_to = orch_gh_to.verify(
            workspace_path=self.ws,
            profile=gh_profile,
            feature_branch="feat-filter",
            head_sha="c" * 40,
        )
        self.assertEqual(t2_to.status, "timed_out")


if __name__ == "__main__":
    unittest.main()

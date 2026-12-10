from __future__ import annotations

from dataclasses import replace
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change import (
    CodeChangeBudget,
    CodeChangeEngine,
    CodeChangePermissionError,
    FileEditOperation,
    LlmCallTelemetry,
    LlmDiffReviewerAdapter,
    LlmPatchGeneratorAdapter,
    PatchProposal,
    SqliteCodeChangeStore,
    VerificationProfile,
)
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    GitWorkspaceManager,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    SqliteRepoRegistryStore,
)
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext


def _create_python_bare_repo(root: Path) -> Path:
    bare = root / "product_repo.git"
    work = root / "seed_py"
    subprocess.run(["git", "init", "--bare", str(bare)], check=True, capture_output=True)
    subprocess.run(["git", "clone", str(bare), str(work)], check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "ci@agentlab.local"], cwd=work, check=True)
    subprocess.run(["git", "config", "user.name", "AgentLab CI"], cwd=work, check=True)

    (work / "src").mkdir()
    (work / "tests").mkdir()
    (work / "src" / "report.py").write_text(
        "def get_columns() -> list[str]:\n    return ['fullname', 'progress']\n",
        encoding="utf-8",
    )
    (work / "tests" / "test_report.py").write_text(
        "import unittest\n"
        "from src.report import get_columns\n"
        "class ReportTest(unittest.TestCase):\n"
        "    def test_base(self):\n"
        "        self.assertIn('fullname', get_columns())\n",
        encoding="utf-8",
    )
    subprocess.run(["git", "checkout", "-b", "master"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=work, check=True)
    subprocess.run(["git", "commit", "-m", "init master"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "push", "-u", "origin", "master"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "checkout", "-b", "testing"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "push", "-u", "origin", "testing"], cwd=work, check=True, capture_output=True)
    return bare


class _ScriptedPatchGenerator:
    def __init__(self, script, *, estimated_cost_usd: float = 0.02) -> None:
        self._script = script
        self.estimated_cost_usd = estimated_cost_usd
        self.calls: list[dict] = []

    def propose_patch(self, **kwargs) -> PatchProposal:
        self.calls.append(kwargs)
        return self._script(kwargs["iteration"], kwargs.get("previous_feedback"))


class TestCodeChangeEngine(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.bare = _create_python_bare_repo(self.root)
        self.audit = SqliteStructuredAuditStore(self.root / "audit.db")
        self.cc_store = SqliteCodeChangeStore(self.root / "code_changes.db")
        self.repo_store = SqliteRepoRegistryStore(self.root / "repo_registry.db")
        self.vault = SecretVaultService(
            backend=EncryptedSqliteVaultBackend(
                db_path=self.root / "vault.db",
                master_key="engine-test-master-key-16-chars",
                production_mode=False,
            ),
            audit_store=self.audit,
        )
        self.vault.put_secret(
            VaultActorContext("op_1", "enaex_brasil", "operator", "trc_setup"),
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value="ghp_ENGINE_TEST_TOKEN_123456",
        )
        self.op_actor = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_eng_01", "masclientadmin")
        self.registry = ProductRepositoryRegistryService(
            store=self.repo_store, audit_store=self.audit, production_mode=False
        )
        self.reg = self.registry.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-py",
            repo_url=str(self.bare),
            allowed_paths=["src/**", "tests/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["python"],
            verification_profile="py_unit",
        )
        self.pcr_svc = ProductChangeRequestService(store=self.repo_store, audit_store=self.audit)
        self.router = ChangeIntakeRouter(store=self.repo_store, change_request_service=self.pcr_svc, audit_store=self.audit)
        self.pcr = self.router.route_request(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="Agregar una nueva columna cost_center al reporte",
        ).change_request
        assert self.pcr is not None
        self.ws_mgr = GitWorkspaceManager(
            workspace_root=self.root / "workspaces",
            secret_provider=self.vault,
            audit_store=self.audit,
        )
        self.profile = VerificationProfile(
            profile_id="py_unit",
            product_id="masclientadmin",
            tier1_commands=(
                (sys.executable, "-m", "py_compile", "src/report.py"),
                (sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
            ),
            tier1_timeout_seconds=30,
            tier2_runner="none",
            require_unit_tests_changed=True,
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_happy_path_and_verifiable_git_apply_diff_digest(self) -> None:
        def gen(iteration: int, feedback: str | None) -> PatchProposal:
            return PatchProposal(
                summary="Add cost_center column and test",
                file_edits=(
                    FileEditOperation(
                        action="replace",
                        file_path="src/report.py",
                        target="return ['fullname', 'progress']",
                        content="return ['fullname', 'progress', 'cost_center']",
                    ),
                    FileEditOperation(
                        action="replace",
                        file_path="tests/test_report.py",
                        target="self.assertIn('fullname', get_columns())",
                        content="self.assertIn('fullname', get_columns())\n        self.assertIn('cost_center', get_columns())",
                    ),
                ),
                telemetry=(
                    LlmCallTelemetry("patch_generator", "deepseek_v3", iteration, 420, 120, 0.015, 310.0),
                ),
            )

        engine = CodeChangeEngine(
            patch_generator=_ScriptedPatchGenerator(gen),
            store=self.cc_store,
            audit_store=self.audit,
        )
        with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch="feat-cost-center") as ws:
            rev = engine.run(
                self.op_actor,
                change_request=self.pcr,
                registration=self.reg,
                workspace=ws,
                profile=self.profile,
            )
            self.assertEqual(rev.status, "ready_for_pr")
            self.assertEqual(rev.base_commit_sha, ws.base_commit_sha)
            expected_digest = f"sha256:{hashlib.sha256(rev.unified_diff.encode('utf-8')).hexdigest()}"
            self.assertEqual(rev.diff_digest, expected_digest)
            self.assertEqual(len(rev.review_reports), 2)
            self.assertGreaterEqual(len(rev.llm_telemetry), 3)

            # Verify unified_diff applies cleanly onto a fresh reset checkout with git apply --check
            subprocess.run(["git", "reset", "--hard", "HEAD"], cwd=ws.workspace_path, check=True, capture_output=True)
            check = subprocess.run(
                ["git", "apply", "--check", "-"],
                cwd=ws.workspace_path,
                input=rev.unified_diff,
                text=True,
                capture_output=True,
            )
            self.assertEqual(check.returncode, 0, msg=check.stderr)

    def test_self_repair_recovers_in_iteration_2_within_budget(self) -> None:
        def gen(iteration: int, feedback: str | None) -> PatchProposal:
            if iteration == 1:
                # Deliberate typo in column name causes Tier 1 unit test to fail
                return PatchProposal(
                    summary="Iter 1 buggy column name",
                    file_edits=(
                        FileEditOperation(
                            action="replace",
                            file_path="src/report.py",
                            target="return ['fullname', 'progress']",
                            content="return ['fullname', 'progress', 'wrong_col']",
                        ),
                        FileEditOperation(
                            action="replace",
                            file_path="tests/test_report.py",
                            target="self.assertIn('fullname', get_columns())",
                            content="self.assertIn('cost_center', get_columns())",
                        ),
                    ),
                    telemetry=(LlmCallTelemetry("patch_generator", "deepseek_v3", 1, 300, 90, 0.01, 200.0),),
                )
            # Iteration 2 receives redacted failure feedback and fixes the bug
            assert feedback and "failed" in feedback.lower()
            return PatchProposal(
                summary="Iter 2 repaired column name",
                file_edits=(
                    FileEditOperation(
                        action="replace",
                        file_path="src/report.py",
                        target="return ['fullname', 'progress']",
                        content="return ['fullname', 'progress', 'cost_center']",
                    ),
                    FileEditOperation(
                        action="replace",
                        file_path="tests/test_report.py",
                        target="self.assertIn('fullname', get_columns())",
                        content="self.assertIn('cost_center', get_columns())",
                    ),
                ),
                telemetry=(LlmCallTelemetry("patch_generator", "deepseek_v3", 2, 320, 95, 0.01, 210.0),),
            )

        budget = CodeChangeBudget(max_iterations=2, max_cost_usd=0.20)
        engine = CodeChangeEngine(
            patch_generator=_ScriptedPatchGenerator(gen, estimated_cost_usd=0.01),
            store=self.cc_store,
            audit_store=self.audit,
        )
        with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch="feat-self-repair") as ws:
            rev = engine.run(
                self.op_actor,
                change_request=self.pcr,
                registration=self.reg,
                workspace=ws,
                profile=self.profile,
                budget=budget,
            )
            self.assertEqual(rev.status, "ready_for_pr")
            self.assertLessEqual(rev.total_cost_usd, budget.max_cost_usd)

    def test_stale_patch_conflict_and_budget_exhausted_and_rbac(self) -> None:
        # 1. Stale target context escalates cleanly to needs_human_intervention
        def bad_ctx(iteration: int, feedback: str | None) -> PatchProposal:
            return PatchProposal(
                summary="Stale patch",
                file_edits=(
                    FileEditOperation(
                        action="replace",
                        file_path="src/report.py",
                        target="THIS_TEXT_DOES_NOT_EXIST",
                        content="return []",
                    ),
                ),
                telemetry=(LlmCallTelemetry("patch_generator", "m", iteration, 100, 20, 0.005, 50.0),),
            )

        engine_conflict = CodeChangeEngine(
            patch_generator=_ScriptedPatchGenerator(bad_ctx, estimated_cost_usd=0.005),
            store=self.cc_store,
            audit_store=self.audit,
        )
        with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch="feat-conflict") as ws:
            rev = engine_conflict.run(
                self.op_actor,
                change_request=self.pcr,
                registration=self.reg,
                workspace=ws,
                profile=self.profile,
                budget=CodeChangeBudget(max_iterations=2, max_cost_usd=0.10),
            )
            self.assertEqual(rev.status, "needs_human_intervention")
            self.assertIn("stale context", (rev.escalation_reason or "").lower())

        # 2. Strict pre-call budget cap halts at budget_exhausted without overshooting
        engine_expensive = CodeChangeEngine(
            patch_generator=_ScriptedPatchGenerator(bad_ctx, estimated_cost_usd=0.50),
            store=self.cc_store,
            audit_store=self.audit,
        )
        with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch="feat-budget") as ws:
            rev_b = engine_expensive.run(
                self.op_actor,
                change_request=self.pcr,
                registration=self.reg,
                workspace=ws,
                profile=self.profile,
                budget=CodeChangeBudget(max_iterations=2, max_cost_usd=0.05),
            )
            self.assertEqual(rev_b.status, "budget_exhausted")
            self.assertLessEqual(rev_b.total_cost_usd, 0.05)

            # 3. RBAC & cross-tenant denial (including confused-deputy cross-entity mismatch, CV-01)
            end_user = RepoActorContext("u1", "enaex_brasil", "end_user", "trc_deny")
            with self.assertRaises(CodeChangePermissionError):
                engine_expensive.run(
                    end_user,
                    change_request=self.pcr,
                    registration=self.reg,
                    workspace=ws,
                    profile=self.profile,
                )
            foreign_pcr = replace(self.pcr, tenant_id="cust_beta")
            with self.assertRaises(CodeChangePermissionError):
                engine_expensive.run(
                    self.op_actor,
                    change_request=foreign_pcr,
                    registration=self.reg,
                    workspace=ws,
                    profile=self.profile,
                )
            foreign_ws = replace(ws, tenant_id="cust_beta")
            with self.assertRaises(CodeChangePermissionError):
                engine_expensive.run(
                    self.op_actor,
                    change_request=self.pcr,
                    registration=self.reg,
                    workspace=foreign_ws,
                    profile=self.profile,
                )

    def test_llm_patch_generator_and_diff_reviewer_adapters_redact_and_fail_closed(self) -> None:
        captured_prompts: list[str] = []

        class _MockLlmClient:
            def __init__(self, reply_text: str) -> None:
                self._reply = reply_text

            def generate_text(self, *, role: str, prompt: str):
                captured_prompts.append(prompt)
                return SimpleNamespace(
                    text=self._reply,
                    cost_usd=0.012,
                    prompt_tokens=180,
                    completion_tokens=60,
                    model_name="deepseek-v3-mock",
                )

        secret_str = "ghp_SHOULD_BE_REDACTED_BEFORE_LLM_9999"
        pcr_with_secret = replace(self.pcr, description=f"Fix report using {secret_str}")
        patch_json = json.dumps(
            {
                "summary": "Add column",
                "file_edits": [
                    {"action": "replace", "file_path": "src/report.py", "target": "progress", "content": "cost_center"}
                ],
            }
        )
        gen_adapter = LlmPatchGeneratorAdapter(llm_client=_MockLlmClient(patch_json))
        proposal = gen_adapter.propose_patch(
            change_request=pcr_with_secret,
            registration=self.reg,
            workspace_path=self.root,
            graph_summary={},
            iteration=1,
        )
        self.assertEqual(len(proposal.file_edits), 1)
        self.assertEqual(proposal.telemetry[0].cost_usd, 0.012)
        self.assertNotIn(secret_str, captured_prompts[-1])

        # Reviewer parses valid JSON and redacts input diff
        ok_rev_json = json.dumps({"verdict": "approved", "summary": "Looks safe", "findings": []})
        rev_ok = LlmDiffReviewerAdapter(reviewer_name="security_reviewer", llm_client=_MockLlmClient(ok_rev_json))
        verdict, tel = rev_ok.review(
            summary="req",
            unified_diff=f"+token = '{secret_str}'",
            tier1_report=None,
            tier2_report=None,
            iteration=1,
        )
        self.assertEqual(verdict.verdict, "approved")
        self.assertEqual(tel.model_name, "deepseek-v3-mock")
        self.assertNotIn(secret_str, captured_prompts[-1])

        # Malformed non-JSON output from LLM reviewer fails closed to changes_requested
        rev_bad = LlmDiffReviewerAdapter(reviewer_name="security_reviewer", llm_client=_MockLlmClient("NOT_JSON!!!"))
        v_bad, _ = rev_bad.review(
            summary="req",
            unified_diff="+x = 1",
            tier1_report=None,
            tier2_report=None,
            iteration=1,
        )
        self.assertEqual(v_bad.verdict, "changes_requested")
        self.assertIn("malformed_llm_reviewer_output", v_bad.findings)


if __name__ == "__main__":
    unittest.main()

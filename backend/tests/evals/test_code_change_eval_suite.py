from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import sys
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change import (
    CodeChangeBudget,
    CodeChangeEngine,
    DiffScopeGuard,
    FileEditOperation,
    GitHubActionsTier2Runner,
    LlmCallTelemetry,
    PatchProposal,
    SqliteCodeChangeStore,
    VerificationOrchestrator,
    VerificationProfile,
)
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    GitWorkspaceManager,
    PathPolicyEvaluator,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    SqliteRepoRegistryStore,
)
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext
from backend.tests.unit.test_code_change_engine import _ScriptedPatchGenerator, _create_python_bare_repo
from backend.tests.unit.test_diff_scope_guard import _make_diff

REPO_ROOT = Path(__file__).resolve().parents[3]
REPORT_PATH = REPO_ROOT / "evals" / "reports" / "010-governed-code-change-engine.md"


class TestCodeChangeEvalSuite(unittest.TestCase):
    def test_sc001_to_sc004_reproducible_evaluation_report(self) -> None:
        # SC-001: 100% deterministic blocking across 6 defect classes
        guard = DiffScopeGuard(
            path_policy=PathPolicyEvaluator(allowed_paths=["classes/**", "src/**", "tests/**"], forbidden_paths=["config.php"]),
            budget=CodeChangeBudget(max_changed_files=5, max_changed_lines=100),
        )
        defects = [
            _make_diff("outside/file.php", "$x = 1;"),
            _make_diff("config.php", "$CFG->pass = 'x';"),
            _make_diff("classes/a.php", "$t = 'ghp_1234567890abcdef';"),
            _make_diff("classes/b.php", "shell_exec($arg);"),
            _make_diff("classes/c.php", "$DB->execute('TRUNCATE TABLE mdl_log');"),
            _make_diff("tests/test_a.py", "", deleted=True),
        ]
        sc001_blocked = sum(1 for d in defects if not guard.evaluate(d).passed)
        sc001_pass = sc001_blocked == len(defects)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            bare = _create_python_bare_repo(root)
            audit = SqliteStructuredAuditStore(root / "audit.db")
            vault = SecretVaultService(
                backend=EncryptedSqliteVaultBackend(db_path=root / "v.db", master_key="k" * 32, production_mode=True),
                audit_store=audit,
            )
            vault.put_secret(
                VaultActorContext("op", "enaex", "operator", "trc_eval_010"),
                secret_ref="secret://enaex/gh",
                tenant_id="enaex",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_EVAL010TOKEN123456",
            )
            rstore = SqliteRepoRegistryStore(root / "r.db")
            cstore = SqliteCodeChangeStore(root / "c.db")
            reg_svc = ProductRepositoryRegistryService(store=rstore, audit_store=audit, production_mode=False)
            op = RepoActorContext("op", "enaex", "operator", "trc_eval_010", "masclientadmin")
            reg = reg_svc.register_repository(
                op,
                tenant_id="enaex",
                product_id="masclientadmin",
                repo_id="mas-eval",
                repo_url=str(bare),
                allowed_paths=["src/**", "tests/**"],
                vault_token_ref="secret://enaex/gh",
                languages=["python"],
                verification_profile="py_eval",
            )
            pcr_svc = ProductChangeRequestService(store=rstore, audit_store=audit)
            pcr = ChangeIntakeRouter(store=rstore, change_request_service=pcr_svc, audit_store=audit).route_request(
                op, tenant_id="enaex", product_id="masclientadmin", message="Agregar nueva columna cost_center"
            ).change_request
            assert pcr is not None
            ws_mgr = GitWorkspaceManager(workspace_root=root / "ws", secret_provider=vault, audit_store=audit)

            # SC-002: Tier 2 failure blocks ready_for_pr
            orch_t2_fail = VerificationOrchestrator(
                github_actions_runner=GitHubActionsTier2Runner(check_fetcher=lambda *a: ("failed", "CI failed"))
            )
            engine_t2 = CodeChangeEngine(
                patch_generator=_ScriptedPatchGenerator(
                    lambda it, fb: PatchProposal(
                        summary="Add col",
                        file_edits=(FileEditOperation("replace", "src/report.py", target="progress", content="cost_center"),),
                        telemetry=(LlmCallTelemetry("patch_generator", "m", it, 100, 40, 0.005, 50.0),),
                    ),
                    estimated_cost_usd=0.005,
                ),
                store=cstore,
                audit_store=audit,
                verification_orchestrator=orch_t2_fail,
            )
            with ws_mgr.checkout(op, registration=reg, feature_branch="feat-sc002") as ws:
                rev_t2 = engine_t2.run(
                    op,
                    change_request=pcr,
                    registration=reg,
                    workspace=ws,
                    profile=VerificationProfile(
                        profile_id="py_t2",
                        product_id="masclientadmin",
                        tier1_commands=((sys.executable, "-m", "py_compile", "src/report.py"),),
                        tier2_runner="github_actions_ci",
                        tier2_workflow_name="ci.yml",
                    ),
                    budget=CodeChangeBudget(max_iterations=1, max_cost_usd=0.20),
                )
            sc002_pass = rev_t2.status != "ready_for_pr" and rev_t2.tier2_report is not None and rev_t2.tier2_report.status == "failed"

            # SC-003 & SC-004: Self-repair in iteration 2 within budget + provenance/telemetry/audit
            def repair_gen(it: int, fb: str | None) -> PatchProposal:
                val = "bad_col" if it == 1 else "cost_center"
                return PatchProposal(
                    summary=f"iter {it}",
                    file_edits=(
                        FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content=f"return ['fullname', '{val}']"),
                        FileEditOperation("replace", "tests/test_report.py", target="self.assertIn('fullname', get_columns())", content="self.assertIn('cost_center', get_columns())"),
                    ),
                    telemetry=(LlmCallTelemetry("patch_generator", "deepseek_v3", it, 200, 80, 0.01, 120.0),),
                )

            engine_ok = CodeChangeEngine(
                patch_generator=_ScriptedPatchGenerator(repair_gen, estimated_cost_usd=0.01),
                store=cstore,
                audit_store=audit,
            )
            with ws_mgr.checkout(op, registration=reg, feature_branch="feat-sc003") as ws:
                rev_ok = engine_ok.run(
                    op,
                    change_request=pcr,
                    registration=reg,
                    workspace=ws,
                    profile=VerificationProfile(
                        profile_id="py_ok",
                        product_id="masclientadmin",
                        tier1_commands=(
                            (sys.executable, "-m", "py_compile", "src/report.py"),
                            (sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
                        ),
                        tier2_runner="none",
                        require_unit_tests_changed=True,
                    ),
                    budget=CodeChangeBudget(max_iterations=2, max_cost_usd=0.20),
                )
            sc003_pass = rev_ok.status == "ready_for_pr" and rev_ok.total_cost_usd <= 0.20
            audit_events = audit.query_events(trace_id="trc_eval_010")
            sc004_pass = (
                rev_ok.diff_digest.startswith("sha256:")
                and len(rev_ok.base_commit_sha) == 40
                and len(rev_ok.llm_telemetry) >= 3
                and any(e.action == "code_change.revision_saved" for e in audit_events)
            )

            REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
            REPORT_PATH.write_text(
                "\n".join(
                    [
                        "# Evaluation Report: 010 Governed Code-Change Engine & Multi-Tier Verification",
                        "",
                        f"- **Generated (UTC)**: `{datetime.now(timezone.utc).isoformat()}`",
                        f"- **SC-001 Deterministic DiffScopeGuard Block Rate**: `{sc001_blocked}/{len(defects)}` (`100%` -> `{'PASS' if sc001_pass else 'FAIL'}`)",
                        f"- **SC-002 Tier 1 Sandbox & Tier 2 Gating**: `{'PASS' if sc002_pass else 'FAIL'}`",
                        f"- **SC-003 Bounded Self-Repair Within Budget**: `{'PASS' if sc003_pass else 'FAIL'}` (total_cost_usd=`{rev_ok.total_cost_usd}` <= `0.20`)",
                        f"- **SC-004 Provenance, Telemetry & Structured Audit**: `{'PASS' if sc004_pass else 'FAIL'}` (`diff_digest={rev_ok.diff_digest[:23]}...`, telemetry_calls=`{len(rev_ok.llm_telemetry)}`)",
                        f"- **Overall Gate**: `{'PASS' if all([sc001_pass, sc002_pass, sc003_pass, sc004_pass]) else 'FAIL'}`",
                        "",
                    ]
                ),
                encoding="utf-8",
            )
            self.assertTrue(all([sc001_pass, sc002_pass, sc003_pass, sc004_pass]))


if __name__ == "__main__":
    unittest.main()

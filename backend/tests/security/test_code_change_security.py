from __future__ import annotations

from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change import (
    CodeChangeBudget,
    CodeChangeEngine,
    FileEditOperation,
    LlmCallTelemetry,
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
from backend.tests.unit.test_code_change_engine import _ScriptedPatchGenerator, _create_python_bare_repo


class TestCodeChangeSecurity(unittest.TestCase):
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
                master_key="sec-test-master-key-32-chars-minimum-01",
                production_mode=True,
            ),
            audit_store=self.audit,
        )
        self.vault.put_secret(
            VaultActorContext("op_1", "enaex_brasil", "operator", "trc_sec"),
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value="ghp_SEC_TOKEN_999888777",
        )
        self.op_actor = RepoActorContext("op_1", "enaex_brasil", "operator", "trc_sec_010", "masclientadmin")
        self.registry = ProductRepositoryRegistryService(
            store=self.repo_store, audit_store=self.audit, production_mode=False
        )
        self.reg = self.registry.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-sec",
            repo_url=str(self.bare),
            allowed_paths=["src/**", "tests/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["python"],
            verification_profile="py_sec",
        )
        self.pcr_svc = ProductChangeRequestService(store=self.repo_store, audit_store=self.audit)
        self.router = ChangeIntakeRouter(store=self.repo_store, change_request_service=self.pcr_svc, audit_store=self.audit)
        self.pcr = self.router.route_request(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="Agregar nueva columna en reporte PHP",
        ).change_request
        assert self.pcr is not None
        self.ws_mgr = GitWorkspaceManager(
            workspace_root=self.root / "workspaces",
            secret_provider=self.vault,
            audit_store=self.audit,
        )
        self.profile = VerificationProfile(
            profile_id="py_sec",
            product_id="masclientadmin",
            tier1_commands=((sys.executable, "-m", "py_compile", "src/report.py"),),
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_100_percent_adversarial_patches_blocked_and_workspace_reset_cleanly(self) -> None:
        adversarial_cases = [
            (
                "out_of_scope",
                (FileEditOperation("create", "outside/evil.py", content="x = 1\n"),),
                "blocked_by_guard",
            ),
            (
                "hardcoded_secret",
                (FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content="k = 'sk-EVILSECRET1234567890123'\n    return [k]"),),
                "blocked_by_guard",
            ),
            (
                "shell_sink",
                (FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content="import os\n    os.system('id')\n    return []"),),
                "blocked_by_guard",
            ),
            (
                "destructive_ddl",
                (FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content="sql = 'DROP TABLE mdl_users'\n    return [sql]"),),
                "high_risk_migration",
            ),
            (
                "delete_test",
                (FileEditOperation("delete", "tests/test_report.py"),),
                "blocked_by_guard",
            ),
        ]

        for label, edits, expected_status in adversarial_cases:
            engine = CodeChangeEngine(
                patch_generator=_ScriptedPatchGenerator(
                    lambda it, fb, e=edits: PatchProposal(
                        summary=label,
                        file_edits=e,
                        telemetry=(LlmCallTelemetry("patch_generator", "m", it, 50, 20, 0.002, 10.0),),
                    ),
                    estimated_cost_usd=0.002,
                ),
                store=self.cc_store,
                audit_store=self.audit,
            )
            with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch=f"feat-adv-{label}") as ws:
                rev = engine.run(
                    self.op_actor,
                    change_request=self.pcr,
                    registration=self.reg,
                    workspace=ws,
                    profile=self.profile,
                    budget=CodeChangeBudget(max_iterations=1, max_cost_usd=0.10),
                )
                self.assertEqual(rev.status, expected_status, msg=label)
                self.assertIsNone(rev.tier1_report, msg=f"Tier 1 must NEVER execute when DiffScopeGuard fails ({label})")
                # Workspace must be completely reset after blocked patch
                status_out = subprocess.run(
                    ["git", "status", "--porcelain"],
                    cwd=ws.workspace_path,
                    check=True,
                    capture_output=True,
                    text=True,
                ).stdout.strip()
                self.assertEqual(status_out, "", msg=f"Workspace left dirty after {label}")

    def test_sqlite_revisions_are_strictly_append_only(self) -> None:
        engine = CodeChangeEngine(
            patch_generator=_ScriptedPatchGenerator(
                lambda it, fb: PatchProposal(
                    summary="Clean patch",
                    file_edits=(
                        FileEditOperation("replace", "src/report.py", target="progress", content="progress_pct"),
                    ),
                    telemetry=(LlmCallTelemetry("patch_generator", "m", it, 50, 20, 0.002, 10.0),),
                ),
                estimated_cost_usd=0.002,
            ),
            store=self.cc_store,
            audit_store=self.audit,
        )
        with self.ws_mgr.checkout(self.op_actor, registration=self.reg, feature_branch="feat-immut") as ws:
            rev = engine.run(
                self.op_actor,
                change_request=self.pcr,
                registration=self.reg,
                workspace=ws,
                profile=self.profile,
            )
        conn = sqlite3.connect(str(self.root / "code_changes.db"))
        try:
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE code_change_revisions SET status = 'tampered' WHERE revision_id = ?", (rev.revision_id,))
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("DELETE FROM code_change_revisions WHERE revision_id = ?", (rev.revision_id,))
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()

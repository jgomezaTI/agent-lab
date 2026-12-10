from __future__ import annotations

import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry import (
    FrontendReviewConfig,
    GitWorkspaceManager,
    PathPolicyEvaluator,
    ProductRepositoryRegistryService,
    RepoActorContext,
    RepoConflictError,
    RepoPermissionError,
    RepoValidationError,
    SqliteRepoRegistryStore,
    WorkspacePreparationError,
)
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext


def _create_bare_fixture_repo(root: Path) -> tuple[Path, str]:
    """Create a local bare Git repo with `master` and `testing` branches and PHP/JS files."""
    bare = root / "masclientadmin.git"
    work = root / "seed_work"
    subprocess.run(["git", "init", "--bare", str(bare)], check=True, capture_output=True)
    subprocess.run(["git", "clone", str(bare), str(work)], check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "ci@agentlab.local"], cwd=work, check=True)
    subprocess.run(["git", "config", "user.name", "AgentLab CI"], cwd=work, check=True)

    # Seed master branch
    (work / "classes" / "report").mkdir(parents=True, exist_ok=True)
    (work / "classes" / "report" / "progress_service.php").write_text(
        "<?php\nclass progress_service { public function get_columns(): array { return ['fullname']; } }\n",
        encoding="utf-8",
    )
    (work / "config.php").write_text("<?php $CFG->dbpass = 'forbidden';\n", encoding="utf-8")
    subprocess.run(["git", "checkout", "-b", "master"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=work, check=True)
    subprocess.run(["git", "commit", "-m", "initial master"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "push", "-u", "origin", "master"], cwd=work, check=True, capture_output=True)

    # Create testing branch with an additional commit
    subprocess.run(["git", "checkout", "-b", "testing"], cwd=work, check=True, capture_output=True)
    (work / "templates").mkdir(parents=True, exist_ok=True)
    (work / "templates" / "report_table.mustache").write_text("<table><tr><th>Nombre</th></tr></table>\n", encoding="utf-8")
    subprocess.run(["git", "add", "."], cwd=work, check=True)
    subprocess.run(["git", "commit", "-m", "testing branch template"], cwd=work, check=True, capture_output=True)
    subprocess.run(["git", "push", "-u", "origin", "testing"], cwd=work, check=True, capture_output=True)
    testing_sha = subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=work, check=True, capture_output=True, text=True
    ).stdout.strip()
    return bare, testing_sha


class TestRepoRegistryAndWorkspace(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.tmp_dir / "audit.db")
        self.store = SqliteRepoRegistryStore(self.tmp_dir / "repo_registry.db")
        self.registry_prod = ProductRepositoryRegistryService(
            store=self.store,
            audit_store=self.audit,
            production_mode=True,
        )
        self.registry_dev = ProductRepositoryRegistryService(
            store=self.store,
            audit_store=self.audit,
            production_mode=False,
        )
        self.op_actor = RepoActorContext(
            actor_id="op_1",
            tenant_id="enaex_brasil",
            role="operator",
            trace_id="trc_repo_01",
            product_id="masclientadmin",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_register_multiple_products_update_optimistic_concurrency_and_audit(self) -> None:
        reg1 = self.registry_prod.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-main",
            repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
            allowed_paths=["classes/**", "templates/**", "tests/**"],
            forbidden_paths=["db/install.xml"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php", "javascript", "mustache"],
            verification_profile="php_lint_and_unit",
            dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl/",
            dev_git_pull_path="/gitPull",
            dev_git_pull_mode="auto_http",
            dev_auth_secret_ref="secret://enaex_brasil/dev_pull_token",
            frontend_review_config=FrontendReviewConfig(
                enabled=True,
                frontend_file_globs=("templates/**", "**/*.js", "**/*.css"),
                review_routes=("/local/masclientadmin/report.php",),
            ),
        )
        self.assertEqual(reg1.production_branch, "master")
        self.assertEqual(reg1.testing_branch, "testing")
        self.assertIn("master", reg1.protected_branches)
        self.assertIn("main", reg1.protected_branches)
        self.assertIn("testing", reg1.protected_branches)
        self.assertEqual(reg1.dev_server_base_url, "https://demo.masclientadmin.grupomasconsultores.cl")
        self.assertEqual(reg1.dev_git_pull_mode, "auto_http")

        reg2 = self.registry_prod.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="mas_ticketera",
            repo_id="mas-ticketera-main",
            repo_url="https://github.com/MAS-Consultores/mas-ticketera.git",
            allowed_paths=["app/**", "resources/js/**", "tests/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php", "typescript"],
            verification_profile="laravel_ci_optional",
        )
        self.assertEqual(reg2.product_id, "mas_ticketera")

        # Update with valid version_token succeeds; stale version_token fails with 409 RepoConflictError
        updated = self.registry_prod.update_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-main",
            expected_version_token=reg1.version_token,
            allowed_paths=["classes/**", "templates/**", "lang/**", "tests/**"],
        )
        self.assertNotEqual(updated.version_token, reg1.version_token)
        with self.assertRaises(RepoConflictError):
            self.registry_prod.update_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="masclientadmin-main",
                expected_version_token=reg1.version_token,
                allowed_paths=["classes/**"],
            )

        # Structured audit captured register & update with before_digest/after_digest
        events = self.audit.query_events(trace_id="trc_repo_01")
        update_evt = [e for e in events if e.action == "repo.update"][0]
        self.assertIsNotNone(update_evt.before_digest)
        self.assertIsNotNone(update_evt.after_digest)
        self.assertNotEqual(update_evt.before_digest, update_evt.after_digest)

    def test_rejects_literal_secrets_http_in_prod_protected_override_and_rbac(self) -> None:
        # Literal token in vault_token_ref
        with self.assertRaises(RepoValidationError):
            self.registry_prod.register_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="bad-1",
                repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
                allowed_paths=["classes/**"],
                vault_token_ref="ghp_LITERALTOKEN1234567890",
                languages=["php"],
                verification_profile="php_lint",
            )
        # Embedded credentials in URL
        with self.assertRaises(RepoValidationError):
            self.registry_prod.register_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="bad-2",
                repo_url="https://user:ghp_SECRET123456@github.com/MAS-Consultores/masclientadmin.git",
                allowed_paths=["classes/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["php"],
                verification_profile="php_lint",
            )
        # Insecure HTTP in production_mode
        with self.assertRaises(RepoValidationError):
            self.registry_prod.register_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="bad-3",
                repo_url="http://github.com/MAS-Consultores/masclientadmin.git",
                allowed_paths=["classes/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["php"],
                verification_profile="php_lint",
            )
        # Protected branch writable override forbidden
        with self.assertRaises(RepoValidationError):
            self.registry_prod.register_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="bad-4",
                repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
                allowed_paths=["classes/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["php"],
                verification_profile="php_lint",
                writable_protected_override=True,
            )
        # end_user denied RBAC
        end_user = RepoActorContext(actor_id="u1", tenant_id="enaex_brasil", role="end_user", trace_id="trc_rbac")
        with self.assertRaises(RepoPermissionError):
            self.registry_prod.register_repository(
                end_user,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="bad-5",
                repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
                allowed_paths=["classes/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["php"],
                verification_profile="php_lint",
            )

    def test_forbidden_paths_always_override_allowed_paths(self) -> None:
        policy = PathPolicyEvaluator(
            allowed_paths=["**/*"],
            forbidden_paths=["db/install.xml", "secrets/**"],
        )
        self.assertTrue(policy.is_allowed("classes/report/progress_service.php"))
        self.assertFalse(policy.is_allowed(".github/workflows/ci.yml"))
        self.assertFalse(policy.is_allowed("config.php"))
        self.assertFalse(policy.is_allowed(".env.production"))
        self.assertFalse(policy.is_allowed("db/install.xml"))
        self.assertFalse(policy.is_allowed("secrets/private.pem"))
        with self.assertRaises(RepoValidationError):
            policy.assert_allowed("../escape.php")

    def test_ephemeral_workspace_checkout_static_graph_zero_config_tokens_and_cleanup(self) -> None:
        bare_repo, testing_sha = _create_bare_fixture_repo(self.tmp_dir)
        vault_backend = EncryptedSqliteVaultBackend(
            db_path=self.tmp_dir / "vault.db",
            master_key="dev-master-key-16-chars-minimum",
            production_mode=False,
        )
        vault = SecretVaultService(backend=vault_backend, audit_store=self.audit)
        vault_actor = VaultActorContext(actor_id="op_1", tenant_id="enaex_brasil", role="operator", trace_id="trc_ws")
        git_token = "ghp_WORKSPACE_SECRET_TOKEN_123456"
        vault.put_secret(
            vault_actor,
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value=git_token,
        )

        reg = self.registry_dev.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-local",
            repo_url=str(bare_repo),
            allowed_paths=["classes/**", "templates/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php", "mustache"],
            verification_profile="php_lint",
        )
        ws_mgr = GitWorkspaceManager(
            workspace_root=self.tmp_dir / "workspaces",
            secret_provider=vault,
            audit_store=self.audit,
        )

        # Protected branches MUST fail-closed before running git
        for forbidden_branch in ("master", "main", "testing", "TESTING", "../master", "feat;rm -rf"):
            with self.assertRaises(RepoValidationError):
                ws_mgr.prepare_workspace(
                    self.op_actor,
                    registration=reg,
                    feature_branch=forbidden_branch,
                )

        # Flexible feature branch name succeeds
        ws = ws_mgr.prepare_workspace(
            self.op_actor,
            registration=reg,
            feature_branch="columna-centro-costo-reporte",
        )
        self.assertEqual(ws.base_branch, "testing")
        self.assertEqual(ws.base_commit_sha, testing_sha)
        self.assertEqual(ws.feature_branch, "columna-centro-costo-reporte")
        self.assertGreaterEqual(ws.scanned_file_count, 1)

        # Verify ApplicationGraph exists, has exact base_commit_sha, and excluded config.php
        graph_data = json.loads(Path(ws.graph_path).read_text(encoding="utf-8"))
        self.assertEqual(graph_data["repository"]["commit"], testing_sha)
        node_paths = [n["path"] for n in graph_data["nodes"]]
        self.assertIn("classes/report/progress_service.php", node_paths)
        self.assertNotIn("config.php", node_paths)

        # Verify .git/config contains ZERO tokens
        git_config = (Path(ws.workspace_path) / ".git" / "config").read_text(encoding="utf-8")
        self.assertNotIn(git_token, git_config)

        # Cleanup removes workspace directory cleanly
        ws_root = Path(ws.workspace_path).parent
        self.assertTrue(ws_root.exists())
        cleaned = ws_mgr.cleanup_workspace(self.op_actor, ws)
        self.assertEqual(cleaned.status, "cleaned")
        self.assertFalse(ws_root.exists())

        # Failed clone redacts errors and leaves zero partial directories
        bad_reg = self.registry_dev.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="broken-repo",
            repo_url=str(self.tmp_dir / "does-not-exist.git"),
            allowed_paths=["classes/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php"],
            verification_profile="php_lint",
        )
        with self.assertRaises(WorkspacePreparationError) as err_ctx:
            ws_mgr.prepare_workspace(self.op_actor, registration=bad_reg, feature_branch="fix-broken-test")
        self.assertNotIn(git_token, str(err_ctx.exception))
        self.assertEqual(list((self.tmp_dir / "workspaces").iterdir()), [])

    def test_workspace_rbac_tenant_isolation_and_disable_repository_lifecycle(self) -> None:
        bare_repo, _ = _create_bare_fixture_repo(self.tmp_dir)
        vault_backend = EncryptedSqliteVaultBackend(
            db_path=self.tmp_dir / "vault_iso.db",
            master_key="dev-master-key-16-chars-minimum",
            production_mode=False,
        )
        vault = SecretVaultService(backend=vault_backend, audit_store=self.audit)
        vault.put_secret(
            VaultActorContext(actor_id="op_1", tenant_id="enaex_brasil", role="operator", trace_id="trc_iso"),
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value="ghp_ISO_TOKEN_123456789",
        )
        reg = self.registry_dev.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-disable-test",
            repo_url=str(bare_repo),
            allowed_paths=["classes/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php"],
            verification_profile="php_lint",
        )
        ws_mgr = GitWorkspaceManager(
            workspace_root=self.tmp_dir / "workspaces_iso",
            secret_provider=vault,
            audit_store=self.audit,
        )

        # CV-01: end_user and cross-tenant actors denied on prepare_workspace & cleanup_workspace with audit
        end_user = RepoActorContext(actor_id="u1", tenant_id="enaex_brasil", role="end_user", trace_id="trc_ws_deny")
        other_op = RepoActorContext(actor_id="op_b", tenant_id="cust_beta", role="operator", trace_id="trc_ws_deny")
        with self.assertRaises(RepoPermissionError):
            ws_mgr.prepare_workspace(end_user, registration=reg, feature_branch="feat-unauthorized")
        with self.assertRaises(RepoPermissionError):
            ws_mgr.prepare_workspace(other_op, registration=reg, feature_branch="feat-cross-tenant")

        ws = ws_mgr.prepare_workspace(self.op_actor, registration=reg, feature_branch="feat-valid-clean")
        with self.assertRaises(RepoPermissionError):
            ws_mgr.cleanup_workspace(other_op, ws)
        ws_mgr.cleanup_workspace(self.op_actor, ws)

        denials = self.audit.query_events(trace_id="trc_ws_deny", outcome="denied")
        self.assertGreaterEqual(len(denials), 3)
        self.assertIn("workspace.prepare", {e.action for e in denials})
        self.assertIn("workspace.cleanup", {e.action for e in denials})

        # CV-03: disable_repository optimistic concurrency, list filtering, audit digests, and workspace blocking
        with self.assertRaises(RepoConflictError):
            self.registry_dev.disable_repository(
                self.op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="masclientadmin-disable-test",
                expected_version_token="stale_token_1234",
            )
        disabled = self.registry_dev.disable_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-disable-test",
            expected_version_token=reg.version_token,
        )
        self.assertEqual(disabled.status, "disabled")
        active_list = self.registry_dev.list_repositories(
            self.op_actor, tenant_id="enaex_brasil", product_id="masclientadmin"
        )
        self.assertNotIn(disabled.repo_id, [r.repo_id for r in active_list])
        all_list = self.registry_dev.list_repositories(
            self.op_actor, tenant_id="enaex_brasil", product_id="masclientadmin", include_disabled=True
        )
        self.assertIn(disabled.repo_id, [r.repo_id for r in all_list])

        disable_events = self.audit.query_events(trace_id="trc_repo_01", action="repo.disable")
        self.assertEqual(len(disable_events), 1)
        self.assertIsNotNone(disable_events[0].before_digest)
        self.assertIsNotNone(disable_events[0].after_digest)

        with self.assertRaises(WorkspacePreparationError):
            ws_mgr.prepare_workspace(self.op_actor, registration=disabled, feature_branch="feat-after-disable")


if __name__ == "__main__":
    unittest.main()

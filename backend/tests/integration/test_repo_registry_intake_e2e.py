from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    FrontendReviewConfig,
    GitWorkspaceManager,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    SqliteRepoRegistryStore,
)
from backend.app.vault import EncryptedSqliteVaultBackend, SecretVaultService, VaultActorContext
from backend.tests.unit.test_repo_registry_and_workspace import _create_bare_fixture_repo


class TestRepoRegistryIntakeE2E(unittest.TestCase):
    def test_full_009_pipeline_vault_register_intake_workspace_graph_cleanup_and_audit(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            trace_id = "trc_e2e_009_full"
            bare_repo, testing_sha = _create_bare_fixture_repo(root)

            audit = SqliteStructuredAuditStore(root / "audit.db")
            vault_backend = EncryptedSqliteVaultBackend(
                db_path=root / "vault.db",
                master_key="e2e-master-key-minimum-32-characters-0001",
                production_mode=True,
            )
            vault = SecretVaultService(backend=vault_backend, audit_store=audit)
            store = SqliteRepoRegistryStore(root / "repo_registry.db")
            registry = ProductRepositoryRegistryService(store=store, audit_store=audit, production_mode=False)
            pcr_service = ProductChangeRequestService(store=store, audit_store=audit)
            router = ChangeIntakeRouter(store=store, change_request_service=pcr_service, audit_store=audit)
            ws_mgr = GitWorkspaceManager(
                workspace_root=root / "workspaces",
                secret_provider=vault,
                audit_store=audit,
            )

            # 1. Store Git token in Vault
            v_actor = VaultActorContext(actor_id="op_enaex", tenant_id="enaex_brasil", role="operator", trace_id=trace_id)
            secret_meta = vault.put_secret(
                v_actor,
                secret_ref="secret://enaex_brasil/github_pat",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_E2E_TOKEN_SECRET_999888777",
            )
            self.assertEqual(secret_meta.version, 1)

            # 2. Register product repository with master/testing + demo.* /gitPull + FrontReviewer config
            op_actor = RepoActorContext(
                actor_id="op_enaex",
                tenant_id="enaex_brasil",
                role="operator",
                trace_id=trace_id,
                product_id="masclientadmin",
            )
            reg = registry.register_repository(
                op_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="masclientadmin-main",
                repo_url=str(bare_repo),
                allowed_paths=["classes/**", "templates/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["php", "mustache"],
                verification_profile="php_lint_and_unit",
                dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl",
                dev_git_pull_path="/gitPull",
                dev_git_pull_mode="manual_assisted",
                frontend_review_config=FrontendReviewConfig(
                    enabled=True,
                    review_routes=("/local/masclientadmin/report.php",),
                ),
            )

            # 3. Route inbound customer change request
            client_actor = RepoActorContext(
                actor_id="client_ana",
                tenant_id="enaex_brasil",
                role="end_user",
                trace_id=trace_id,
                product_id="masclientadmin",
            )
            decision = router.route_request(
                client_actor,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                message="Necesito agregar una nueva columna Centro de Costo en el reporte PHP y en la tabla visual",
                source_channel="chat",
                available_capabilities=["get_entity_state", "list_pending_items"],
            )
            self.assertEqual(decision.classification, "product_code_change")
            assert decision.change_request is not None
            pcr = decision.change_request
            self.assertEqual(pcr.status, "intake_queued")
            self.assertEqual(pcr.affected_area_hint, "fullstack")

            # 4. Prepare ephemeral workspace on suggested feature branch & verify static ApplicationGraph
            ws = ws_mgr.prepare_workspace(
                op_actor,
                registration=reg,
                feature_branch=pcr.suggested_feature_branch,
            )
            self.assertEqual(ws.base_commit_sha, testing_sha)
            graph = json.loads(Path(ws.graph_path).read_text(encoding="utf-8"))
            self.assertEqual(graph["repository"]["commit"], testing_sha)

            # 5. Transition request to workspace_ready and clean up ephemeral workspace
            pcr_ready = pcr_service.transition_status(
                op_actor,
                tenant_id="enaex_brasil",
                request_id=pcr.request_id,
                new_status="workspace_ready",
                expected_version_token=pcr.version_token,
            )
            self.assertEqual(pcr_ready.status, "workspace_ready")
            ws_mgr.cleanup_workspace(op_actor, ws)
            self.assertFalse(Path(ws.workspace_path).exists())

            # 6. Verify complete correlated Constitution v1.1.0 structured audit timeline
            timeline = audit.query_events(trace_id=trace_id)
            actions = [e.action for e in timeline]
            for expected_action in (
                "vault.secret_write",
                "repo.register",
                "change_request.create",
                "intake.classify",
                "workspace.prepare",
                "change_request.transition",
                "workspace.cleanup",
            ):
                self.assertIn(expected_action, actions)
            exported = audit.export_jsonl(trace_id=trace_id)
            self.assertNotIn("ghp_E2E_TOKEN_SECRET_999888777", exported)


if __name__ == "__main__":
    unittest.main()

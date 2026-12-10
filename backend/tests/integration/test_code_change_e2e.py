from __future__ import annotations

from pathlib import Path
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


class TestCodeChangeE2E(unittest.TestCase):
    def test_009_plus_010_end_to_end_pipeline_to_ready_for_pr_and_audit_timeline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            trace_id = "trc_e2e_009_010"
            bare = _create_python_bare_repo(root)

            audit = SqliteStructuredAuditStore(root / "audit.db")
            vault = SecretVaultService(
                backend=EncryptedSqliteVaultBackend(
                    db_path=root / "vault.db",
                    master_key="e2e-010-master-key-minimum-32-chars-001",
                    production_mode=True,
                ),
                audit_store=audit,
            )
            repo_store = SqliteRepoRegistryStore(root / "repo_registry.db")
            cc_store = SqliteCodeChangeStore(root / "code_changes.db")
            registry = ProductRepositoryRegistryService(store=repo_store, audit_store=audit, production_mode=False)
            pcr_svc = ProductChangeRequestService(store=repo_store, audit_store=audit)
            router = ChangeIntakeRouter(store=repo_store, change_request_service=pcr_svc, audit_store=audit)
            ws_mgr = GitWorkspaceManager(workspace_root=root / "workspaces", secret_provider=vault, audit_store=audit)

            vault.put_secret(
                VaultActorContext("op_1", "enaex_brasil", "operator", trace_id),
                secret_ref="secret://enaex_brasil/github_pat",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_E2E_010_SECRET_TOKEN_112233",
            )
            op = RepoActorContext("op_1", "enaex_brasil", "operator", trace_id, "masclientadmin")
            reg = registry.register_repository(
                op,
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                repo_id="masclientadmin-main",
                repo_url=str(bare),
                allowed_paths=["src/**", "tests/**"],
                vault_token_ref="secret://enaex_brasil/github_pat",
                languages=["python"],
                verification_profile="py_e2e",
                dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl",
            )

            decision = router.route_request(
                RepoActorContext("client_1", "enaex_brasil", "end_user", trace_id, "masclientadmin"),
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                message="Necesito agregar una nueva columna cost_center al reporte y actualizar pruebas",
            )
            self.assertEqual(decision.classification, "product_code_change")
            assert decision.change_request is not None
            pcr = decision.change_request

            ws = ws_mgr.prepare_workspace(op, registration=reg, feature_branch=pcr.suggested_feature_branch)
            pcr = pcr_svc.transition_status(
                op, tenant_id="enaex_brasil", request_id=pcr.request_id, new_status="workspace_ready", expected_version_token=pcr.version_token
            )

            engine = CodeChangeEngine(
                patch_generator=_ScriptedPatchGenerator(
                    lambda it, fb: PatchProposal(
                        summary="Add cost_center column + unit test",
                        file_edits=(
                            FileEditOperation("replace", "src/report.py", target="return ['fullname', 'progress']", content="return ['fullname', 'progress', 'cost_center']"),
                            FileEditOperation("replace", "tests/test_report.py", target="self.assertIn('fullname', get_columns())", content="self.assertIn('fullname', get_columns())\n        self.assertIn('cost_center', get_columns())"),
                        ),
                        telemetry=(LlmCallTelemetry("patch_generator", "deepseek_v3", it, 500, 140, 0.018, 410.0),),
                    )
                ),
                store=cc_store,
                audit_store=audit,
            )
            profile = VerificationProfile(
                profile_id="py_e2e",
                product_id="masclientadmin",
                tier1_commands=(
                    (sys.executable, "-m", "py_compile", "src/report.py"),
                    (sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"),
                ),
                tier2_runner="none",
                require_unit_tests_changed=True,
            )
            rev = engine.run(
                op,
                change_request=pcr,
                registration=reg,
                workspace=ws,
                profile=profile,
                budget=CodeChangeBudget(max_iterations=2, max_cost_usd=0.25),
            )
            self.assertEqual(rev.status, "ready_for_pr")
            self.assertEqual(rev.tier1_report.status, "passed")  # type: ignore[union-attr]
            self.assertEqual(rev.tier2_report.status, "skipped")  # type: ignore[union-attr]
            self.assertEqual(len(cc_store.list_revisions(request_id=pcr.request_id, tenant_id="enaex_brasil")), 1)

            ws_mgr.cleanup_workspace(op, ws)

            actions = [e.action for e in audit.query_events(trace_id=trace_id)]
            for required_action in (
                "vault.secret_write",
                "repo.register",
                "change_request.create",
                "workspace.prepare",
                "code_change.verification",
                "code_change.revision_saved",
                "workspace.cleanup",
            ):
                self.assertIn(required_action, actions)


if __name__ == "__main__":
    unittest.main()

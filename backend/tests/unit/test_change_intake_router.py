from __future__ import annotations

from pathlib import Path
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    ChangeRequestTransitionError,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    RepoPermissionError,
    SqliteRepoRegistryStore,
)


class TestChangeIntakeRouter(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.tmp_dir / "audit.db")
        self.store = SqliteRepoRegistryStore(self.tmp_dir / "repo_registry.db")
        self.registry = ProductRepositoryRegistryService(
            store=self.store,
            audit_store=self.audit,
            production_mode=False,
        )
        self.pcr_service = ProductChangeRequestService(store=self.store, audit_store=self.audit)
        self.router = ChangeIntakeRouter(
            store=self.store,
            change_request_service=self.pcr_service,
            audit_store=self.audit,
        )
        self.op_actor = RepoActorContext(
            actor_id="op_enaex",
            tenant_id="enaex_brasil",
            role="operator",
            trace_id="trc_intake_setup",
            product_id="masclientadmin",
        )
        self.registry.register_repository(
            self.op_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-main",
            repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
            allowed_paths=["classes/**", "templates/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php", "mustache"],
            verification_profile="php_lint",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_routes_knowledge_mcp_and_product_code_change_accurately(self) -> None:
        user_actor = RepoActorContext(
            actor_id="usr_client_1",
            tenant_id="enaex_brasil",
            role="end_user",
            trace_id="trc_intake_01",
            product_id="masclientadmin",
        )
        caps = ["get_entity_state", "save_custom_report", "list_pending_items"]

        d_know = self.router.route_request(
            user_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="¿Cómo funciona el cálculo de avance según el manual de usuario?",
            available_capabilities=caps,
        )
        self.assertEqual(d_know.classification, "knowledge_query")
        self.assertIsNone(d_know.change_request)

        d_mcp = self.router.route_request(
            user_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="Quiero configurar un reporte personalizado con las columnas existentes de avance",
            available_capabilities=caps,
        )
        self.assertEqual(d_mcp.classification, "mcp_operation")
        self.assertEqual(d_mcp.matched_capability, "save_custom_report")
        self.assertIsNone(d_mcp.change_request)

        d_code = self.router.route_request(
            user_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="Necesito agregar una columna nueva Centro de Costo al reporte de avance en PHP y tabla UI",
            source_channel="mas_ticketera",
            external_ticket_ref="TICK-2048",
            available_capabilities=caps,
        )
        self.assertEqual(d_code.classification, "product_code_change")
        self.assertIsNotNone(d_code.change_request)
        pcr = d_code.change_request
        assert pcr is not None
        self.assertEqual(pcr.status, "intake_queued")
        self.assertEqual(pcr.external_ticket_ref, "TICK-2048")
        self.assertEqual(pcr.target_branch_base, "testing")
        self.assertEqual(pcr.affected_area_hint, "fullstack")
        self.assertNotIn(pcr.suggested_feature_branch, {"master", "main", "testing"})

    def test_state_machine_transitions_and_tenant_isolation(self) -> None:
        user_actor = RepoActorContext(
            actor_id="usr_1",
            tenant_id="enaex_brasil",
            role="customer_admin",
            trace_id="trc_pcr_fsm",
            product_id="masclientadmin",
        )
        decision = self.router.route_request(
            user_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message="Corregir el bug error 500 en el controlador PHP de reportes",
            source_channel="chat",
        )
        pcr = decision.change_request
        assert pcr is not None

        # Invalid jump directly to promoted rejected fail-closed
        with self.assertRaises(ChangeRequestTransitionError):
            self.pcr_service.transition_status(
                self.op_actor,
                tenant_id="enaex_brasil",
                request_id=pcr.request_id,
                new_status="promoted",
                expected_version_token=pcr.version_token,
            )

        # Valid transitions: intake_queued -> workspace_error -> workspace_ready -> in_progress
        pcr_err = self.pcr_service.transition_status(
            self.op_actor,
            tenant_id="enaex_brasil",
            request_id=pcr.request_id,
            new_status="workspace_error",
            expected_version_token=pcr.version_token,
            reason="transient clone timeout",
        )
        self.assertEqual(pcr_err.status, "workspace_error")

        pcr_ready = self.pcr_service.transition_status(
            self.op_actor,
            tenant_id="enaex_brasil",
            request_id=pcr.request_id,
            new_status="workspace_ready",
            expected_version_token=pcr_err.version_token,
        )
        self.assertEqual(pcr_ready.status, "workspace_ready")

        # Cross-tenant list/read/transition denied
        other_tenant = RepoActorContext(actor_id="op_b", tenant_id="cust_beta", role="operator", trace_id="trc_cross")
        with self.assertRaises(RepoPermissionError):
            self.pcr_service.list_change_requests(other_tenant, tenant_id="enaex_brasil")
        with self.assertRaises(RepoPermissionError):
            self.pcr_service.transition_status(
                other_tenant,
                tenant_id="enaex_brasil",
                request_id=pcr.request_id,
                new_status="in_progress",
                expected_version_token=pcr_ready.version_token,
            )


if __name__ == "__main__":
    unittest.main()

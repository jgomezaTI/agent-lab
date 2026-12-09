from __future__ import annotations

from dataclasses import replace
from pathlib import Path
import time
import unittest

from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.connectors.vault_secrets import CachedSecretProvider
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.object_store import InMemoryObjectStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.ops_console.http_app import OpsConsoleHTTPApp
from backend.app.ops_console.service import OpsConsoleService
from backend.app.readiness.gate import ProductionReadinessGate, ProductionReadinessPackage
from backend.app.readiness.redaction_router import ComplianceBlockedError, PreLlmComplianceGuard
from backend.app.support.store import SqliteSupportStore

REPO_ROOT = Path(__file__).resolve().parents[3]


class _DummyIssuer:
    def issue_downstream_token(self, *, caller: RuntimeAuthContext, target_audience: str, target_server_id: str) -> str:
        return f"tok_{target_audience}_{caller.actor_id}"


class TestReadinessComplianceAndIncidentDrill(unittest.TestCase):
    def test_production_readiness_gate_passes_complete_package_and_blocks_any_omission_sc002(self) -> None:
        gate = ProductionReadinessGate(repo_root=REPO_ROOT)
        valid_pkg = ProductionReadinessPackage(
            release_version="1.0.0-pilot",
            product_id="portal_edu",
            threat_model_path="docs/production-readiness/threat-model.md",
            compliance_matrix_path="docs/production-readiness/compliance-matrix.md",
            incident_runbook_path="docs/production-readiness/incident-response-runbook.md",
            mcp_separation_guide_path="docs/production-readiness/mcp-separation-decision-matrix.md",
            security_suite_passed=True,
            eval_report_path="evals/reports/007-mcp-gateway-and-ops-console.md",
            signed_off_by=("sec_owner", "product_owner"),
            created_at="2026-12-09T15:00:00Z",
        )
        ok_res = gate.evaluate(valid_pkg)
        self.assertTrue(ok_res.passed, msg=f"Expected valid readiness package to pass: {ok_res.blocking_reasons}")

        # Strict schema deserialization accepts valid payload and rejects undeclared fields (T030)
        roundtrip = ProductionReadinessPackage.from_dict(valid_pkg.to_dict())
        self.assertEqual(roundtrip.release_version, valid_pkg.release_version)
        bad_payload = valid_pkg.to_dict()
        bad_payload["undeclared_override"] = True
        with self.assertRaises(ValueError):
            ProductionReadinessPackage.from_dict(bad_payload)

        # Omitting ANY mandatory artifact, failing security flag, or missing signoff blocks promotion 100% of the time
        broken_variants = [
            replace(valid_pkg, threat_model_path="docs/production-readiness/missing.md"),
            replace(valid_pkg, compliance_matrix_path=""),
            replace(valid_pkg, incident_runbook_path="docs/production-readiness/missing_runbook.md"),
            replace(valid_pkg, mcp_separation_guide_path="docs/production-readiness/missing_mcp.md"),
            replace(valid_pkg, eval_report_path="evals/reports/missing_report.md"),
            replace(valid_pkg, security_suite_passed=False),
            replace(valid_pkg, signed_off_by=("only_one_reviewer",)),
        ]
        for variant in broken_variants:
            res = gate.evaluate(variant)
            self.assertFalse(res.passed, msg=f"Expected readiness gate to block incomplete package: {variant}")
            self.assertGreaterEqual(len(res.blocking_reasons), 1)

    def test_pre_llm_compliance_guard_redacts_pii_and_enforces_residency_fr011(self) -> None:
        guard = PreLlmComplianceGuard()
        safe_prompt, safe_ctx = guard.prepare_for_external_llm(
            country_code="CL",
            data_class="confidential",
            provider_region="latam",
            prompt_text="Alumno 12.345.678-K correo juan@uni.cl token sk-live-secret-123456789012345",
            context_payload={"email": "juan@uni.cl", "course": "MAT101"},
        )
        self.assertNotIn("12.345.678-K", safe_prompt)
        self.assertNotIn("juan@uni.cl", safe_prompt)
        self.assertNotIn("sk-live-secret", safe_prompt)
        self.assertEqual(safe_ctx["course"], "MAT101")
        self.assertNotEqual(safe_ctx["email"], "juan@uni.cl")

        # EU customer confidential data cannot leave EU region
        with self.assertRaises(ComplianceBlockedError):
            guard.prepare_for_external_llm(
                country_code="EU",
                data_class="confidential",
                provider_region="us",
                prompt_text="EU student question",
            )

        # Restricted data class is blocked fail-closed for all external LLMs
        with self.assertRaises(ComplianceBlockedError):
            guard.prepare_for_external_llm(
                country_code="CL",
                data_class="restricted",
                provider_region="latam",
                prompt_text="Restricted payload",
            )

    def test_emergency_incident_drill_containment_under_5_minutes_sc003(self) -> None:
        t0 = time.monotonic()
        secret = "drill-secret-008"
        trace_id = "trc_incident_drill_008"

        # 1. Seed Gateway server, cached connector secret, and faulty published manual
        gw_store = SqliteGatewayStore(":memory:")
        gw = McpGatewayService(store=gw_store, token_issuer=_DummyIssuer())
        op_auth = RuntimeAuthContext(
            actor_id="op_drill",
            issuer="agentlab_idp",
            audience="agentlab_mcp_gateway",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            permissions=frozenset({"ops:manage"}),
            roles=frozenset({"operator", "runtime_operator"}),
            trace_id=trace_id,
        )
        srv = gw.register_server(
            op_auth,
            server_id="srv_compromised",
            display_name="Compromised Connector",
            transport_type="internal",
            target_audience="aud_comp",
            allowed_tenants=["cust_alpha"],
            allowed_products=["portal_edu"],
            allowed_tools=["read_grades"],
        )

        raw_secrets = InMemorySecretProvider({"secret://cust_alpha/portal_key": "old-compromised-key"})
        cached_secrets = CachedSecretProvider(backend=raw_secrets, ttl_seconds=60.0)
        self.assertEqual(cached_secrets.resolve("secret://cust_alpha/portal_key", tenant_id="cust_alpha"), "old-compromised-key")
        rt = GovernedMCPRuntime(
            store=SqliteRuntimeStore(":memory:"),
            connector=HttpOperationalConnector(secret_provider=cached_secrets),
        )
        rt_app = RuntimeHTTPApp(
            runtime=rt,
            verifier=JwtRuntimeTokenVerifier(expected_audience="agentlab_operational_mcp", issuer_secrets={"agentlab_idp": secret}),
            secret_provider=cached_secrets,
        )

        k_svc = KnowledgeService(store=SqliteKnowledgeStore(":memory:"), object_store=InMemoryObjectStore())
        k_svc.ingest_document(
            document_id="doc_faulty_drill",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="v2",
            locale="es",
            title="Manual Erroneo",
            classification="public",
            source_format="markdown",
            source_uri="manual://faulty.md",
            raw_bytes=b"# Erroneo\nContenido incorrecto publicado por error.\n",
            owner="admin_a",
            trace_id=trace_id,
        )
        ops_svc = OpsConsoleService(
            knowledge_service=k_svc,
            gateway_service=gw,
            support_store=SqliteSupportStore(":memory:"),
            runtime_store=rt.store,
        )
        ops_app = OpsConsoleHTTPApp(
            service=ops_svc,
            verifier=JwtRuntimeTokenVerifier(expected_audience="agentlab_ops_console", issuer_secrets={"agentlab_idp": secret}),
        )

        # Execute Drill Steps:
        # Step A: Emergency server revocation via Ops Console
        op_ops_tok = issue_hs256_token(
            secret=secret,
            issuer="agentlab_idp",
            audience="agentlab_ops_console",
            subject="op_drill",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            permissions=["ops:manage"],
            roles=["operator"],
        )
        ops_hdrs = {"Authorization": f"Bearer {op_ops_tok}", "X-Trace-Id": trace_id}
        st_rev, _, _ = ops_app.handle_request(
            "POST",
            "/v1/ops/decisions",
            headers=ops_hdrs,
            body={
                "item_type": "registered_server",
                "item_id": srv.server_id,
                "action": "revoke_server",
                "expected_version_token": srv.version_token,
                "reason": "INC-008 emergency revocation",
            },
        )
        self.assertEqual(st_rev, 200)

        # Step B: Rotate secret and force immediate runtime cache invalidation
        raw_secrets.set_secret("secret://cust_alpha/portal_key", "new-rotated-key-008")
        rt_tok = issue_hs256_token(
            secret=secret,
            issuer="agentlab_idp",
            audience="agentlab_operational_mcp",
            subject="op_drill",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            permissions=["runtime:admin"],
            roles=["operator", "runtime_operator"],
        )
        st_inv, _, _ = rt_app.handle_request(
            "POST",
            "/v1/runtime/secrets/invalidate",
            headers={"Authorization": f"Bearer {rt_tok}", "X-Trace-Id": trace_id},
            body={"tenant_id": "cust_alpha", "reason": "INC-008 credential rotation"},
        )
        self.assertEqual(st_inv, 200)
        self.assertEqual(cached_secrets.resolve("secret://cust_alpha/portal_key", tenant_id="cust_alpha"), "new-rotated-key-008")

        # Step C: Retire faulty manual via Ops Console
        st_q, _, q_body = ops_app.handle_request("GET", "/v1/ops/queues", headers=ops_hdrs)
        self.assertEqual(st_q, 200)
        doc_ver_tok = q_body["queues"]["document_versions"][0]["version_token"]
        st_ret, _, _ = ops_app.handle_request(
            "POST",
            "/v1/ops/decisions",
            headers=ops_hdrs,
            body={
                "item_type": "published_document",
                "item_id": "doc_faulty_drill:v2:es",
                "action": "retire",
                "expected_version_token": doc_ver_tok,
                "reason": "INC-008 retire faulty manual",
            },
        )
        self.assertEqual(st_ret, 200)

        # Step D: Reconstruct redacted forensic timeline across planes in < 5 minutes
        st_tl, _, timeline = ops_app.handle_request("GET", f"/v1/ops/traces/{trace_id}", headers=ops_hdrs)
        elapsed_seconds = time.monotonic() - t0
        self.assertEqual(st_tl, 200)
        self.assertLess(elapsed_seconds, 300.0)
        self.assertTrue({"mcp_gateway", "knowledge_mcp", "operational_mcp"}.issubset(set(timeline["planes_involved"])))
        self.assertNotIn("old-compromised-key", str(timeline))
        self.assertNotIn("new-rotated-key-008", str(timeline))


if __name__ == "__main__":
    unittest.main()

from __future__ import annotations

import time
import unittest
from typing import Any

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.gateway.adapters import McpHttpTransportAdapter
from backend.app.gateway.client_bridge import GatewayKnowledgeClientAdapter
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.object_store import InMemoryObjectStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.knowledge_http import KnowledgeHTTPApp
from backend.app.observability.siem import AsyncBoundedSiemDispatcher, InMemorySiemExporter
from backend.app.ops_console.http_app import OpsConsoleHTTPApp
from backend.app.ops_console.service import OpsConsoleService
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.assisted_ops import AssistedOperationService
from backend.app.support.store import SqliteSupportStore
from deploy.entrypoints import validate_deployment_packaging


class _GatewayExchangeIssuer:
    def __init__(self, secret: str) -> None:
        self.secret = secret

    def issue_downstream_token(self, *, caller: RuntimeAuthContext, target_audience: str, target_server_id: str) -> str:
        del target_server_id
        return issue_hs256_token(
            secret=self.secret,
            issuer="agentlab_gateway_exchange",
            audience=target_audience,
            subject=caller.actor_id,
            customer_id=caller.customer_id,
            product_id=caller.product_id,
            environment=caller.environment,
            permissions=sorted(caller.permissions),
            roles=sorted(caller.roles),
        )


class TestGatewayAndOpsE2E(unittest.TestCase):
    def test_cross_plane_support_via_gateway_and_forensic_trace_correlation_sc004(self) -> None:
        secret = "e2e-007-secret"
        siem_exp = InMemorySiemExporter()
        siem = AsyncBoundedSiemDispatcher(exporter=siem_exp)

        # 1. Knowledge plane
        k_store = SqliteKnowledgeStore(":memory:")
        k_svc = KnowledgeService(store=k_store, object_store=InMemoryObjectStore(), siem=siem)
        k_svc.ingest_document(
            document_id="doc_notas_e2e",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="v2",
            locale="es",
            title="Manual de Calificaciones",
            classification="public",
            source_format="markdown",
            source_uri="manual://notas.md",
            raw_bytes=b"# Calificaciones\nPara consultar tus calificaciones ingresa a Portal Edu > Notas Finales.\n",
            owner="admin_a",
            trace_id="trc_seed_doc",
        )
        k_verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_knowledge_mcp",
            issuer_secrets={"agentlab_gateway_exchange": secret},
        )
        k_app = KnowledgeHTTPApp(service=k_svc, verifier=k_verifier)

        # 2. Gateway plane wired to Knowledge MCP via McpHttpTransportAdapter (in-process HTTP handler)
        gw_store = SqliteGatewayStore(":memory:")
        mcp_adapter = McpHttpTransportAdapter(production_mode=False)
        mcp_adapter.register_inprocess_handler(
            "srv_knowledge_mcp",
            lambda path, headers, payload: k_app.handle_request("POST", path, headers=headers, body=payload),
        )
        gw = McpGatewayService(
            store=gw_store,
            token_issuer=_GatewayExchangeIssuer(secret),
            transports={"mcp_http": mcp_adapter},
            siem=siem,
        )
        op_auth = RuntimeAuthContext(
            actor_id="op_e2e",
            issuer="agentlab_idp",
            audience="agentlab_mcp_gateway",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            permissions=frozenset({"knowledge:read"}),
            roles=frozenset({"operator"}),
            trace_id="trc_setup_gw",
        )
        gw.register_server(
            op_auth,
            server_id="srv_knowledge_mcp",
            display_name="Knowledge MCP",
            transport_type="mcp_http",
            endpoint_url="https://knowledge.internal",
            target_audience="agentlab_knowledge_mcp",
            allowed_tenants=["cust_alpha"],
            allowed_products=["portal_edu"],
            allowed_tools=["search_product_knowledge"],
        )
        gw.register_capability(
            op_auth,
            server_id="srv_knowledge_mcp",
            tool_name="search_product_knowledge",
            description="Search product manuals",
            input_schema={"type": "object"},
            required_permissions=("knowledge:read",),
            estimated_cost_usd=0.002,
        )

        # 3. Support plane routing through GatewayKnowledgeClientAdapter without changing agent reasoning
        s_store = SqliteSupportStore(":memory:")
        agent = AutonomousSupportAgent(
            store=s_store,
            knowledge_client=GatewayKnowledgeClientAdapter(gw, knowledge_server_id="srv_knowledge_mcp"),
        )
        end_user_auth = RuntimeAuthContext(
            actor_id="stu_e2e",
            issuer="agentlab_idp",
            audience="agentlab_support_agent",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            permissions=frozenset({"knowledge:read"}),
            roles=frozenset({"end_user"}),
            trace_id="trc_e2e_support_001",
        )
        answer = agent.answer_message(
            auth=end_user_auth,
            message="Como puedo consultar mis calificaciones finales?",
            product_version="v2",
            locale="es",
        )
        self.assertEqual(answer.status, "grounded")
        self.assertGreaterEqual(len(answer.citations), 1)

        # Also record a secret-looking field in runtime store under the same trace to verify redaction across planes
        rt_store = SqliteRuntimeStore(":memory:")
        rt_store.append_audit_event(
            {
                "trace_id": "trc_e2e_support_001",
                "customer_id": "cust_alpha",
                "product_id": "portal_edu",
                "environment": "staging",
                "actor_id": "stu_e2e",
                "action": "invoke_tool",
                "outcome": "allowed",
                "metadata": {"api_key": "sk-super-secret-value-123456"},
            }
        )

        # 4. Ops Console forensic trace reconstruction (< 2s) with tenant isolation and 0 secret leakage (SC-004)
        ops_svc = OpsConsoleService(
            knowledge_service=k_svc,
            gateway_service=gw,
            support_store=s_store,
            runtime_store=rt_store,
            siem=siem,
        )
        ops_verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab_ops_console",
            issuer_secrets={"agentlab_idp": secret},
        )
        ops_app = OpsConsoleHTTPApp(service=ops_svc, verifier=ops_verifier)

        def _ops_hdrs(actor: str, tenant: str, role: str) -> dict[str, str]:
            tok = issue_hs256_token(
                secret=secret,
                issuer="agentlab_idp",
                audience="agentlab_ops_console",
                subject=actor,
                customer_id=tenant,
                product_id="portal_edu",
                environment="staging",
                permissions=["ops:read"],
                roles=[role],
            )
            return {"Authorization": f"Bearer {tok}", "X-Trace-Id": f"trc_forensic_{actor}"}

        t0 = time.monotonic()
        st_op, _, timeline = ops_app.handle_request(
            "GET",
            "/v1/ops/traces/trc_e2e_support_001",
            headers=_ops_hdrs("op_1", "cust_alpha", "operator"),
        )
        elapsed_s = time.monotonic() - t0
        self.assertEqual(st_op, 200)
        self.assertLess(elapsed_s, 2.0)
        self.assertEqual(timeline["tenant_id"], "cust_alpha")
        self.assertTrue({"support_agent", "mcp_gateway", "knowledge_mcp", "operational_mcp"}.issubset(set(timeline["planes_involved"])))
        self.assertNotIn("sk-super-secret-value-123456", str(timeline))

        # Same-tenant customer_admin can reconstruct their trace
        st_a, _, tl_a = ops_app.handle_request(
            "GET",
            "/v1/ops/traces/trc_e2e_support_001",
            headers=_ops_hdrs("admin_a", "cust_alpha", "customer_admin"),
        )
        self.assertEqual(st_a, 200)
        self.assertEqual(tl_a["trace_id"], "trc_e2e_support_001")

        # Foreign-tenant customer_admin gets 404 without confirming existence + triggers cross_tenant_denied SIEM alert
        st_b, _, _ = ops_app.handle_request(
            "GET",
            "/v1/ops/traces/trc_e2e_support_001",
            headers=_ops_hdrs("admin_b", "cust_beta", "customer_admin"),
        )
        self.assertEqual(st_b, 404)

        # Multi-criteria trace search returns the trace for cust_alpha and empty for cust_beta
        st_srch_a, _, srch_a = ops_app.handle_request(
            "GET",
            "/v1/ops/traces?tenant_id=cust_alpha&product_id=portal_edu",
            headers=_ops_hdrs("admin_a", "cust_alpha", "customer_admin"),
        )
        self.assertEqual(st_srch_a, 200)
        self.assertTrue(any(t["trace_id"] == "trc_e2e_support_001" for t in srch_a["traces"]))

        st_srch_b, _, srch_b = ops_app.handle_request(
            "GET",
            "/v1/ops/traces?tenant_id=cust_alpha",
            headers=_ops_hdrs("admin_b", "cust_beta", "customer_admin"),
        )
        self.assertEqual(st_srch_b, 200)
        self.assertEqual(srch_b["traces"], [])

        # HTML forensic view escapes cleanly with strict CSP
        st_html, html_hdrs, html_out = ops_app.handle_request(
            "GET",
            "/ops/traces/trc_e2e_support_001",
            headers=_ops_hdrs("op_1", "cust_alpha", "operator"),
        )
        self.assertEqual(st_html, 200)
        self.assertIn("default-src 'none'", html_hdrs["Content-Security-Policy"])
        self.assertIn("trc_e2e_support_001", html_out)

        siem.flush()
        self.assertTrue(any(a["category"] == "cross_tenant_denied" for a in siem_exp.snapshot()))
        siem.close()

    def test_multi_plane_deployment_packaging_validator_fr011(self) -> None:
        report = validate_deployment_packaging()
        self.assertEqual(report["status"], "ok")
        self.assertEqual(len(report["planes"]), 5)


if __name__ == "__main__":
    unittest.main()

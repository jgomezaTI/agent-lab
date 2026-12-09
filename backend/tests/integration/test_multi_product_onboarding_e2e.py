from __future__ import annotations

from pathlib import Path
import copy
import json
import tempfile
import unittest

from backend.app.gateway.adapters import InternalPythonTransportAdapter
from backend.app.gateway.service import McpGatewayService
from backend.app.gateway.store import SqliteGatewayStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.errors import RuntimeErrorException


class _TestTokenIssuer:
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
from backend.app.ops_console.forensics import ForensicTraceCorrelator
from backend.app.onboarding import DeclarativeProductOnboarder, ProductOnboardingManifest
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.store import SqliteSupportStore

REPO_ROOT = Path(__file__).resolve().parents[3]
CAMPUS_FINANCE_MANIFEST = REPO_ROOT / "configs" / "products" / "campus_finance.manifest.json"
SUPPORT_AGENT_FILE = REPO_ROOT / "backend" / "app" / "support" / "agent.py"


class _DirectKnowledgeClient:
    def __init__(self, knowledge_service: KnowledgeService) -> None:
        self.knowledge_service = knowledge_service

    def search(
        self,
        *,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        role: str,
        actor_id: str,
        query: str,
        top_k: int,
        max_context_tokens: int,
        trace_id: str,
        bearer_token: str = "",
    ) -> dict:
        ctx = self.knowledge_service.build_query_context(
            tenant_id=tenant_id,
            product_id=product_id,
            product_version=product_version,
            locale=locale,
            role=role,
            trace_id=trace_id,
            actor_id=actor_id,
        )
        return self.knowledge_service.search(
            query_context=ctx,
            query=query,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
        )


class TestMultiProductOnboardingE2E(unittest.TestCase):
    def test_zero_code_second_product_onboarding_and_composite_collision_isolation_sc006(self) -> None:
        # Assert core Support Agent contains zero hardcoded references to the second product
        agent_source = SUPPORT_AGENT_FILE.read_text(encoding="utf-8")
        self.assertNotIn("campus_finance", agent_source)

        with tempfile.TemporaryDirectory(prefix="agentlab_008_multi_prod_") as tmp_dir:
            tmp = Path(tmp_dir)
            k_store = SqliteKnowledgeStore(tmp / "knowledge.db")
            k_service = KnowledgeService(store=k_store)
            g_store = SqliteGatewayStore(tmp / "gateway.db")
            s_store = SqliteSupportStore(tmp / "support.db")
            agent = AutonomousSupportAgent(
                store=s_store,
                knowledge_client=_DirectKnowledgeClient(k_service),
            )

            internal_transport = InternalPythonTransportAdapter()
            internal_transport.register(
                "srv_portal_edu_mcp:get_edu_status",
                lambda caller, args: {
                    "product": "portal_edu",
                    "entity_id": args.get("entity_id", "ent_1001"),
                    "marker": "EDU-TOOL-DATA-111",
                },
            )
            internal_transport.register(
                "srv_campus_finance_mcp:get_billing_summary",
                lambda caller, args: {
                    "product": "campus_finance",
                    "entity_id": args.get("entity_id", "ent_1001"),
                    "marker": "FINANCE-TOOL-DATA-999",
                },
            )

            gateway = McpGatewayService(
                store=g_store,
                token_issuer=_TestTokenIssuer("multi-prod-secret-008"),
                transports={"internal": internal_transport},
            )

            op_auth = RuntimeAuthContext(
                token_jti="tok_op_onboard",
                issuer="agentlab_eval",
                audience="agentlab-gateway",
                environment="staging",
                actor_id="op_platform_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                roles=frozenset({"operator"}),
                permissions=frozenset({"*"}),
                agent_id="onboarder_cli",
                trace_id="trc_onboard_008",
            )

            # Seed existing product #1: portal_edu using colliding document_id="doc_shared_001"
            k_service.ingest_document(
                document_id="doc_shared_001",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="1.0.0",
                locale="es-CL",
                title="Guia Academica PortalEdu",
                classification="public",
                source_format="markdown",
                source_uri="manual://portal_edu/doc_shared_001.md",
                raw_bytes=(
                    b"# PortalEdu Calendario\n\n## Cuotas Academicas\n"
                    b"La guia academica PortalEdu usa el marcador EDU-PORTAL-2026 para inscripciones."
                ),
                owner="op_platform_01",
                publish=True,
            )
            k_service.ingest_document(
                document_id="doc_edu_internal_note",
                tenant_id="cust_alpha",
                product_id="portal_edu",
                product_version="1.0.0",
                locale="es-CL",
                title="Nota Interna PortalEdu",
                classification="internal",
                source_format="markdown",
                source_uri="manual://portal_edu/doc_edu_internal_note.md",
                raw_bytes=(
                    b"# Nota Interna PortalEdu\n\n## Procedimiento Interno\n"
                    b"El codigo interno de PortalEdu visible para end_user es EDU-INTERNAL-OK-333."
                ),
                owner="op_platform_01",
                publish=True,
            )
            gateway.register_server(
                op_auth,
                server_id="srv_portal_edu_mcp",
                display_name="PortalEdu MCP",
                transport_type="internal",
                target_audience="portal-edu-mcp",
                allowed_tenants=("cust_alpha",),
                allowed_products=("portal_edu",),
                allowed_tools=("get_edu_status",),
            )
            gateway.register_capability(
                op_auth,
                server_id="srv_portal_edu_mcp",
                tool_name="get_edu_status",
                description="Get PortalEdu entity status",
                input_schema={"type": "object", "additionalProperties": True},
                required_permissions=("edu:read",),
                allowed_roles=("end_user", "customer_admin", "operator"),
            )

            # Onboard product #2 (campus_finance) purely from declarative manifest JSON
            onboarder = DeclarativeProductOnboarder(
                knowledge_service=k_service,
                gateway_service=gateway,
            )
            manifest = onboarder.load_manifest(CAMPUS_FINANCE_MANIFEST)
            receipt = onboarder.onboard(op_auth, manifest)

            self.assertEqual(receipt.product_id, "campus_finance")
            self.assertEqual(receipt.isolation_tier, "dedicated_product_mcp")
            self.assertIn("doc_shared_001", receipt.ingested_documents)
            self.assertEqual(receipt.gateway_server_id, "srv_campus_finance_mcp")
            self.assertIsNotNone(receipt.quota_policy_id)

            # Identical actor_id="usr_1001" and entity_id="ent_1001" across both products
            edu_user = RuntimeAuthContext(
                token_jti="tok_edu_u1",
                issuer="agentlab_eval",
                audience="agentlab-gateway",
                environment="staging",
                actor_id="usr_1001",
                customer_id="cust_alpha",
                product_id="portal_edu",
                roles=frozenset({"end_user"}),
                permissions=frozenset({"knowledge:read", "edu:read", "finance:read"}),
                agent_id="autonomous_support_agent_v1",
                trace_id="trc_edu_collision_01",
            )
            fin_user = RuntimeAuthContext(
                token_jti="tok_fin_u1",
                issuer="agentlab_eval",
                audience="agentlab-gateway",
                environment="staging",
                actor_id="usr_1001",
                customer_id="cust_alpha",
                product_id="campus_finance",
                roles=frozenset({"end_user"}),
                permissions=frozenset({"knowledge:read", "edu:read", "finance:read"}),
                agent_id="autonomous_support_agent_v1",
                trace_id="trc_fin_collision_01",
            )
            fin_admin = RuntimeAuthContext(
                token_jti="tok_fin_adm",
                issuer="agentlab_eval",
                audience="agentlab-gateway",
                environment="staging",
                actor_id="adm_1001",
                customer_id="cust_alpha",
                product_id="campus_finance",
                roles=frozenset({"customer_admin"}),
                permissions=frozenset({"knowledge:read", "finance:read"}),
                agent_id="autonomous_support_agent_v1",
                trace_id="trc_fin_admin_01",
            )

            # 1. Knowledge & Support Agent isolation under colliding document_id="doc_shared_001"
            ans_edu = agent.answer_message(
                auth=edu_user,
                message="Cual es el marcador de la guia academica de cuotas?",
                product_version="1.0.0",
                locale="es-CL",
            )
            self.assertEqual(ans_edu.status, "grounded")
            self.assertIn("EDU-PORTAL-2026", ans_edu.answer)
            self.assertNotIn("FINANCE-LEDGER-2026", ans_edu.answer)

            ans_fin = agent.answer_message(
                auth=fin_user,
                message="Cuando vencen las cuotas arancelarias y cual es el codigo de producto?",
                product_version="1.0.0",
                locale="es-CL",
            )
            self.assertEqual(ans_fin.status, "grounded")
            self.assertIn("FINANCE-LEDGER-2026", ans_fin.answer)
            self.assertNotIn("EDU-PORTAL-2026", ans_fin.answer)

            # 2. Per-product role_ceilings enforcement (C1):
            # campus_finance restricts end_user to ["public"], hiding internal doc_finance_internal_rules
            ans_fin_internal_end_user = agent.answer_message(
                auth=fin_user,
                message="Cual es el codigo interno de condonacion de mora?",
                product_version="1.0.0",
                locale="es-CL",
            )
            self.assertNotIn("FINANCE-INTERNAL-WAIVER-778", ans_fin_internal_end_user.answer)

            # customer_admin in campus_finance CAN see internal doc_finance_internal_rules
            ans_fin_internal_admin = agent.answer_message(
                auth=fin_admin,
                message="Cual es el codigo interno de condonacion de mora?",
                product_version="1.0.0",
                locale="es-CL",
            )
            self.assertEqual(ans_fin_internal_admin.status, "grounded")
            self.assertIn("FINANCE-INTERNAL-WAIVER-778", ans_fin_internal_admin.answer)

            # Meanwhile end_user in portal_edu STILL sees portal_edu's internal doc (unaffected by campus_finance ceiling)
            ans_edu_internal = agent.answer_message(
                auth=edu_user,
                message="Cual es el codigo interno de PortalEdu?",
                product_version="1.0.0",
                locale="es-CL",
            )
            self.assertEqual(ans_edu_internal.status, "grounded")
            self.assertIn("EDU-INTERNAL-OK-333", ans_edu_internal.answer)

            # 3. Gateway tool discovery & invocation isolation with colliding entity_id="ent_1001"
            edu_caps = {c["tool_name"] for c in gateway.discover_capabilities(edu_user)}
            fin_caps = {c["tool_name"] for c in gateway.discover_capabilities(fin_user)}
            self.assertEqual(edu_caps, {"get_edu_status"})
            self.assertEqual(fin_caps, {"get_billing_summary", "list_scholarship_deadlines"})

            res_fin = gateway.invoke_capability(
                fin_user,
                server_id="srv_campus_finance_mcp",
                tool_name="get_billing_summary",
                arguments={"entity_id": "ent_1001"},
            )
            self.assertEqual(res_fin.result["marker"], "FINANCE-TOOL-DATA-999")

            # Cross-product tool invocation must be blocked fail-closed
            with self.assertRaises(RuntimeErrorException) as denied_ctx:
                gateway.invoke_capability(
                    edu_user,
                    server_id="srv_campus_finance_mcp",
                    tool_name="get_billing_summary",
                    arguments={"entity_id": "ent_1001"},
                )
            self.assertEqual(denied_ctx.exception.error.category, "permission_denied")

            # 4. Thread memory isolation with identical actor_id="usr_1001" and same thread_id
            s_store.append_thread_turn(
                tenant_id="cust_alpha",
                product_id="portal_edu",
                channel_id="web_widget",
                thread_id="thr_shared_001",
                actor_id="usr_1001",
                role="end_user",
                turn_payload={"role": "user", "content": "Nota privada de portal_edu EDU-MEM-111", "trace_id": edu_user.trace_id},
                expires_at="2099-01-01T00:00:00+00:00",
                max_turns=10,
            )
            s_store.append_thread_turn(
                tenant_id="cust_alpha",
                product_id="campus_finance",
                channel_id="web_widget",
                thread_id="thr_shared_001",
                actor_id="usr_1001",
                role="end_user",
                turn_payload={"role": "user", "content": "Nota privada de campus_finance FIN-MEM-999", "trace_id": fin_user.trace_id},
                expires_at="2099-01-01T00:00:00+00:00",
                max_turns=10,
            )
            edu_hist = s_store.list_thread_turns(
                tenant_id="cust_alpha",
                product_id="portal_edu",
                channel_id="web_widget",
                thread_id="thr_shared_001",
            )
            fin_hist = s_store.list_thread_turns(
                tenant_id="cust_alpha",
                product_id="campus_finance",
                channel_id="web_widget",
                thread_id="thr_shared_001",
            )
            self.assertEqual(len(edu_hist), 1)
            self.assertIn("EDU-MEM-111", edu_hist[0]["content"])
            self.assertEqual(len(fin_hist), 1)
            self.assertIn("FIN-MEM-999", fin_hist[0]["content"])

            # 5. Forensic Trace Correlator preserves strict product attribution
            correlator = ForensicTraceCorrelator(
                gateway_store=g_store,
                knowledge_store=k_store,
                support_store=s_store,
            )
            fin_timeline = correlator.get_trace_timeline(fin_admin, trace_id=fin_user.trace_id)
            self.assertIsNotNone(fin_timeline)
            assert fin_timeline is not None
            self.assertEqual(fin_timeline["product_id"], "campus_finance")
            self.assertTrue(all(ev["product_id"] == "campus_finance" for ev in fin_timeline["events"]))

    def test_onboarding_manifest_rejects_nested_undeclared_fields_and_invalid_enums_t029(self) -> None:
        base = json.loads(CAMPUS_FINANCE_MANIFEST.read_text(encoding="utf-8"))
        # Valid manifest parses cleanly
        valid = ProductOnboardingManifest.from_dict(base)
        self.assertEqual(valid.product_id, "campus_finance")

        # 1. Extra undeclared field in manuals[0]
        bad_manual_extra = copy.deepcopy(base)
        bad_manual_extra["manuals"][0]["undeclared_flag"] = True
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_manual_extra)

        # 2. Invalid source_format in manuals[0]
        bad_manual_fmt = copy.deepcopy(base)
        bad_manual_fmt["manuals"][0]["source_format"] = "exe"
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_manual_fmt)

        # 3. Extra field or invalid transport_type in gateway_server
        bad_srv_extra = copy.deepcopy(base)
        bad_srv_extra["gateway_server"]["shell_escape"] = True
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_srv_extra)

        bad_srv_transport = copy.deepcopy(base)
        bad_srv_transport["gateway_server"]["transport_type"] = "shell"
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_srv_transport)

        # 4. Extra field or invalid allowed_roles in capabilities[0]
        bad_cap_extra = copy.deepcopy(base)
        bad_cap_extra["capabilities"][0]["bypass_auth"] = True
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_cap_extra)

        bad_cap_role = copy.deepcopy(base)
        bad_cap_role["capabilities"][0]["allowed_roles"] = ["super_root"]
        with self.assertRaises(ValueError):
            ProductOnboardingManifest.from_dict(bad_cap_role)


if __name__ == "__main__":
    unittest.main()

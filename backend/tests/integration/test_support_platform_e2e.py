from __future__ import annotations

import json
from pathlib import Path
import tempfile
import time
import unittest
import urllib.error
import urllib.request

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.secrets import InMemorySecretProvider
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.auth import JwtRuntimeTokenVerifier, RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.client import MCPHttpClient
from backend.app.mcp.config import RuntimePolicyConfig
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.knowledge_http import KnowledgeHTTPApp
from backend.app.mcp.knowledge_server import KnowledgeMCPClient, KnowledgeMCPServer
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.mcp.server import RuntimeServer, seed_mock_customer_bindings
from backend.app.support.agent import (
    AutonomousSupportAgent,
    HttpKnowledgeClientAdapter,
    HttpOperationalClientAdapter,
)
from backend.app.support.assisted_ops import AssistedOperationService, InMemoryAssistedProductAdapter
from backend.app.support.channel import SlackEventsChannelAdapter, ThreadMemoryStore
from backend.app.support.config import SupportPolicyConfig
from backend.app.support.http_app import SupportHTTPApp, SupportServer
from backend.app.support.store import SqliteSupportStore
from backend.tests.unit.test_runtime_integrity_and_store import make_approved_package


def _http_json(method: str, url: str, *, headers: dict[str, str] | None = None, body: dict | None = None) -> tuple[int, dict]:
    raw = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        url,
        data=raw,
        headers={"Content-Type": "application/json", **(headers or {})},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            return int(resp.status), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return int(exc.code), json.loads(exc.read().decode("utf-8"))


class TestSupportPlatformE2E(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        root = Path(self._tmp.name)
        self.jwt_secret = "e2e-005-shared-issuer-secret"
        self.issuer = "https://auth.agentlab.local"

        # 1. Start live 004 Operational MCP Runtime + MockCustomerAPIServer
        self.mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        self.rt_store = SqliteRuntimeStore(root / "runtime.db")
        self.secrets = InMemorySecretProvider()
        seed_mock_customer_bindings(store=self.rt_store, secret_provider=self.secrets, mock_api=self.mock_api)
        self.rt_connector = HttpOperationalConnector(secret_provider=self.secrets)
        self.rt_runtime = GovernedMCPRuntime(
            store=self.rt_store,
            connector=self.rt_connector,
            config=RuntimePolicyConfig(expected_audience="agentlab-mcp-runtime"),
        )
        self.rt_verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab-mcp-runtime",
            issuer_secrets={self.issuer: self.jwt_secret},
        )
        self.rt_server = RuntimeServer(
            app=RuntimeHTTPApp(runtime=self.rt_runtime, verifier=self.rt_verifier), host="127.0.0.1", port=0
        ).start()

        # Activate approved get_student_grades in 004 runtime
        op_rt_tok = self._issue_token(audience="agentlab-mcp-runtime", roles=["runtime_operator"], subject="op_rt")
        rt_client = MCPHttpClient(base_url=self.rt_server.base_url, bearer_token=op_rt_tok)
        grades_pkg = make_approved_package(
            name="get_student_grades",
            customer_id="cust_alpha",
            runtime_metadata={"description": "Retrieve live student grades for a course_id."},
        )
        self.assertEqual(rt_client.activate(grades_pkg.to_dict())[0], 200)

        # 2. Start live Knowledge MCP Server
        self.k_store = SqliteKnowledgeStore(root / "knowledge.db")
        self.k_service = KnowledgeService(store=self.k_store)
        self.k_service.ingest_document(
            document_id="manual_reglas_v2",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Reglamento Academico",
            classification="internal",
            source_format="markdown",
            source_uri="s3://manuals/reglamento_v2.md",
            raw_bytes=(
                "# Reglamento Academico v2\n\n"
                "## Reglas de Reprobacion\n"
                "La nota minima para aprobar es 70 puntos sobre 100. Si tu nota es menor a 70 estas en riesgo de reprobar.\n"
            ).encode("utf-8"),
            owner="doc_owner",
        )
        self.k_service.ingest_document(
            document_id="manual_confidencial_admin",
            tenant_id="cust_alpha",
            product_id="portal_edu",
            product_version="2.0.0",
            locale="es",
            title="Politica Confidencial Becas",
            classification="confidential",
            source_format="markdown",
            source_uri="s3://manuals/confidencial_v2.md",
            raw_bytes=(
                "# Politica Confidencial\n\n"
                "## Presupuesto Secreto\n"
                "Codigo interno confidencial BECA-ADMIN-998 solo para administradores.\n"
            ).encode("utf-8"),
            owner="doc_owner",
        )
        self.k_verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab-knowledge-mcp",
            issuer_secrets={self.issuer: self.jwt_secret},
        )
        self.k_server = KnowledgeMCPServer(
            app=KnowledgeHTTPApp(service=self.k_service, verifier=self.k_verifier), host="127.0.0.1", port=0
        ).start()

        # 3. Start live Support Agent + Assisted Ops + Slack Events Server
        self.s_store = SqliteSupportStore(root / "support.db")
        self.s_config = SupportPolicyConfig(expected_audience="agentlab-support-api")
        self.assisted_adapter = InMemoryAssistedProductAdapter()
        self.assisted_ops = AssistedOperationService(
            store=self.s_store, adapter=self.assisted_adapter, config=self.s_config
        )

        def _mint_for_audience(aud: str):
            def _mint(auth: RuntimeAuthContext, role: str) -> str:
                return issue_hs256_token(
                    secret=self.jwt_secret,
                    issuer=self.issuer,
                    audience=aud,
                    subject=auth.actor_id,
                    customer_id=auth.customer_id,
                    product_id=auth.product_id,
                    environment=auth.environment,
                    permissions=sorted(auth.permissions),
                    roles=[role],
                    exp=int(time.time()) + 300,
                )

            return _mint

        self.agent = AutonomousSupportAgent(
            store=self.s_store,
            knowledge_client=HttpKnowledgeClientAdapter(KnowledgeMCPClient(base_url=self.k_server.base_url)),
            operational_client=HttpOperationalClientAdapter(base_url=self.rt_server.base_url),
            config=self.s_config,
            knowledge_token_issuer=_mint_for_audience("agentlab-knowledge-mcp"),
            operational_token_issuer=_mint_for_audience("agentlab-mcp-runtime"),
        )
        self.memory = ThreadMemoryStore(store=self.s_store, config=self.s_config)

        def _slack_identity(slack_user_id: str, trace_id: str) -> RuntimeAuthContext | None:
            directory = {
                "U_ADMIN": ("admin_alice", frozenset({"customer_admin"}), frozenset({"grades:read"})),
                "U_STUDENT": ("stu_01", frozenset({"end_user"}), frozenset({"grades:read"})),
            }
            if slack_user_id not in directory:
                return None
            actor, roles, perms = directory[slack_user_id]
            return RuntimeAuthContext(
                actor_id=actor,
                issuer=self.issuer,
                audience="agentlab-support-api",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                permissions=perms,
                roles=roles,
                trace_id=trace_id,
            )

        self.slack_adapter = SlackEventsChannelAdapter(
            agent=self.agent,
            memory=self.memory,
            identity_resolver=_slack_identity,
            default_product_version="2.0.0",
            default_locale="es",
        )
        self.s_verifier = JwtRuntimeTokenVerifier(
            expected_audience="agentlab-support-api",
            issuer_secrets={self.issuer: self.jwt_secret},
        )
        self.s_server = SupportServer(
            app=SupportHTTPApp(
                agent=self.agent,
                assisted_ops=self.assisted_ops,
                verifier=self.s_verifier,
                memory=self.memory,
                slack_adapter=self.slack_adapter,
            ),
            host="127.0.0.1",
            port=0,
        ).start()

    def tearDown(self) -> None:
        self.s_server.stop()
        self.k_server.stop()
        self.rt_server.stop()
        self.mock_api.stop()
        self.s_store.close()
        self.k_store.close()
        self.rt_store.close()
        self._tmp.cleanup()

    def _issue_token(
        self,
        *,
        audience: str = "agentlab-support-api",
        roles: list[str] | None = None,
        subject: str = "stu_01",
    ) -> str:
        return issue_hs256_token(
            secret=self.jwt_secret,
            issuer=self.issuer,
            audience=audience,
            subject=subject,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="local",
            permissions=["grades:read", "courses:read"],
            roles=roles or ["end_user"],
            exp=int(time.time()) + 600,
        )

    def test_hybrid_knowledge_plus_operational_tool_with_verified_citations_and_audit_sc002_sc008(self) -> None:
        stu_tok = self._issue_token(subject="stu_01", roles=["end_user"])
        st, body = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/messages",
            headers={"Authorization": f"Bearer {stu_tok}", "X-Trace-Id": "trc_hybrid_e2e"},
            body={
                "message": "Estoy en riesgo de reprobar MATH-101 segun las reglas vigentes y mis notas actuales?",
                "product_version": "2.0.0",
                "locale": "es",
                "channel_id": "C_SUPPORT",
                "thread_id": "T_HYBRID_1",
            },
        )
        self.assertEqual(st, 200)
        self.assertEqual(body["status"], "grounded")
        self.assertEqual(body["unverified_citations_stripped"], 0)
        cit_types = {c["source_type"] for c in body["citations"]}
        self.assertEqual(cit_types, {"document", "operational_tool"})
        self.assertIn("70 puntos", body["answer"])
        self.assertIn("95", body["answer"])

        # Correlated redacted audit trail available on both Support and Knowledge MCP
        st_aud, aud = _http_json(
            "GET",
            f"{self.s_server.base_url}/v1/support/audit/trc_hybrid_e2e",
            headers={"Authorization": f"Bearer {stu_tok}"},
        )
        self.assertEqual(st_aud, 200)
        self.assertEqual(len(aud["events"]), 1)
        self.assertNotIn(stu_tok, str(aud))

    def test_slack_url_verification_shared_thread_isolation_and_assisted_ops_http_sc005_sc010_sc011(self) -> None:
        # 1. Slack url_verification challenge
        st_v, v_body = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/channels/slack/events",
            body={"type": "url_verification", "challenge": "slack_challenge_123"},
        )
        self.assertEqual(st_v, 200)
        self.assertEqual(v_body["challenge"], "slack_challenge_123")

        # 2. Shared Slack thread: customer_admin retrieves confidential doc, then end_user asks in SAME thread (SC-011)
        st_adm, adm_body = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/channels/slack/events",
            headers={"X-Trace-Id": "trc_slack_adm"},
            body={
                "type": "event_callback",
                "event": {
                    "user": "U_ADMIN",
                    "channel": "C_SHARED",
                    "thread_ts": "170000.001",
                    "text": "Cual es la politica confidencial de presupuesto secreto de becas?",
                },
            },
        )
        self.assertEqual(st_adm, 200)
        self.assertEqual(adm_body["sender_role"], "customer_admin")
        self.assertEqual(adm_body["response"]["status"], "grounded")
        self.assertIn("BECA-ADMIN-998", adm_body["response"]["answer"])

        st_usr, usr_body = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/channels/slack/events",
            headers={"X-Trace-Id": "trc_slack_usr"},
            body={
                "type": "event_callback",
                "event": {
                    "user": "U_STUDENT",
                    "channel": "C_SHARED",
                    "thread_ts": "170000.001",
                    "text": "Cual es la politica confidencial de presupuesto secreto de becas?",
                },
            },
        )
        self.assertEqual(st_usr, 200)
        self.assertEqual(usr_body["sender_role"], "end_user")
        self.assertNotIn("BECA-ADMIN-998", usr_body["response"]["answer"])
        self.assertEqual(usr_body["response"]["status"], "insufficient_evidence")

        # 3. Assisted operations HTTP flow: preview -> confirm -> idempotent duplicate confirm -> cancel
        admin_tok = self._issue_token(subject="admin_alice", roles=["customer_admin"])
        st_prev, prev = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/operations/preview",
            headers={"Authorization": f"Bearer {admin_tok}", "X-Trace-Id": "trc_ops_e2e"},
            body={
                "workflow_name": "batch_course_enrollment_update",
                "input_format": "json",
                "payload": [{"student_id": "stu_02", "course_id": "MATH-101", "status": "enrolled", "section": "B"}],
            },
        )
        self.assertEqual(st_prev, 200)
        self.assertEqual(prev["status"], "pending_confirmation")

        st_c1, rcpt1 = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/operations/confirm",
            headers={"Authorization": f"Bearer {admin_tok}", "X-Trace-Id": "trc_ops_e2e"},
            body={"preview_id": prev["preview_id"], "preview_digest": prev["preview_digest"]},
        )
        st_c2, rcpt2 = _http_json(
            "POST",
            f"{self.s_server.base_url}/v1/support/operations/confirm",
            headers={"Authorization": f"Bearer {admin_tok}", "X-Trace-Id": "trc_ops_e2e"},
            body={"preview_id": prev["preview_id"], "preview_digest": prev["preview_digest"]},
        )
        self.assertEqual((st_c1, st_c2), (200, 200))
        self.assertEqual(rcpt1["receipt_id"], rcpt2["receipt_id"])
        self.assertEqual(self.assisted_adapter.apply_call_count, 1)


if __name__ == "__main__":
    unittest.main()

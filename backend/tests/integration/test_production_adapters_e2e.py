from __future__ import annotations

import base64
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import tempfile
import unittest
import urllib.error
import urllib.request

from backend.app.capabilities.runtime_store import SqliteRuntimeStore
from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.mock_customer_api import MockCustomerAPIServer
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.vault_secrets import CachedSecretProvider, HashiCorpVaultSecretProvider
from backend.app.knowledge.jobs import AsyncIngestionJobQueue, IngestionWorker
from backend.app.knowledge.object_store import LocalFilesystemObjectStore
from backend.app.knowledge.service import KnowledgeService
from backend.app.knowledge.store import SqliteKnowledgeStore
from backend.app.mcp.client import MCPHttpClient
from backend.app.mcp.config import RuntimePolicyConfig
from backend.app.mcp.http_app import RuntimeHTTPApp
from backend.app.mcp.knowledge_http import KnowledgeHTTPApp
from backend.app.mcp.knowledge_server import KnowledgeMCPClient, KnowledgeMCPServer
from backend.app.mcp.oidc import (
    JwksCache,
    OidcIssuerConfig,
    OidcJwksTokenVerifier,
    generate_rsa_keypair,
    issue_rs256_token,
)
from backend.app.mcp.runtime import GovernedMCPRuntime
from backend.app.mcp.server import RuntimeServer
from backend.app.support.agent import (
    AutonomousSupportAgent,
    HttpKnowledgeClientAdapter,
    HttpOperationalClientAdapter,
)
from backend.app.support.assisted_ops import AssistedOperationService, InMemoryAssistedProductAdapter
from backend.app.support.channel import SlackEventsChannelAdapter, ThreadMemoryStore
from backend.app.support.config import SupportPolicyConfig
from backend.app.support.http_app import SupportHTTPApp, SupportServer
from backend.app.support.retention import RetentionAndErasureService, RetentionPolicyConfig
from backend.app.support.store import SqliteSupportStore
from backend.app.support.webhook_security import SlackSignatureVerifier, SlackWebhookSecretConfig
from backend.tests.security.test_oidc_webhook_and_secrets_security import _MockJwksServer, _MockVaultServer
from backend.tests.unit.test_runtime_integrity_and_store import make_approved_package


def _http_raw(
    method: str,
    url: str,
    *,
    headers: dict[str, str] | None = None,
    raw_body: bytes | None = None,
) -> tuple[int, dict]:
    req = urllib.request.Request(
        url,
        data=raw_body,
        headers={"Content-Type": "application/json", **(headers or {})},
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            return int(resp.status), json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return int(exc.code), json.loads(exc.read().decode("utf-8"))


class TestProductionAdaptersE2E(unittest.TestCase):
    def test_full_006_stack_oidc_rotation_async_jobs_vault_slack_and_erasure_e2e(self) -> None:
        kp1 = generate_rsa_keypair(kid="prod-k1", bits=1024)
        kp2 = generate_rsa_keypair(kid="prod-k2", bits=1024)
        jwks_srv = _MockJwksServer([kp1.public_jwk()]).start()
        vault_srv = _MockVaultServer(expected_token="vault-e2e-token").start()
        mock_api = MockCustomerAPIServer(host="127.0.0.1", port=0).start()
        mono = [1000.0]
        now_dt = [datetime(2026, 12, 8, 15, 0, 0, tzinfo=timezone.utc)]

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            issuer = jwks_srv.base_url
            jwks_cache = JwksCache(
                issuers={
                    issuer: OidcIssuerConfig(
                        issuer=issuer,
                        jwks_uri=f"{issuer}/.well-known/jwks.json",
                        min_refresh_interval_seconds=10.0,
                    )
                },
                clock=lambda: mono[0],
            )

            # Vault holds isolated secrets for cust_alpha and cust_beta
            vault_srv.secrets["cust_alpha/portal_edu/grades_api_key"] = mock_api.customer_keys["cust_alpha"]
            vault_srv.secrets["cust_beta/portal_edu/grades_api_key"] = mock_api.customer_keys["cust_beta"]
            vault_provider = HashiCorpVaultSecretProvider(vault_addr=vault_srv.base_url, vault_token="vault-e2e-token")
            cached_secrets = CachedSecretProvider(backend=vault_provider, ttl_seconds=30.0, clock=lambda: mono[0])

            # 1. Operational MCP Runtime authenticated via OIDC RS256 JWKS + Vault secrets
            rt_store = SqliteRuntimeStore(root / "runtime.db")
            for cust in ("cust_alpha", "cust_beta"):
                rt_store.upsert_connector_binding(
                    OperationalConnectorBinding(
                        binding_id=f"conn_{cust}_grades",
                        customer_id=cust,
                        product_id="portal_edu",
                        environment="local",
                        interface_name="grades_api",
                        connector_type="http_api",
                        base_url=mock_api.base_url,
                        allowed_domains=("127.0.0.1",),
                        allowed_methods={
                            "fetch_student_grades": ConnectorMethodSpec(
                                http_method="GET",
                                path_template="/api/v1/grades",
                                query_params=("course_id", "limit", "offset", "delay", "no_store"),
                                items_field="items",
                                total_field="total_available",
                            )
                        },
                        secret_ref=f"secret://{cust}/portal_edu/grades_api_key",
                        auth_header_name="X-Connector-Api-Key",
                        auth_scheme="",
                        allow_insecure_local_http=True,
                        local_test_hosts=(f"127.0.0.1:{mock_api.port}",),
                    )
                )
            rt_connector = HttpOperationalConnector(secret_provider=cached_secrets)
            rt_server = RuntimeServer(
                app=RuntimeHTTPApp(
                    runtime=GovernedMCPRuntime(
                        store=rt_store,
                        connector=rt_connector,
                        config=RuntimePolicyConfig(expected_audience="agentlab-mcp-runtime"),
                    ),
                    verifier=OidcJwksTokenVerifier(expected_audience="agentlab-mcp-runtime", jwks_cache=jwks_cache),
                    secret_provider=cached_secrets,
                ),
                host="127.0.0.1",
                port=0,
            ).start()

            # 2. Knowledge MCP with LocalFilesystemObjectStore + AsyncIngestionJobQueue
            obj_store = LocalFilesystemObjectStore(root / "object_custody")
            k_store = SqliteKnowledgeStore(root / "knowledge.db")
            k_service = KnowledgeService(store=k_store, object_store=obj_store)
            job_queue = AsyncIngestionJobQueue(
                service=k_service,
                object_store=obj_store,
                clock=lambda: now_dt[0],
            )
            worker = IngestionWorker(queue=job_queue)
            k_server = KnowledgeMCPServer(
                app=KnowledgeHTTPApp(
                    service=k_service,
                    verifier=OidcJwksTokenVerifier(expected_audience="agentlab-knowledge-mcp", jwks_cache=jwks_cache),
                    job_queue=job_queue,
                ),
                host="127.0.0.1",
                port=0,
            ).start()

            # 3. Support Server with OIDC RS256, Signed Slack Webhook, and Retention/Erasure Service
            s_store = SqliteSupportStore(root / "support.db")
            retention = RetentionAndErasureService(
                support_store=s_store,
                knowledge_store=k_store,
                object_store=obj_store,
                policy=RetentionPolicyConfig(
                    memory_ttl_seconds=3600.0,
                    expired_preview_retention_days=7,
                    retired_doc_retention_days=30,
                    audit_retention_days=90,
                ),
                clock=lambda: now_dt[0],
            )
            active_kp = [kp1]

            def mint_oidc(aud: str, actor: str, roles: list[str], cust: str = "cust_alpha") -> str:
                return issue_rs256_token(
                    keypair=active_kp[0],
                    issuer=issuer,
                    audience=aud,
                    subject=actor,
                    customer_id=cust,
                    product_id="portal_edu",
                    environment="local",
                    permissions=["grades:read", "courses:read"],
                    roles=roles,
                )

            agent = AutonomousSupportAgent(
                store=s_store,
                knowledge_client=HttpKnowledgeClientAdapter(KnowledgeMCPClient(base_url=k_server.base_url)),
                operational_client=HttpOperationalClientAdapter(base_url=rt_server.base_url),
                config=SupportPolicyConfig(expected_audience="agentlab-support-api"),
                knowledge_token_issuer=lambda a, r: mint_oidc("agentlab-knowledge-mcp", a.actor_id, [r], a.customer_id),
                operational_token_issuer=lambda a, r: mint_oidc("agentlab-mcp-runtime", a.actor_id, [r], a.customer_id),
            )
            memory = ThreadMemoryStore(store=s_store, clock=lambda: now_dt[0])
            s_verifier = OidcJwksTokenVerifier(expected_audience="agentlab-support-api", jwks_cache=jwks_cache)
            slack_sig = SlackSignatureVerifier(
                config=SlackWebhookSecretConfig(primary_secret="slack-e2e-signing-secret"),
                wall_clock=lambda: now_dt[0].timestamp(),
            )
            slack_adapter = SlackEventsChannelAdapter(
                agent=agent,
                memory=memory,
                identity_resolver=lambda uid, trc: s_verifier.verify_headers(
                    {"Authorization": f"Bearer {mint_oidc('agentlab-support-api', 'stu_01', ['end_user'])}", "X-Trace-Id": trc}
                ),
            )
            s_server = SupportServer(
                app=SupportHTTPApp(
                    agent=agent,
                    assisted_ops=AssistedOperationService(store=s_store, adapter=InMemoryAssistedProductAdapter()),
                    verifier=s_verifier,
                    memory=memory,
                    slack_adapter=slack_adapter,
                    slack_signature_verifier=slack_sig,
                    retention_service=retention,
                ),
                host="127.0.0.1",
                port=0,
            ).start()

            try:
                # Activate 004 grades tool using RS256 OIDC operator token
                op_rt_tok = mint_oidc("agentlab-mcp-runtime", "op_1", ["runtime_operator"])
                pkg = make_approved_package(name="get_student_grades", customer_id="cust_alpha")
                self.assertEqual(MCPHttpClient(base_url=rt_server.base_url, bearer_token=op_rt_tok).activate(pkg.to_dict())[0], 200)

                # Async ingest Markdown manual for cust_alpha and cust_beta via HTTP /v1/knowledge/jobs/ingest
                for cust, md_txt in (
                    ("cust_alpha", "# Reglamento Alpha\n## Aprobacion\nLa nota minima es 70 puntos.\n"),
                    ("cust_beta", "# Reglamento Beta\n## Aprobacion\nRegla exclusiva Beta 80 puntos.\n"),
                ):
                    op_k_tok = mint_oidc("agentlab-knowledge-mcp", f"op_{cust}", ["operator"], cust=cust)
                    st_j, job_body = _http_raw(
                        "POST",
                        f"{k_server.base_url}/v1/knowledge/jobs/ingest",
                        headers={"Authorization": f"Bearer {op_k_tok}", "X-Trace-Id": f"trc_ing_{cust}"},
                        raw_body=json.dumps(
                            {
                                "document_id": f"manual_{cust}",
                                "product_id": "portal_edu",
                                "product_version": "2.0.0",
                                "locale": "es",
                                "title": f"Manual {cust}",
                                "classification": "public",
                                "source_format": "markdown",
                                "source_uri": f"s3://{cust}/manual.md",
                                "content_base64": base64.b64encode(md_txt.encode("utf-8")).decode("ascii"),
                            }
                        ).encode("utf-8"),
                    )
                    self.assertEqual(st_j, 202)
                    self.assertEqual(job_body["status"], "queued")

                worker.drain_all()

                # Rotate OIDC signing key on JWKS server to kp2 (zero downtime!)
                jwks_srv.keys = [kp1.public_jwk(), kp2.public_jwk()]
                active_kp[0] = kp2
                mono[0] += 15.0

                # Signed Slack event works with rotated OIDC key kp2; unsigned fails 401
                slack_payload = json.dumps(
                    {
                        "type": "event_callback",
                        "event": {
                            "user": "U_STU1",
                            "channel": "C_E2E",
                            "thread_ts": "T_E2E",
                            "text": "Estoy en riesgo de reprobar MATH-101 segun reglas vigentes y mis notas actuales?",
                        },
                    }
                ).encode("utf-8")
                st_u, _ = _http_raw("POST", f"{s_server.base_url}/v1/support/channels/slack/events", raw_body=slack_payload)
                self.assertEqual(st_u, 401)

                sig_hdrs = slack_sig.sign_request(slack_payload)
                st_s, s_body = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/channels/slack/events",
                    headers={**sig_hdrs, "X-Trace-Id": "trc_slack_e2e"},
                    raw_body=slack_payload,
                )
                self.assertEqual(st_s, 200)
                self.assertEqual(s_body["response"]["status"], "grounded")
                self.assertIn("70 puntos", s_body["response"]["answer"])
                self.assertIn("95", s_body["response"]["answer"])

                # Rotate Vault secret & immediately invalidate cache via POST /v1/runtime/secrets/invalidate
                mock_api.customer_keys["cust_alpha"] = "ROTATED_ALPHA_KEY_V2"
                vault_srv.secrets["cust_alpha/portal_edu/grades_api_key"] = "ROTATED_ALPHA_KEY_V2"
                op_rt_k2 = mint_oidc("agentlab-mcp-runtime", "op_1", ["operator"])
                st_inv, inv_body = _http_raw(
                    "POST",
                    f"{rt_server.base_url}/v1/runtime/secrets/invalidate",
                    headers={"Authorization": f"Bearer {op_rt_k2}", "X-Trace-Id": "trc_inv"},
                    raw_body=json.dumps(
                        {"secret_ref": "secret://cust_alpha/portal_edu/grades_api_key", "reason": "Scheduled key rotation"}
                    ).encode("utf-8"),
                )
                self.assertEqual(st_inv, 200)
                self.assertEqual(inv_body["invalidated_entries"], 1)

                # Retention sweep + operator-confirmed tenant offboarding erasure (SC-006)
                adm_s_tok = mint_oidc("agentlab-support-api", "adm_1", ["customer_admin"])
                op_s_tok = mint_oidc("agentlab-support-api", "op_1", ["operator"])
                # Non-operator denied 403
                st_403, _ = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/erasure/execute",
                    headers={"Authorization": f"Bearer {adm_s_tok}"},
                    raw_body=json.dumps({"scope": "tenant", "tenant_id": "cust_alpha", "confirm": True, "reason": "offboard"}).encode("utf-8"),
                )
                self.assertEqual(st_403, 403)
                # Missing confirm=true denied 400
                st_400, _ = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/erasure/execute",
                    headers={"Authorization": f"Bearer {op_s_tok}"},
                    raw_body=json.dumps({"scope": "tenant", "tenant_id": "cust_alpha", "confirm": False, "reason": "offboard"}).encode("utf-8"),
                )
                self.assertEqual(st_400, 400)

                # Execute confirmed tenant offboarding for cust_alpha
                st_er, er_body = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/erasure/execute",
                    headers={"Authorization": f"Bearer {op_s_tok}", "X-Trace-Id": "trc_erase_alpha"},
                    raw_body=json.dumps(
                        {"scope": "tenant", "tenant_id": "cust_alpha", "confirm": True, "reason": "Contract terminated"}
                    ).encode("utf-8"),
                )
                self.assertEqual(st_er, 200)
                self.assertEqual(er_body["operation_type"], "tenant_offboarding")
                self.assertGreaterEqual(er_body["deleted_counts"]["documents"], 1)
                self.assertGreaterEqual(er_body["deleted_counts"]["custodied_objects"], 1)
                self.assertGreaterEqual(er_body["deleted_counts"]["thread_turns"], 1)

                # cust_alpha completely removed; cust_beta 100% intact!
                self.assertIsNone(
                    k_store.get_document(
                        tenant_id="cust_alpha",
                        product_id="portal_edu",
                        document_id="manual_cust_alpha",
                        product_version="2.0.0",
                        locale="es",
                    )
                )
                self.assertIsNotNone(
                    k_store.get_document(
                        tenant_id="cust_beta",
                        product_id="portal_edu",
                        document_id="manual_cust_beta",
                        product_version="2.0.0",
                        locale="es",
                    )
                )
                tombstones = s_store.list_tombstones(tenant_id="cust_alpha")
                self.assertEqual(len(tombstones), 1)
                self.assertEqual(tombstones[0]["receipt_id"], er_body["receipt_id"])

                # User-level erasure removes records across BOTH support_store and knowledge_store (T033)
                k_store.append_audit_event(
                    {
                        "trace_id": "trc_beta_u_aud",
                        "tenant_id": "cust_beta",
                        "product_id": "portal_edu",
                        "actor_id": "stu_beta_erase",
                        "role": "end_user",
                        "action": "search_product_knowledge",
                        "outcome": "allowed",
                    }
                )
                s_store.append_audit_event(
                    {
                        "trace_id": "trc_beta_u_aud",
                        "tenant_id": "cust_beta",
                        "product_id": "portal_edu",
                        "actor_id": "stu_beta_erase",
                        "role": "end_user",
                        "action": "support_turn",
                        "outcome": "grounded",
                    }
                )
                st_ue, ue_body = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/erasure/execute",
                    headers={"Authorization": f"Bearer {op_s_tok}", "X-Trace-Id": "trc_user_erase"},
                    raw_body=json.dumps(
                        {
                            "scope": "user",
                            "tenant_id": "cust_beta",
                            "target_actor_id": "stu_beta_erase",
                            "confirm": True,
                            "reason": "GDPR erasure request",
                        }
                    ).encode("utf-8"),
                )
                self.assertEqual(st_ue, 200)
                self.assertEqual(ue_body["operation_type"], "user_erasure")
                self.assertGreaterEqual(ue_body["deleted_counts"]["audit_events"], 2)
                self.assertEqual(
                    k_store.query_audit_by_trace(tenant_id="cust_beta", product_id="portal_edu", trace_id="trc_beta_u_aud"),
                    [],
                )

                # Scheduled retention cycle runs idempotently
                now_dt[0] += timedelta(days=2)
                st_ret, ret_body = _http_raw(
                    "POST",
                    f"{s_server.base_url}/v1/support/retention/run",
                    headers={"Authorization": f"Bearer {op_s_tok}", "X-Trace-Id": "trc_ret_sweep"},
                    raw_body=json.dumps({"tenant_id": "cust_beta", "reason": "Nightly sweep"}).encode("utf-8"),
                )
                self.assertEqual(st_ret, 200)
                self.assertEqual(ret_body["operation_type"], "retention_cycle")
            finally:
                s_server.stop()
                k_server.stop()
                rt_server.stop()
                mock_api.stop()
                vault_srv.stop()
                jwks_srv.stop()
                s_store.close()
                k_store.close()
                rt_store.close()


if __name__ == "__main__":
    unittest.main()

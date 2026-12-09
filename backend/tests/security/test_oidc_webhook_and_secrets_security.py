from __future__ import annotations

from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest

from backend.app.connectors.http_connector import HttpOperationalConnector
from backend.app.connectors.models import ConnectorMethodSpec, OperationalConnectorBinding
from backend.app.connectors.secrets import SecretResolutionError
from backend.app.connectors.vault_secrets import (
    CachedSecretProvider,
    EncryptedFileSecretProvider,
    HashiCorpVaultSecretProvider,
)
from backend.app.mcp.auth import RuntimeAuthContext, issue_hs256_token
from backend.app.mcp.errors import RuntimeErrorException
from backend.app.mcp.oidc import (
    JwksCache,
    OidcIssuerConfig,
    OidcJwksTokenVerifier,
    generate_rsa_keypair,
    issue_rs256_token,
)
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.assisted_ops import AssistedOperationService, InMemoryAssistedProductAdapter
from backend.app.support.channel import SlackEventsChannelAdapter, ThreadMemoryStore
from backend.app.support.http_app import SupportHTTPApp
from backend.app.support.store import SqliteSupportStore
from backend.app.support.webhook_security import SlackSignatureVerifier, SlackWebhookSecretConfig


class _MockJwksServer:
    def __init__(self, initial_keys: list[dict]) -> None:
        self.keys = list(initial_keys)
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:  # noqa: A003
                return

            def do_GET(self) -> None:  # noqa: N802
                payload = json.dumps({"keys": outer.keys}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._server.server_address[1]}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def start(self) -> "_MockJwksServer":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2.0)


class _MockVaultServer:
    def __init__(self, expected_token: str) -> None:
        self.expected_token = expected_token
        self.secrets: dict[str, str] = {}
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args) -> None:  # noqa: A003
                return

            def do_GET(self) -> None:  # noqa: N802
                if self.headers.get("X-Vault-Token") != outer.expected_token:
                    self.send_response(403)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                prefix = "/v1/secret/data/"
                if not self.path.startswith(prefix):
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                key = self.path[len(prefix):]
                val = outer.secrets.get(key)
                if val is None:
                    self.send_response(404)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                body = json.dumps({"data": {"data": {"value": val}}}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._server.server_address[1]}"
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    def start(self) -> "_MockVaultServer":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2.0)


class TestOidcWebhookAndSecretsSecurity(unittest.TestCase):
    def test_oidc_rs256_jwks_rotation_outage_and_production_tls_guards_sc003(self) -> None:
        kp1 = generate_rsa_keypair(kid="key-v1", bits=1024)
        kp2 = generate_rsa_keypair(kid="key-v2", bits=1024)
        kp3 = generate_rsa_keypair(kid="key-v3", bits=1024)

        # production_mode rejects plaintext HTTP JWKS and HS256 dev secrets
        with self.assertRaises(ValueError):
            JwksCache(
                issuers={"http://idp.local": OidcIssuerConfig(issuer="http://idp.local", jwks_uri="http://idp.local/jwks")},
                production_mode=True,
            )

        jwks_srv = _MockJwksServer([kp1.public_jwk()]).start()
        mono = [1000.0]
        try:
            issuer = jwks_srv.base_url
            cache = JwksCache(
                issuers={
                    issuer: OidcIssuerConfig(
                        issuer=issuer,
                        jwks_uri=f"{issuer}/.well-known/jwks.json",
                        cache_ttl_seconds=300.0,
                        min_refresh_interval_seconds=10.0,
                    )
                },
                production_mode=False,
                clock=lambda: mono[0],
            )
            verifier = OidcJwksTokenVerifier(expected_audience="agentlab-knowledge-mcp", jwks_cache=cache)

            tok1 = issue_rs256_token(
                keypair=kp1,
                issuer=issuer,
                audience="agentlab-knowledge-mcp",
                subject="stu_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                permissions=["knowledge:read"],
                roles=["end_user"],
            )
            auth1 = verifier.verify_headers({"Authorization": f"Bearer {tok1}"})
            self.assertEqual(auth1.actor_id, "stu_01")
            # Control Plane RequestContext bridge works cleanly
            req_ctx = verifier.verify_to_request_context({"Authorization": f"Bearer {tok1}"})
            self.assertEqual(req_ctx.customer_id, "cust_alpha")

            # Cross-audience token rejected 401
            wrong_aud = issue_rs256_token(
                keypair=kp1,
                issuer=issuer,
                audience="agentlab-mcp-runtime",
                subject="stu_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                permissions=["grades:read"],
                roles=["end_user"],
            )
            with self.assertRaises(RuntimeErrorException) as aud_exc:
                verifier.verify_headers({"Authorization": f"Bearer {wrong_aud}"})
            self.assertEqual(aud_exc.exception.error.http_status, 401)

            # HS256 rejected when not configured for dev HS256
            hs_tok = issue_hs256_token(
                secret="static-secret",
                issuer=issuer,
                audience="agentlab-knowledge-mcp",
                subject="stu_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                permissions=["knowledge:read"],
                roles=["end_user"],
            )
            with self.assertRaises(RuntimeErrorException):
                verifier.verify_headers({"Authorization": f"Bearer {hs_tok}"})

            # Rotate key on IDP to key-v2; advance monotonic clock past min_refresh_interval (10s)
            jwks_srv.keys = [kp1.public_jwk(), kp2.public_jwk()]
            mono[0] += 15.0
            tok2 = issue_rs256_token(
                keypair=kp2,
                issuer=issuer,
                audience="agentlab-knowledge-mcp",
                subject="admin_1",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                permissions=["knowledge:read"],
                roles=["customer_admin"],
            )
            auth2 = verifier.verify_headers({"Authorization": f"Bearer {tok2}"})
            self.assertEqual(auth2.actor_id, "admin_1")

            # Revoked jti rejected 401 token_revoked (T035)
            tok_rev = issue_rs256_token(
                keypair=kp2,
                issuer=issuer,
                audience="agentlab-knowledge-mcp",
                subject="stu_rev",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                permissions=["knowledge:read"],
                roles=["end_user"],
                jti="jti_revoked_001",
            )
            self.assertEqual(verifier.verify_headers({"Authorization": f"Bearer {tok_rev}"}).actor_id, "stu_rev")
            verifier.revoke_jti("jti_revoked_001")
            with self.assertRaises(RuntimeErrorException) as rev_exc:
                verifier.verify_headers({"Authorization": f"Bearer {tok_rev}"})
            self.assertEqual(rev_exc.exception.internal_reason, "token_revoked")
            self.assertEqual(rev_exc.exception.error.http_status, 401)

            # GET /v1/knowledge/jobs/{job_id} MUST deny end_user with 403 (T031)
            from backend.app.knowledge.jobs import AsyncIngestionJobQueue
            from backend.app.knowledge.object_store import InMemoryObjectStore
            from backend.app.knowledge.service import KnowledgeService
            from backend.app.knowledge.store import SqliteKnowledgeStore
            from backend.app.mcp.knowledge_http import KnowledgeHTTPApp

            with tempfile.TemporaryDirectory() as ktmp:
                ks = SqliteKnowledgeStore(Path(ktmp) / "k_job_sec.db")
                obj = InMemoryObjectStore()
                ksvc = KnowledgeService(store=ks, object_store=obj)
                jq = AsyncIngestionJobQueue(service=ksvc, object_store=obj)
                j_created = jq.enqueue_ingest(
                    document_id="doc_sec_job",
                    tenant_id="cust_alpha",
                    product_id="portal_edu",
                    product_version="2.0.0",
                    locale="es",
                    title="Secret Job",
                    classification="confidential",
                    source_format="markdown",
                    source_uri="s3://sec.md",
                    raw_bytes=b"# Conf\nData.\n",
                    owner="admin_1",
                )
                kapp = KnowledgeHTTPApp(service=ksvc, verifier=verifier, job_queue=jq)
                st_end, _, _ = kapp.handle_request(
                    "GET",
                    f"/v1/knowledge/jobs/{j_created.job_id}",
                    headers={"Authorization": f"Bearer {tok1}"},
                )
                self.assertEqual(st_end, 403)
                st_adm, _, b_adm = kapp.handle_request(
                    "GET",
                    f"/v1/knowledge/jobs/{j_created.job_id}",
                    headers={"Authorization": f"Bearer {tok2}"},
                )
                self.assertEqual(st_adm, 200)
                self.assertEqual((b_adm or {})["job_id"], j_created.job_id)
                ks.close()

            # Rate-limit guard prevents JWKS amplification burst on repeated unknown kid
            fetches_before = cache.fetch_count
            tok3 = issue_rs256_token(
                keypair=kp3,
                issuer=issuer,
                audience="agentlab-knowledge-mcp",
                subject="stu_01",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="production",
                permissions=["knowledge:read"],
                roles=["end_user"],
            )
            for _ in range(5):
                with self.assertRaises(RuntimeErrorException):
                    verifier.verify_headers({"Authorization": f"Bearer {tok3}"})
            self.assertEqual(cache.fetch_count, fetches_before)

            # Transient IDP outage: cached key-v2 STILL verifies, unknown key-v3 fails closed
            jwks_srv.stop()
            mono[0] += 20.0
            self.assertEqual(verifier.verify_headers({"Authorization": f"Bearer {tok2}"}).actor_id, "admin_1")
            with self.assertRaises(RuntimeErrorException):
                verifier.verify_headers({"Authorization": f"Bearer {tok3}"})
        finally:
            try:
                jwks_srv.stop()
            except Exception:
                pass

    def test_slack_webhook_hmac_anti_replay_and_dual_key_rotation_sc004(self) -> None:
        now_epoch = [1733680000.0]
        exp_prev = datetime.fromtimestamp(now_epoch[0] + 60, tz=timezone.utc).isoformat()
        sig_verifier = SlackSignatureVerifier(
            config=SlackWebhookSecretConfig(
                primary_secret="slack_primary_secret_v2",
                previous_secret="slack_previous_secret_v1",
                previous_secret_expires_at=exp_prev,
                replay_window_seconds=300,
            ),
            wall_clock=lambda: now_epoch[0],
        )

        with tempfile.TemporaryDirectory() as tmp:
            s_store = SqliteSupportStore(Path(tmp) / "sup.db")
            agent = AutonomousSupportAgent(store=s_store)
            slack = SlackEventsChannelAdapter(
                agent=agent,
                memory=ThreadMemoryStore(store=s_store),
                identity_resolver=lambda uid, trc: RuntimeAuthContext(
                    actor_id="stu_01",
                    issuer="https://idp.local",
                    audience="agentlab-support-api",
                    customer_id="cust_alpha",
                    product_id="portal_edu",
                    environment="local",
                    permissions=frozenset(),
                    roles=frozenset({"end_user"}),
                    trace_id=trc,
                ),
            )
            # production_mode requires slack_signature_verifier when slack_adapter is set
            with self.assertRaises(ValueError):
                SupportHTTPApp(
                    agent=agent,
                    assisted_ops=AssistedOperationService(store=s_store, adapter=InMemoryAssistedProductAdapter()),
                    verifier=None,  # type: ignore[arg-type]
                    slack_adapter=slack,
                    production_mode=True,
                )

            app = SupportHTTPApp(
                agent=agent,
                assisted_ops=AssistedOperationService(store=s_store, adapter=InMemoryAssistedProductAdapter()),
                verifier=None,  # type: ignore[arg-type]
                slack_adapter=slack,
                slack_signature_verifier=sig_verifier,
                production_mode=True,
            )

            raw_challenge = json.dumps({"type": "url_verification", "challenge": "ok_123"}).encode("utf-8")
            # 1. Valid primary signature -> 200
            hdrs_ok = sig_verifier.sign_request(raw_challenge)
            st_ok, _, body_ok = app.handle_request("POST", "/v1/support/channels/slack/events", headers=hdrs_ok, body=raw_challenge)
            self.assertEqual(st_ok, 200)
            self.assertEqual((body_ok or {})["challenge"], "ok_123")

            # 2. Tampered signature -> 401 + redacted audit
            hdrs_bad = {**hdrs_ok, "X-Slack-Signature": "v0=" + ("0" * 64)}
            st_bad, _, _ = app.handle_request(
                "POST",
                "/v1/support/channels/slack/events",
                headers={**hdrs_bad, "X-Trace-Id": "trc_sig_bad"},
                body=raw_challenge,
            )
            self.assertEqual(st_bad, 401)

            # 3. Missing headers -> 401
            st_miss, _, _ = app.handle_request("POST", "/v1/support/channels/slack/events", headers={}, body=raw_challenge)
            self.assertEqual(st_miss, 401)

            # 4. Stale timestamp (> 300s replay attack) -> 401
            hdrs_stale = sig_verifier.sign_request(raw_challenge, timestamp=int(now_epoch[0] - 360))
            st_stale, _, _ = app.handle_request("POST", "/v1/support/channels/slack/events", headers=hdrs_stale, body=raw_challenge)
            self.assertEqual(st_stale, 401)

            # 5. Dual-key transition: previous_secret accepted before expiry, rejected after expiry
            hdrs_prev = sig_verifier.sign_request(raw_challenge, use_previous_secret=True)
            st_prev_ok, _, _ = app.handle_request("POST", "/v1/support/channels/slack/events", headers=hdrs_prev, body=raw_challenge)
            self.assertEqual(st_prev_ok, 200)

            now_epoch[0] += 120.0
            hdrs_prev_after = sig_verifier.sign_request(raw_challenge, use_previous_secret=True)
            st_prev_exp, _, _ = app.handle_request("POST", "/v1/support/channels/slack/events", headers=hdrs_prev_after, body=raw_challenge)
            self.assertEqual(st_prev_exp, 401)

            # Audit recorded webhook_signature_denied with 0 signing secrets leaked
            aud = s_store.query_audit_by_trace(tenant_id="_webhook", product_id="_webhook", trace_id="trc_sig_bad")
            self.assertEqual(len(aud), 1)
            self.assertEqual(aud[0]["action"], "webhook_signature_denied")
            self.assertNotIn("slack_primary_secret_v2", str(aud))
            s_store.close()

    def test_vault_kv2_secret_rotation_tenant_isolation_and_production_tls_sc005(self) -> None:
        # production_mode rejects plaintext HTTP Vault URL
        with self.assertRaises(ValueError):
            HashiCorpVaultSecretProvider(
                vault_addr="http://vault.internal:8200",
                vault_token="tok",
                production_mode=True,
            )

        # EncryptedFileSecretProvider local dev roundtrip + tamper detection
        with tempfile.TemporaryDirectory() as tmp:
            ef = EncryptedFileSecretProvider(file_path=Path(tmp) / "secrets.enc.json", master_key="dev-master-key-123456")
            ef.write_secrets({"secret://cust_alpha/api_key": "enc_val_alpha_1"})
            self.assertEqual(ef.resolve("secret://cust_alpha/api_key", tenant_id="cust_alpha"), "enc_val_alpha_1")
            with self.assertRaises(SecretResolutionError):
                ef.resolve("secret://cust_alpha/api_key", tenant_id="cust_beta")

        # Live mock Vault KV v2 + CachedSecretProvider rotation without restart
        vault_srv = _MockVaultServer(expected_token="vault-root-test").start()
        mono = [100.0]
        try:
            vault_srv.secrets["cust_alpha/portal_edu/api_key"] = "ALPHA_KEY_V1"
            vault_srv.secrets["cust_beta/portal_edu/api_key"] = "BETA_KEY_V1"
            vault = HashiCorpVaultSecretProvider(
                vault_addr=vault_srv.base_url,
                vault_token="vault-root-test",
                production_mode=False,
            )
            cached = CachedSecretProvider(backend=vault, ttl_seconds=30.0, clock=lambda: mono[0])

            # Cached hit avoids repeated Vault calls
            self.assertEqual(cached.resolve("secret://cust_alpha/portal_edu/api_key", tenant_id="cust_alpha"), "ALPHA_KEY_V1")
            self.assertEqual(cached.resolve("secret://cust_alpha/portal_edu/api_key", tenant_id="cust_alpha"), "ALPHA_KEY_V1")
            self.assertEqual(cached.backend_resolve_count, 1)

            # Cross-tenant and path-traversal attempts fail closed
            with self.assertRaises(SecretResolutionError):
                cached.resolve("secret://cust_beta/portal_edu/api_key", tenant_id="cust_alpha")
            with self.assertRaises(SecretResolutionError):
                cached.resolve("secret://cust_alpha/../cust_beta/api_key", tenant_id="cust_alpha")

            # Rotate secret in Vault and immediately invalidate -> V2 active without restart
            vault_srv.secrets["cust_alpha/portal_edu/api_key"] = "ALPHA_KEY_V2"
            self.assertEqual(cached.invalidate("secret://cust_alpha/portal_edu/api_key"), 1)
            self.assertEqual(cached.resolve("secret://cust_alpha/portal_edu/api_key", tenant_id="cust_alpha"), "ALPHA_KEY_V2")
            self.assertEqual(cached.backend_resolve_count, 2)

            # HttpOperationalConnector rejects plaintext HTTP customer API in production_mode=True (FR-012)
            prod_conn = HttpOperationalConnector(secret_provider=cached, production_mode=True)
            binding = OperationalConnectorBinding(
                binding_id="conn_http_local",
                customer_id="cust_alpha",
                product_id="portal_edu",
                environment="local",
                interface_name="grades_api",
                connector_type="http_api",
                base_url="http://127.0.0.1:9999",
                allowed_domains=("127.0.0.1",),
                allowed_methods={"fetch": ConnectorMethodSpec(http_method="GET", path_template="/grades")},
                secret_ref="secret://cust_alpha/portal_edu/api_key",
                allow_insecure_local_http=True,
                local_test_hosts=("127.0.0.1:9999",),
            )
            with self.assertRaises(RuntimeErrorException) as tls_exc:
                prod_conn.invoke_method(binding=binding, method_name="fetch", kwargs={}, timeout_seconds=2.0, trace_id="trc_tls")
            self.assertEqual(tls_exc.exception.internal_reason, "production_mode_tls_required")

            # Vault outage fails closed without exposing secret paths or tokens
            vault_srv.stop()
            cached.invalidate_all()
            with self.assertRaises(SecretResolutionError) as out_exc:
                cached.resolve("secret://cust_alpha/portal_edu/api_key", tenant_id="cust_alpha")
            self.assertNotIn("vault-root-test", str(out_exc.exception))
        finally:
            try:
                vault_srv.stop()
            except Exception:
                pass


if __name__ == "__main__":
    unittest.main()

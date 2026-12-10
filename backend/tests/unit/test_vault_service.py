from __future__ import annotations

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.connectors.secrets import SecretResolutionError
from backend.app.vault import (
    EncryptedLocalVaultBackend,
    EncryptedSqliteVaultBackend,
    HashiCorpVaultManagementBackend,
    SecretVaultService,
    VaultActorContext,
    VaultIntegrityError,
    VaultMasterKeyError,
    VaultPermissionError,
    VaultValidationError,
)


class TestVaultService(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.tmp_dir / "audit.db")
        self.master_key = "test-master-key-with-at-least-32-chars-0123456789"
        self.backend = EncryptedSqliteVaultBackend(
            db_path=self.tmp_dir / "vault.db",
            master_key=self.master_key,
            production_mode=True,
        )
        self.vault = SecretVaultService(backend=self.backend, audit_store=self.audit, cache_ttl_seconds=60.0)
        self.op_enaex = VaultActorContext(
            actor_id="op_enaex",
            tenant_id="enaex_brasil",
            role="operator",
            trace_id="trc_vault_01",
            product_id="masclientadmin",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_alias_and_master_key_fail_closed_thresholds(self) -> None:
        self.assertIs(EncryptedLocalVaultBackend, EncryptedSqliteVaultBackend)
        with self.assertRaises(VaultMasterKeyError):
            EncryptedSqliteVaultBackend(db_path=self.tmp_dir / "bad1.db", master_key=None, production_mode=True)
        with self.assertRaises(VaultMasterKeyError):
            EncryptedSqliteVaultBackend(db_path=self.tmp_dir / "bad2.db", master_key="short-31-chars-1234567890123456", production_mode=True)
        with self.assertRaises(VaultMasterKeyError):
            EncryptedSqliteVaultBackend(db_path=self.tmp_dir / "bad3.db", master_key="too-short-15chr", production_mode=False)
        # 16 chars allowed in dev/test
        dev_backend = EncryptedSqliteVaultBackend(
            db_path=self.tmp_dir / "dev.db",
            master_key="dev-key-16-chars",
            production_mode=False,
        )
        self.assertFalse(dev_backend.production_mode)

    def test_encrypted_at_rest_write_only_metadata_rotation_and_cache_invalidation(self) -> None:
        secret_v1 = "ghp_SUPERSECRETTOKEN_V1_998877665544"
        secret_v2 = "ghp_SUPERSECRETTOKEN_V2_112233445566"

        meta1 = self.vault.put_secret(
            self.op_enaex,
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value=secret_v1,
        )
        self.assertEqual(meta1.version, 1)
        self.assertEqual(meta1.status, "active")
        self.assertNotIn(secret_v1, json.dumps(meta1.to_dict()))

        # Raw vault.db bytes MUST contain zero plaintext secret occurrences
        raw_db_bytes = (self.tmp_dir / "vault.db").read_bytes()
        self.assertNotIn(secret_v1.encode("utf-8"), raw_db_bytes)

        # Internal resolve populates TTL cache
        self.assertEqual(self.vault.resolve("secret://enaex_brasil/github_pat", tenant_id="enaex_brasil"), secret_v1)

        # Rotate immediately invalidates cache and increments version
        meta2 = self.vault.rotate_secret(
            self.op_enaex,
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            secret_value=secret_v2,
        )
        self.assertEqual(meta2.version, 2)
        self.assertNotEqual(meta1.value_digest, meta2.value_digest)
        self.assertEqual(self.vault.resolve("secret://enaex_brasil/github_pat", tenant_id="enaex_brasil"), secret_v2)

        # Metadata list/get never expose plaintext
        listed = self.vault.list_metadata(self.op_enaex, tenant_id="enaex_brasil", product_id="masclientadmin")
        self.assertEqual(len(listed), 1)
        self.assertNotIn(secret_v2, json.dumps([m.to_dict() for m in listed]))

        # Revoke purges cache and blocks resolution
        revoked = self.vault.revoke_secret(
            self.op_enaex,
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
        )
        self.assertEqual(revoked.status, "revoked")
        with self.assertRaises(SecretResolutionError):
            self.vault.resolve("secret://enaex_brasil/github_pat", tenant_id="enaex_brasil")

        # Audit trail captured write, rotate, revoke with zero plaintext leaks
        events = self.audit.query_events(trace_id="trc_vault_01")
        actions = [e.action for e in events]
        self.assertIn("vault.secret_write", actions)
        self.assertIn("vault.secret_rotate", actions)
        self.assertIn("vault.secret_revoke", actions)
        exported = self.audit.export_jsonl(trace_id="trc_vault_01")
        self.assertNotIn(secret_v1, exported)
        self.assertNotIn(secret_v2, exported)

    def test_unscoped_ref_rejected_and_cross_tenant_or_end_user_denied(self) -> None:
        with self.assertRaises(VaultValidationError):
            self.vault.put_secret(
                self.op_enaex,
                secret_ref="secret://token",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_unscoped_1234567890",
            )

        self.vault.put_secret(
            self.op_enaex,
            secret_ref="secret://enaex_brasil/moodle_wstoken",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="moodle",
            secret_value="moodle_token_secret_987654",
        )

        end_user = VaultActorContext(actor_id="u1", tenant_id="enaex_brasil", role="end_user", trace_id="trc_deny_1")
        with self.assertRaises(VaultPermissionError):
            self.vault.get_metadata(end_user, secret_ref="secret://enaex_brasil/moodle_wstoken", tenant_id="enaex_brasil")
        with self.assertRaises(VaultPermissionError):
            self.vault.list_metadata(end_user, tenant_id="enaex_brasil")

        other_admin = VaultActorContext(actor_id="adm_b", tenant_id="cust_beta", role="customer_admin", trace_id="trc_deny_2")
        with self.assertRaises(VaultPermissionError) as ctx_exist:
            self.vault.get_metadata(other_admin, secret_ref="secret://enaex_brasil/moodle_wstoken", tenant_id="enaex_brasil")
        with self.assertRaises(VaultPermissionError) as ctx_missing:
            self.vault.get_metadata(other_admin, secret_ref="secret://enaex_brasil/does_not_exist", tenant_id="enaex_brasil")
        # Uniform error message prevents existence oracle
        self.assertEqual(str(ctx_exist.exception), str(ctx_missing.exception))

        with self.assertRaises(SecretResolutionError):
            self.vault.resolve("secret://enaex_brasil/moodle_wstoken", tenant_id="cust_beta")

        # Namespace mismatch during rotate/revoke must deny AND emit structured audit denial (CV-02)
        op_beta = VaultActorContext(actor_id="op_b", tenant_id="cust_beta", role="operator", trace_id="trc_ns_deny")
        with self.assertRaises(VaultPermissionError):
            self.vault.rotate_secret(
                op_beta,
                secret_ref="secret://enaex_brasil/moodle_wstoken",
                tenant_id="cust_beta",
                secret_value="new_secret_12345",
            )
        with self.assertRaises(VaultPermissionError):
            self.vault.revoke_secret(
                op_beta,
                secret_ref="secret://enaex_brasil/moodle_wstoken",
                tenant_id="cust_beta",
            )
        ns_denials = self.audit.query_events(trace_id="trc_ns_deny", outcome="denied")
        self.assertEqual({e.action for e in ns_denials}, {"vault.secret_rotate", "vault.secret_revoke"})

    def test_tampered_ciphertext_raises_vault_integrity_error(self) -> None:
        self.vault.put_secret(
            self.op_enaex,
            secret_ref="secret://enaex_brasil/litellm_key",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="litellm",
            secret_value="sk-litellm-super-secret-value-123456",
        )
        self.vault.invalidate()
        conn = sqlite3.connect(str(self.tmp_dir / "vault.db"))
        try:
            with conn:
                conn.execute(
                    "UPDATE vault_secret_envelopes SET ciphertext_b64 = ? WHERE secret_ref = ?",
                    ("AAAA", "secret://enaex_brasil/litellm_key"),
                )
        finally:
            conn.close()
        with self.assertRaises(VaultIntegrityError):
            self.vault.resolve("secret://enaex_brasil/litellm_key", tenant_id="enaex_brasil")

    def test_hashicorp_vault_kv_v2_management_round_trip(self) -> None:
        store: dict[str, tuple[int, dict]] = {}

        class _VaultHandler(BaseHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                return

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                key = self.path.split("/data/", 1)[-1]
                prev_v = store.get(key, (0, {}))[0]
                new_v = prev_v + 1
                store[key] = (new_v, payload["data"])
                body = json.dumps({"data": {"version": new_v}}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self) -> None:
                key = self.path.split("/data/", 1)[-1]
                if key not in store:
                    self.send_response(404)
                    self.end_headers()
                    return
                body = json.dumps({"data": {"data": store[key][1]}}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(body)

            def do_DELETE(self) -> None:
                key = self.path.split("/metadata/", 1)[-1]
                store.pop(key, None)
                self.send_response(204)
                self.end_headers()

        server = HTTPServer(("127.0.0.1", 0), _VaultHandler)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            # production_mode rejects plaintext http://
            with self.assertRaises(ValueError):
                HashiCorpVaultManagementBackend(
                    vault_addr=f"http://127.0.0.1:{port}",
                    vault_token="hvs.test_token",
                    production_mode=True,
                )

            ext_backend = HashiCorpVaultManagementBackend(
                vault_addr=f"http://127.0.0.1:{port}",
                vault_token="hvs.test_token",
                production_mode=False,
            )
            ext_service = SecretVaultService(backend=ext_backend, audit_store=self.audit)
            meta = ext_service.put_secret(
                self.op_enaex,
                secret_ref="secret://enaex_brasil/github_ext",
                tenant_id="enaex_brasil",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_ext_secret_value_00112233",
            )
            self.assertEqual(meta.version, 1)
            self.assertEqual(
                ext_service.resolve("secret://enaex_brasil/github_ext", tenant_id="enaex_brasil"),
                "ghp_ext_secret_value_00112233",
            )
            revoked = ext_service.revoke_secret(
                self.op_enaex,
                secret_ref="secret://enaex_brasil/github_ext",
                tenant_id="enaex_brasil",
            )
            self.assertEqual(revoked.status, "revoked")
            with self.assertRaises(SecretResolutionError):
                ext_service.resolve("secret://enaex_brasil/github_ext", tenant_id="enaex_brasil")
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()

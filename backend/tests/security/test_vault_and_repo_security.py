from __future__ import annotations

from pathlib import Path
import sqlite3
import tempfile
import unittest

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry import (
    ChangeIntakeRouter,
    ProductChangeRequestService,
    ProductRepositoryRegistryService,
    RepoActorContext,
    RepoValidationError,
    SqliteRepoRegistryStore,
    validate_feature_branch_name,
)
from backend.app.vault import (
    EncryptedSqliteVaultBackend,
    SecretVaultService,
    VaultActorContext,
    VaultPermissionError,
)


class TestVaultAndRepoSecurity(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self.audit = SqliteStructuredAuditStore(self.tmp_dir / "audit.db")
        self.vault_backend = EncryptedSqliteVaultBackend(
            db_path=self.tmp_dir / "vault.db",
            master_key="security-master-key-32-chars-minimum-9999",
            production_mode=True,
        )
        self.vault = SecretVaultService(backend=self.vault_backend, audit_store=self.audit)
        self.store = SqliteRepoRegistryStore(self.tmp_dir / "repo_registry.db")
        self.registry = ProductRepositoryRegistryService(
            store=self.store,
            audit_store=self.audit,
            production_mode=True,
        )
        self.pcr = ProductChangeRequestService(store=self.store, audit_store=self.audit)
        self.router = ChangeIntakeRouter(store=self.store, change_request_service=self.pcr, audit_store=self.audit)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_branch_command_injection_and_protected_names_blocked(self) -> None:
        malicious_branches = [
            "master",
            "main",
            "testing",
            "../master",
            "feat/a;rm -rf /",
            "feat/$(id)",
            "feat/`whoami`",
            "feat//double",
            "-leading-dash",
            "branch.lock",
            "feat@{0}",
        ]
        for candidate in malicious_branches:
            with self.assertRaises(RepoValidationError, msg=f"Expected rejection for {candidate!r}"):
                validate_feature_branch_name(candidate)

    def test_append_only_audit_triggers_forbid_update_and_delete(self) -> None:
        rec = self.audit.emit(
            trace_id="trc_sec_audit",
            actor_id="op_sec",
            role="operator",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            action="vault.secret_write",
            resource_type="vault_secret",
            resource_id="secret://enaex_brasil/token",
            outcome="allowed",
        )
        conn = sqlite3.connect(str(self.tmp_dir / "audit.db"))
        try:
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute(
                    "UPDATE structured_audit_events SET outcome = 'tampered' WHERE event_id = ?",
                    (rec.event_id,),
                )
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute(
                    "DELETE FROM structured_audit_events WHERE event_id = ?",
                    (rec.event_id,),
                )
        finally:
            conn.close()

    def test_zero_plaintext_secrets_across_all_sqlite_files_on_disk(self) -> None:
        raw_gh = "ghp_ZEROLEAKGITHUBTOKEN987654321"
        raw_moodle = "sk-ZEROLEAKLITELLMKEY123456789012"
        v_actor = VaultActorContext(actor_id="op_1", tenant_id="enaex_brasil", role="operator", trace_id="trc_zero")
        self.vault.put_secret(
            v_actor,
            secret_ref="secret://enaex_brasil/github_pat",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="github",
            secret_value=raw_gh,
        )
        self.vault.put_secret(
            v_actor,
            secret_ref="secret://enaex_brasil/litellm_key",
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            provider="litellm",
            secret_value=raw_moodle,
        )

        r_actor = RepoActorContext(actor_id="op_1", tenant_id="enaex_brasil", role="operator", trace_id="trc_zero")
        self.registry.register_repository(
            r_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            repo_id="masclientadmin-main",
            repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
            allowed_paths=["classes/**"],
            vault_token_ref="secret://enaex_brasil/github_pat",
            languages=["php"],
            verification_profile="php_lint",
            dev_server_base_url="https://demo.masclientadmin.grupomasconsultores.cl",
        )

        # User accidentally pastes a secret into a change request description -> redacted before DB persistence
        decision = self.router.route_request(
            r_actor,
            tenant_id="enaex_brasil",
            product_id="masclientadmin",
            message=f"Agregar una nueva columna al reporte usando token {raw_gh} y clave {raw_moodle}",
            source_channel="chat",
        )
        self.assertIsNotNone(decision.change_request)
        assert decision.change_request is not None
        self.assertNotIn(raw_gh, decision.change_request.description)
        self.assertNotIn(raw_moodle, decision.change_request.description)

        # Force WAL checkpoint & scan all three SQLite files on disk for zero plaintext occurrences
        for db_name in ("vault.db", "repo_registry.db", "audit.db"):
            db_file = self.tmp_dir / db_name
            conn = sqlite3.connect(str(db_file))
            try:
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            finally:
                conn.close()
            blob = db_file.read_bytes()
            self.assertNotIn(raw_gh.encode("utf-8"), blob, msg=f"GitHub secret leaked in {db_name}")
            self.assertNotIn(raw_moodle.encode("utf-8"), blob, msg=f"LiteLLM secret leaked in {db_name}")

    def test_cross_tenant_vault_and_ssrf_dev_server_rejected(self) -> None:
        other = VaultActorContext(actor_id="op_b", tenant_id="cust_beta", role="operator", trace_id="trc_x")
        with self.assertRaises(VaultPermissionError):
            self.vault.put_secret(
                other,
                secret_ref="secret://enaex_brasil/hijack",
                tenant_id="cust_beta",
                product_id="masclientadmin",
                provider="github",
                secret_value="ghp_hijack_1234567890",
            )

        r_actor = RepoActorContext(actor_id="op_1", tenant_id="enaex_brasil", role="operator", trace_id="trc_ssrf")
        for bad_dev_url in (
            "http://169.254.169.254/latest/meta-data",
            "https://169.254.169.254",
            "https://127.0.0.1:8443",
            "https://localhost/gitPull",
            "http://demo.masclientadmin.grupomasconsultores.cl",
        ):
            with self.assertRaises(RepoValidationError, msg=f"Expected SSRF/HTTP block for {bad_dev_url}"):
                self.registry.register_repository(
                    r_actor,
                    tenant_id="enaex_brasil",
                    product_id="masclientadmin",
                    repo_id="ssrf-test",
                    repo_url="https://github.com/MAS-Consultores/masclientadmin.git",
                    allowed_paths=["classes/**"],
                    vault_token_ref="secret://enaex_brasil/github_pat",
                    languages=["php"],
                    verification_profile="php_lint",
                    dev_server_base_url=bad_dev_url,
                )


if __name__ == "__main__":
    unittest.main()

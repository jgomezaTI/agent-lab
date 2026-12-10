from __future__ import annotations

import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import hmac
from pathlib import Path
import secrets
import sqlite3
import threading
from typing import Iterator

from backend.app.connectors.secrets import SecretResolutionError

from .models import (
    VaultIntegrityError,
    VaultMasterKeyError,
    VaultSecretMetadata,
    VaultValidationError,
)


class EncryptedSqliteVaultBackend:
    """Self-contained SQLite WAL encrypted Vault backend (zero third-party dependencies).

    Uses Encrypt-then-MAC (HMAC-SHA256 authenticated CTR-like stream cipher) with domain-separated
    encryption and MAC keys derived from `AGENTLAB_VAULT_MASTER_KEY` and a fresh 16-byte CSPRNG
    nonce per write/rotation. Plaintext secret values are never persisted to disk.
    """

    def __init__(
        self,
        *,
        db_path: str | Path,
        master_key: str | None,
        production_mode: bool = False,
    ) -> None:
        min_len = 32 if production_mode else 16
        if not master_key or len(master_key) < min_len:
            raise VaultMasterKeyError(
                f"AGENTLAB_VAULT_MASTER_KEY must be at least {min_len} characters "
                f"(production_mode={production_mode})"
            )
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.production_mode = production_mode
        root = master_key.encode("utf-8")
        self._enc_key = hmac.new(root, b"agentlab.vault.enc.v1", hashlib.sha256).digest()
        self._mac_key = hmac.new(root, b"agentlab.vault.mac.v1", hashlib.sha256).digest()
        self._digest_key = hmac.new(root, b"agentlab.vault.digest.v1", hashlib.sha256).digest()
        self._lock = threading.RLock()
        self._init_db()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=FULL")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS vault_secrets_meta (
                    secret_ref TEXT PRIMARY KEY,
                    tenant_id TEXT NOT NULL,
                    product_id TEXT NOT NULL,
                    provider TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    value_digest TEXT NOT NULL,
                    status TEXT NOT NULL,
                    rotated_by TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_vault_tenant ON vault_secrets_meta(tenant_id, product_id);

                CREATE TABLE IF NOT EXISTS vault_secret_envelopes (
                    secret_ref TEXT NOT NULL,
                    version INTEGER NOT NULL,
                    nonce_b64 TEXT NOT NULL,
                    ciphertext_b64 TEXT NOT NULL,
                    hmac_sha256 TEXT NOT NULL,
                    PRIMARY KEY (secret_ref, version)
                );
                """
            )

    @staticmethod
    def _keystream(enc_key: bytes, nonce: bytes, length: int) -> bytes:
        out = bytearray()
        counter = 0
        while len(out) < length:
            block = hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
            out.extend(block)
            counter += 1
        return bytes(out[:length])

    def _aad(self, *, secret_ref: str, tenant_id: str, version: int) -> bytes:
        return f"v1|{version}|{tenant_id}|{secret_ref}".encode("utf-8")

    def _encrypt(self, *, plaintext: str, secret_ref: str, tenant_id: str, version: int) -> tuple[str, str, str]:
        raw = plaintext.encode("utf-8")
        nonce = secrets.token_bytes(16)
        stream = self._keystream(self._enc_key, nonce, len(raw))
        cipher = bytes(a ^ b for a, b in zip(raw, stream))
        aad = self._aad(secret_ref=secret_ref, tenant_id=tenant_id, version=version)
        mac = hmac.new(self._mac_key, aad + nonce + cipher, hashlib.sha256).hexdigest()
        return (
            base64.b64encode(nonce).decode("ascii"),
            base64.b64encode(cipher).decode("ascii"),
            mac,
        )

    def _decrypt(
        self,
        *,
        nonce_b64: str,
        ciphertext_b64: str,
        stored_mac: str,
        secret_ref: str,
        tenant_id: str,
        version: int,
    ) -> str:
        try:
            nonce = base64.b64decode(nonce_b64.encode("ascii"))
            cipher = base64.b64decode(ciphertext_b64.encode("ascii"))
        except Exception as exc:
            raise VaultIntegrityError("corrupted vault envelope encoding") from exc

        aad = self._aad(secret_ref=secret_ref, tenant_id=tenant_id, version=version)
        expected_mac = hmac.new(self._mac_key, aad + nonce + cipher, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(expected_mac, stored_mac):
            raise VaultIntegrityError("vault envelope authentication failed (tampered or wrong master key)")

        stream = self._keystream(self._enc_key, nonce, len(cipher))
        plain = bytes(a ^ b for a, b in zip(cipher, stream))
        try:
            return plain.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise VaultIntegrityError("decrypted vault payload is not valid UTF-8") from exc

    def _value_digest(self, secret_ref: str, secret_value: str) -> str:
        digest = hmac.new(
            self._digest_key,
            f"{secret_ref}:{secret_value}".encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:32]
        return f"sha256:{digest}"

    @staticmethod
    def _row_to_meta(row: sqlite3.Row) -> VaultSecretMetadata:
        return VaultSecretMetadata(
            secret_ref=str(row["secret_ref"]),
            tenant_id=str(row["tenant_id"]),
            product_id=str(row["product_id"]),
            provider=str(row["provider"]),
            version=int(row["version"]),
            value_digest=str(row["value_digest"]),
            status=str(row["status"]),
            rotated_by=str(row["rotated_by"]),
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    def put_secret(
        self,
        *,
        secret_ref: str,
        tenant_id: str,
        product_id: str,
        provider: str,
        secret_value: str,
        rotated_by: str,
    ) -> tuple[VaultSecretMetadata, VaultSecretMetadata | None]:
        if not secret_value:
            raise VaultValidationError("secret_value must be non-empty")
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vault_secrets_meta WHERE secret_ref = ?",
                (secret_ref,),
            ).fetchone()
            previous = self._row_to_meta(row) if row is not None else None
            if previous is not None and previous.tenant_id != tenant_id:
                raise VaultValidationError("secret_ref belongs to a different tenant")
            new_version = 1 if previous is None else previous.version + 1
            created_at = now if previous is None else previous.created_at
            nonce_b64, cipher_b64, mac = self._encrypt(
                plaintext=secret_value,
                secret_ref=secret_ref,
                tenant_id=tenant_id,
                version=new_version,
            )
            value_digest = self._value_digest(secret_ref, secret_value)
            conn.execute(
                """
                INSERT INTO vault_secrets_meta (
                    secret_ref, tenant_id, product_id, provider, version,
                    value_digest, status, rotated_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
                ON CONFLICT(secret_ref) DO UPDATE SET
                    product_id = excluded.product_id,
                    provider = excluded.provider,
                    version = excluded.version,
                    value_digest = excluded.value_digest,
                    status = 'active',
                    rotated_by = excluded.rotated_by,
                    updated_at = excluded.updated_at
                """,
                (
                    secret_ref,
                    tenant_id,
                    product_id,
                    provider,
                    new_version,
                    value_digest,
                    rotated_by,
                    created_at,
                    now,
                ),
            )
            conn.execute(
                """
                INSERT INTO vault_secret_envelopes (secret_ref, version, nonce_b64, ciphertext_b64, hmac_sha256)
                VALUES (?, ?, ?, ?, ?)
                """,
                (secret_ref, new_version, nonce_b64, cipher_b64, mac),
            )
            new_meta = VaultSecretMetadata(
                secret_ref=secret_ref,
                tenant_id=tenant_id,
                product_id=product_id,
                provider=provider,
                version=new_version,
                value_digest=value_digest,
                status="active",
                rotated_by=rotated_by,
                created_at=created_at,
                updated_at=now,
            )
            return new_meta, previous

    def revoke_secret(
        self,
        *,
        secret_ref: str,
        tenant_id: str,
        rotated_by: str,
    ) -> tuple[VaultSecretMetadata, VaultSecretMetadata]:
        now = datetime.now(timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vault_secrets_meta WHERE secret_ref = ? AND tenant_id = ?",
                (secret_ref, tenant_id),
            ).fetchone()
            if row is None:
                raise SecretResolutionError("requested secret reference not found")
            previous = self._row_to_meta(row)
            conn.execute(
                """
                UPDATE vault_secrets_meta
                SET status = 'revoked', rotated_by = ?, updated_at = ?
                WHERE secret_ref = ? AND tenant_id = ?
                """,
                (rotated_by, now, secret_ref, tenant_id),
            )
            updated = VaultSecretMetadata(
                secret_ref=previous.secret_ref,
                tenant_id=previous.tenant_id,
                product_id=previous.product_id,
                provider=previous.provider,
                version=previous.version,
                value_digest=previous.value_digest,
                status="revoked",
                rotated_by=rotated_by,
                created_at=previous.created_at,
                updated_at=now,
            )
            return updated, previous

    def get_metadata(self, *, secret_ref: str, tenant_id: str) -> VaultSecretMetadata | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vault_secrets_meta WHERE secret_ref = ? AND tenant_id = ?",
                (secret_ref, tenant_id),
            ).fetchone()
        return self._row_to_meta(row) if row is not None else None

    def list_metadata(
        self,
        *,
        tenant_id: str,
        product_id: str | None = None,
    ) -> list[VaultSecretMetadata]:
        with self._lock, self._connect() as conn:
            if product_id is not None:
                rows = conn.execute(
                    """
                    SELECT * FROM vault_secrets_meta
                    WHERE tenant_id = ? AND product_id = ?
                    ORDER BY secret_ref ASC
                    """,
                    (tenant_id, product_id),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT * FROM vault_secrets_meta
                    WHERE tenant_id = ?
                    ORDER BY secret_ref ASC
                    """,
                    (tenant_id,),
                ).fetchall()
        return [self._row_to_meta(row) for row in rows]

    def resolve_raw(self, *, secret_ref: str, tenant_id: str | None = None) -> str:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM vault_secrets_meta WHERE secret_ref = ?",
                (secret_ref,),
            ).fetchone()
            if row is None:
                raise SecretResolutionError("requested secret reference not configured")
            meta = self._row_to_meta(row)
            if tenant_id is not None and meta.tenant_id != tenant_id and meta.tenant_id not in {"shared", "platform"}:
                raise SecretResolutionError("cross-tenant secret resolution denied")
            if meta.status != "active":
                raise SecretResolutionError("requested secret reference is revoked")
            env_row = conn.execute(
                """
                SELECT nonce_b64, ciphertext_b64, hmac_sha256
                FROM vault_secret_envelopes
                WHERE secret_ref = ? AND version = ?
                """,
                (secret_ref, meta.version),
            ).fetchone()
            if env_row is None:
                raise VaultIntegrityError("missing encrypted envelope for active secret version")
            return self._decrypt(
                nonce_b64=str(env_row["nonce_b64"]),
                ciphertext_b64=str(env_row["ciphertext_b64"]),
                stored_mac=str(env_row["hmac_sha256"]),
                secret_ref=secret_ref,
                tenant_id=meta.tenant_id,
                version=meta.version,
            )

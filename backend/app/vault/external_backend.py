from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import threading
import urllib.error
import urllib.parse
import urllib.request

from backend.app.connectors.secrets import SecretResolutionError
from backend.app.connectors.vault_secrets import HashiCorpVaultSecretProvider

from .models import VaultSecretMetadata, VaultValidationError


class HashiCorpVaultManagementBackend:
    """Stdlib HTTPS HashiCorp Vault KV v2 management backend (read/write/rotate/revoke)."""

    def __init__(
        self,
        *,
        vault_addr: str,
        vault_token: str,
        mount_path: str = "secret",
        value_field: str = "value",
        production_mode: bool = False,
        timeout_seconds: float = 5.0,
    ) -> None:
        self._reader = HashiCorpVaultSecretProvider(
            vault_addr=vault_addr,
            vault_token=vault_token,
            mount_path=mount_path,
            value_field=value_field,
            production_mode=production_mode,
            timeout_seconds=timeout_seconds,
        )
        self.vault_addr = self._reader.vault_addr
        self._vault_token = vault_token
        self.mount_path = self._reader.mount_path
        self.value_field = value_field
        self.timeout_seconds = timeout_seconds
        self._lock = threading.RLock()
        self._metadata_index: dict[str, VaultSecretMetadata] = {}

    def _rel_path(self, secret_ref: str) -> str:
        rel = secret_ref.removeprefix("secret://").lstrip("/")
        return urllib.parse.quote(rel, safe="/-_.~")

    def _request_json(self, method: str, url: str, payload: dict | None = None) -> dict:
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"X-Vault-Token": self._vault_token, "Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                raw = resp.read().decode("utf-8").strip()
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            raise SecretResolutionError(f"HashiCorp Vault rejected {method} (HTTP {exc.code})") from exc
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            raise SecretResolutionError("HashiCorp Vault management endpoint unreachable") from exc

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
        encoded = self._rel_path(secret_ref)
        url = f"{self.vault_addr}/v1/{self.mount_path}/data/{encoded}"
        now = datetime.now(timezone.utc).isoformat()
        with self._lock:
            previous = self._metadata_index.get(secret_ref)
            if previous is not None and previous.tenant_id != tenant_id:
                raise VaultValidationError("secret_ref belongs to a different tenant")
            body = self._request_json(
                "POST",
                url,
                {
                    "data": {
                        self.value_field: secret_value,
                        "_tenant_id": tenant_id,
                        "_product_id": product_id,
                        "_provider": provider,
                        "_rotated_by": rotated_by,
                    }
                },
            )
            kv_version = int((body.get("data") or {}).get("version", 1 if previous is None else previous.version + 1))
            digest = f"sha256:{hashlib.sha256(f'{secret_ref}:{secret_value}'.encode('utf-8')).hexdigest()[:32]}"
            meta = VaultSecretMetadata(
                secret_ref=secret_ref,
                tenant_id=tenant_id,
                product_id=product_id,
                provider=provider,
                version=kv_version,
                value_digest=digest,
                status="active",
                rotated_by=rotated_by,
                created_at=now if previous is None else previous.created_at,
                updated_at=now,
            )
            self._metadata_index[secret_ref] = meta
            return meta, previous

    def revoke_secret(
        self,
        *,
        secret_ref: str,
        tenant_id: str,
        rotated_by: str,
    ) -> tuple[VaultSecretMetadata, VaultSecretMetadata]:
        encoded = self._rel_path(secret_ref)
        url = f"{self.vault_addr}/v1/{self.mount_path}/metadata/{encoded}"
        now = datetime.now(timezone.utc).isoformat()
        with self._lock:
            previous = self._metadata_index.get(secret_ref)
            if previous is None or previous.tenant_id != tenant_id:
                raise SecretResolutionError("requested secret reference not found")
            self._request_json("DELETE", url)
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
            self._metadata_index[secret_ref] = updated
            return updated, previous

    def get_metadata(self, *, secret_ref: str, tenant_id: str) -> VaultSecretMetadata | None:
        with self._lock:
            meta = self._metadata_index.get(secret_ref)
            if meta is None or meta.tenant_id != tenant_id:
                return None
            return meta

    def list_metadata(
        self,
        *,
        tenant_id: str,
        product_id: str | None = None,
    ) -> list[VaultSecretMetadata]:
        with self._lock:
            items = [
                m
                for m in self._metadata_index.values()
                if m.tenant_id == tenant_id and (product_id is None or m.product_id == product_id)
            ]
        return sorted(items, key=lambda m: m.secret_ref)

    def resolve_raw(self, *, secret_ref: str, tenant_id: str | None = None) -> str:
        with self._lock:
            meta = self._metadata_index.get(secret_ref)
            if meta is not None and meta.status != "active":
                raise SecretResolutionError("requested secret reference is revoked")
        return self._reader.resolve(secret_ref, tenant_id=tenant_id)

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from pathlib import Path
import threading
import time
from typing import Any, Callable
import urllib.error
import urllib.parse
import urllib.request

from .ports import SecretProviderPort
from .secrets import SecretResolutionError, _validate_secret_ref


class HashiCorpVaultSecretProvider:
    """Zero-dependency stdlib HTTPS HashiCorp Vault KV v2 SecretProviderPort (FR-009, FR-012)."""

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
        clean_addr = vault_addr.rstrip("/")
        parsed = urllib.parse.urlsplit(clean_addr)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"invalid vault_addr: {vault_addr!r}")
        if production_mode and parsed.scheme != "https":
            raise ValueError("production_mode requires HTTPS (TLS) for Vault secret manager (FR-012)")
        if not vault_token.strip():
            raise ValueError("vault_token must be non-empty")
        self.vault_addr = clean_addr
        self._vault_token = vault_token
        self.mount_path = mount_path.strip("/") or "secret"
        self.value_field = value_field
        self.production_mode = production_mode
        self.timeout_seconds = timeout_seconds

    def resolve(self, secret_ref: str, *, tenant_id: str | None = None) -> str:
        _validate_secret_ref(secret_ref, tenant_id=tenant_id)
        rel_path = secret_ref.removeprefix("secret://").lstrip("/")
        encoded_path = urllib.parse.quote(rel_path, safe="/-_.~")
        url = f"{self.vault_addr}/v1/{self.mount_path}/data/{encoded_path}"
        req = urllib.request.Request(
            url,
            headers={"X-Vault-Token": self._vault_token, "Accept": "application/json"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                body = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise SecretResolutionError(f"external secret manager rejected request (HTTP {exc.code})") from exc
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            raise SecretResolutionError("external secret manager is unreachable") from exc

        data_node = (body.get("data") or {}).get("data") if isinstance(body, dict) else None
        if not isinstance(data_node, dict):
            raise SecretResolutionError("external secret payload format invalid")
        secret_val = data_node.get(self.value_field)
        if not isinstance(secret_val, str) or not secret_val:
            raise SecretResolutionError("external secret value missing or empty")
        return secret_val


class EncryptedFileSecretProvider:
    """HMAC-authenticated encrypted local-dev file SecretProviderPort (zero third-party dependencies)."""

    def __init__(self, *, file_path: str | Path, master_key: str) -> None:
        if not master_key or len(master_key) < 16:
            raise ValueError("master_key must be at least 16 characters")
        self.file_path = Path(file_path)
        self._master_key = master_key.encode("utf-8")
        self._lock = threading.RLock()

    @staticmethod
    def _keystream(key: bytes, nonce: bytes, length: int) -> bytes:
        out = bytearray()
        counter = 0
        while len(out) < length:
            block = hmac.new(key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
            out.extend(block)
            counter += 1
        return bytes(out[:length])

    def write_secrets(self, secrets_map: dict[str, str], *, nonce: bytes | None = None) -> None:
        for ref, val in secrets_map.items():
            _validate_secret_ref(ref)
            if not val:
                raise SecretResolutionError("cannot store empty secret value")
        raw_plain = json.dumps(secrets_map, sort_keys=True, separators=(",", ":")).encode("utf-8")
        use_nonce = nonce if nonce is not None else hashlib.sha256(str(time.time_ns()).encode("ascii")).digest()[:16]
        stream = self._keystream(self._master_key, use_nonce, len(raw_plain))
        cipher = bytes(a ^ b for a, b in zip(raw_plain, stream))
        mac = hmac.new(self._master_key, use_nonce + cipher, hashlib.sha256).hexdigest()
        envelope = {
            "version": 1,
            "nonce_b64": base64.b64encode(use_nonce).decode("ascii"),
            "ciphertext_b64": base64.b64encode(cipher).decode("ascii"),
            "hmac_sha256": mac,
        }
        with self._lock:
            self.file_path.parent.mkdir(parents=True, exist_ok=True)
            self.file_path.write_text(json.dumps(envelope, indent=2), encoding="utf-8")

    def _load_map(self) -> dict[str, str]:
        if not self.file_path.exists():
            raise SecretResolutionError("encrypted secret file not found")
        try:
            env = json.loads(self.file_path.read_text(encoding="utf-8"))
            nonce = base64.b64decode(str(env["nonce_b64"]))
            cipher = base64.b64decode(str(env["ciphertext_b64"]))
            expected_mac = hmac.new(self._master_key, nonce + cipher, hashlib.sha256).hexdigest()
            if not hmac.compare_digest(expected_mac, str(env["hmac_sha256"])):
                raise SecretResolutionError("encrypted secret file authentication failed")
            stream = self._keystream(self._master_key, nonce, len(cipher))
            plain = bytes(a ^ b for a, b in zip(cipher, stream))
            parsed = json.loads(plain.decode("utf-8"))
            if not isinstance(parsed, dict):
                raise SecretResolutionError("encrypted secret map invalid")
            return {str(k): str(v) for k, v in parsed.items()}
        except SecretResolutionError:
            raise
        except Exception as exc:
            raise SecretResolutionError("failed to decrypt local secret file") from exc

    def resolve(self, secret_ref: str, *, tenant_id: str | None = None) -> str:
        _validate_secret_ref(secret_ref, tenant_id=tenant_id)
        with self._lock:
            data = self._load_map()
        if secret_ref not in data:
            raise SecretResolutionError("requested secret reference not configured")
        return data[secret_ref]


class CachedSecretProvider:
    """In-memory TTL cache wrapper over `SecretProviderPort` with explicit zero-restart invalidation (FR-009, SC-005)."""

    def __init__(
        self,
        *,
        backend: SecretProviderPort,
        ttl_seconds: float = 30.0,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if ttl_seconds <= 0:
            raise ValueError("ttl_seconds must be > 0")
        self.backend = backend
        self.ttl_seconds = float(ttl_seconds)
        self._clock = clock or time.monotonic
        self._lock = threading.RLock()
        self._cache: dict[str, tuple[str, float]] = {}
        self.backend_resolve_count: int = 0

    def resolve(self, secret_ref: str, *, tenant_id: str | None = None) -> str:
        _validate_secret_ref(secret_ref, tenant_id=tenant_id)
        now = float(self._clock())
        with self._lock:
            entry = self._cache.get(secret_ref)
            if entry is not None and entry[1] > now:
                return entry[0]
        try:
            val = self.backend.resolve(secret_ref, tenant_id=tenant_id)
        except TypeError:
            val = self.backend.resolve(secret_ref)
        with self._lock:
            self.backend_resolve_count += 1
            self._cache[secret_ref] = (val, now + self.ttl_seconds)
        return val

    def invalidate(self, secret_ref: str) -> int:
        with self._lock:
            return 1 if self._cache.pop(secret_ref, None) is not None else 0

    def invalidate_tenant(self, tenant_id: str) -> int:
        prefix = f"secret://{tenant_id.strip()}/"
        with self._lock:
            keys = [k for k in self._cache if k.startswith(prefix)]
            for k in keys:
                del self._cache[k]
            return len(keys)

    def invalidate_all(self) -> int:
        with self._lock:
            n = len(self._cache)
            self._cache.clear()
            return n

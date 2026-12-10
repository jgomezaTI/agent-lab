from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

ALLOWED_VAULT_PROVIDERS = frozenset(
    {"github", "moodle", "litellm", "dev_server", "slack", "siem", "generic"}
)
ALLOWED_VAULT_STATUSES = frozenset({"active", "revoked"})
ADMIN_VAULT_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})


class VaultError(RuntimeError):
    """Base error for Vault operations (never includes plaintext secret values)."""


class VaultMasterKeyError(VaultError):
    """Raised fail-closed when the Vault master key is missing or below minimum entropy length."""


class VaultPermissionError(PermissionError, VaultError):
    """Raised when an actor lacks RBAC permission or attempts cross-tenant Vault access."""


class VaultValidationError(ValueError, VaultError):
    """Raised when a secret reference, provider, or payload fails validation."""


class VaultIntegrityError(VaultError):
    """Raised when ciphertext HMAC verification fails (tampering or wrong master key)."""


@dataclass(frozen=True)
class VaultActorContext:
    actor_id: str
    tenant_id: str
    role: str
    trace_id: str
    product_id: str = "*"


@dataclass(frozen=True)
class VaultSecretMetadata:
    """Write-only non-sensitive Vault metadata projection (plaintext NEVER stored here)."""

    secret_ref: str
    tenant_id: str
    product_id: str
    provider: str
    version: int
    value_digest: str
    status: str
    rotated_by: str
    created_at: str
    updated_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

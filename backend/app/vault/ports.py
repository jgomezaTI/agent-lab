from __future__ import annotations

from typing import Protocol

from .models import VaultSecretMetadata


class SecretVaultBackendPort(Protocol):
    """Storage backend protocol for encrypted secret persistence and resolution."""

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
        """Store or rotate a secret; returns `(new_metadata, previous_metadata)`."""
        ...

    def revoke_secret(
        self,
        *,
        secret_ref: str,
        tenant_id: str,
        rotated_by: str,
    ) -> tuple[VaultSecretMetadata, VaultSecretMetadata]:
        """Revoke an active secret; returns `(new_metadata, previous_metadata)`."""
        ...

    def get_metadata(self, *, secret_ref: str, tenant_id: str) -> VaultSecretMetadata | None:
        """Return non-sensitive metadata for a secret belonging to `tenant_id`, or `None`."""
        ...

    def list_metadata(
        self,
        *,
        tenant_id: str,
        product_id: str | None = None,
    ) -> list[VaultSecretMetadata]:
        """List non-sensitive metadata records belonging strictly to `tenant_id`."""
        ...

    def resolve_raw(self, *, secret_ref: str, tenant_id: str | None = None) -> str:
        """Resolve plaintext secret value strictly for internal server-side consumption."""
        ...

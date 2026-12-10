from __future__ import annotations

import re
import threading
import time
from typing import Callable

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.connectors.secrets import SecretResolutionError

from .models import (
    ADMIN_VAULT_ROLES,
    ALLOWED_VAULT_PROVIDERS,
    VaultActorContext,
    VaultPermissionError,
    VaultSecretMetadata,
    VaultValidationError,
)
from .ports import SecretVaultBackendPort

TENANT_SECRET_REF_RE = re.compile(r"^secret://([A-Za-z0-9._-]+)/([A-Za-z0-9._/-]+)$")


class SecretVaultService:
    """Unified SecretProviderPort + write-only governed Vault management service (FR-003, FR-006, FR-007).

    Raw secret values are ONLY returned by internal `resolve(...)`; every administrative method returns
    strictly non-sensitive `VaultSecretMetadata`.
    """

    def __init__(
        self,
        *,
        backend: SecretVaultBackendPort,
        audit_store: SqliteStructuredAuditStore,
        cache_ttl_seconds: float = 30.0,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if cache_ttl_seconds <= 0:
            raise ValueError("cache_ttl_seconds must be > 0")
        self.backend = backend
        self.audit_store = audit_store
        self.cache_ttl_seconds = float(cache_ttl_seconds)
        self._clock = clock or time.monotonic
        self._lock = threading.RLock()
        self._cache: dict[str, tuple[str, float]] = {}

    @staticmethod
    def _validate_namespaced_ref(secret_ref: str) -> tuple[str, str]:
        clean = str(secret_ref).strip()
        match = TENANT_SECRET_REF_RE.match(clean)
        if not match:
            raise VaultValidationError(
                "invalid secret_ref; expected tenant-namespaced secret://<tenant_id>/<name>"
            )
        namespace, rest = match.group(1), match.group(2)
        if any(seg in {".", "..", ""} for seg in rest.split("/")):
            raise VaultValidationError("secret_ref contains forbidden path traversal segments")
        return clean, namespace

    def _authorize_admin(
        self,
        actor: VaultActorContext,
        *,
        target_tenant_id: str,
        action: str,
        secret_ref: str,
        product_id: str = "*",
    ) -> None:
        if actor.role not in ADMIN_VAULT_ROLES or actor.tenant_id != target_tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action=action,
                resource_type="vault_secret",
                resource_id=secret_ref,
                outcome="denied",
                metadata={"reason": "vault_rbac_or_tenant_denied"},
            )
            # Uniform denial message prevents confirming secret existence across tenants
            raise VaultPermissionError("vault operation denied")

    def invalidate(self, secret_ref: str | None = None) -> None:
        with self._lock:
            if secret_ref is None:
                self._cache.clear()
            else:
                self._cache.pop(secret_ref, None)

    def put_secret(
        self,
        actor: VaultActorContext,
        *,
        secret_ref: str,
        tenant_id: str,
        product_id: str,
        provider: str,
        secret_value: str,
    ) -> VaultSecretMetadata:
        clean_ref, namespace = self._validate_namespaced_ref(secret_ref)
        clean_provider = str(provider).strip().lower()
        if clean_provider not in ALLOWED_VAULT_PROVIDERS:
            raise VaultValidationError(f"unsupported vault provider: {provider!r}")
        if not secret_value or not isinstance(secret_value, str):
            raise VaultValidationError("secret_value must be a non-empty string")
        clean_product = str(product_id).strip() or "*"

        self._authorize_admin(
            actor,
            target_tenant_id=tenant_id,
            action="vault.secret_write",
            secret_ref=clean_ref,
            product_id=clean_product,
        )
        if namespace != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=clean_product,
                action="vault.secret_write",
                resource_type="vault_secret",
                resource_id=clean_ref,
                outcome="denied",
                metadata={"reason": "secret_ref_namespace_mismatch"},
            )
            raise VaultPermissionError("vault operation denied")

        new_meta, prev_meta = self.backend.put_secret(
            secret_ref=clean_ref,
            tenant_id=tenant_id,
            product_id=clean_product,
            provider=clean_provider,
            secret_value=secret_value,
            rotated_by=actor.actor_id,
        )
        self.invalidate(clean_ref)

        action = "vault.secret_rotate" if prev_meta is not None else "vault.secret_write"
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=clean_product,
            action=action,
            resource_type="vault_secret",
            resource_id=clean_ref,
            outcome="allowed",
            before_state=prev_meta.to_dict() if prev_meta is not None else None,
            after_state=new_meta.to_dict(),
            metadata={"provider": clean_provider, "version": new_meta.version},
        )
        return new_meta

    def rotate_secret(
        self,
        actor: VaultActorContext,
        *,
        secret_ref: str,
        tenant_id: str,
        secret_value: str,
    ) -> VaultSecretMetadata:
        clean_ref, namespace = self._validate_namespaced_ref(secret_ref)
        self._authorize_admin(
            actor,
            target_tenant_id=tenant_id,
            action="vault.secret_rotate",
            secret_ref=clean_ref,
        )
        if namespace != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=actor.product_id,
                action="vault.secret_rotate",
                resource_type="vault_secret",
                resource_id=clean_ref,
                outcome="denied",
                metadata={"reason": "secret_ref_namespace_mismatch"},
            )
            raise VaultPermissionError("vault operation denied")
        existing = self.backend.get_metadata(secret_ref=clean_ref, tenant_id=tenant_id)
        if existing is None:
            raise VaultValidationError("cannot rotate non-existent secret reference")
        return self.put_secret(
            actor,
            secret_ref=clean_ref,
            tenant_id=tenant_id,
            product_id=existing.product_id,
            provider=existing.provider,
            secret_value=secret_value,
        )

    def revoke_secret(
        self,
        actor: VaultActorContext,
        *,
        secret_ref: str,
        tenant_id: str,
    ) -> VaultSecretMetadata:
        clean_ref, namespace = self._validate_namespaced_ref(secret_ref)
        self._authorize_admin(
            actor,
            target_tenant_id=tenant_id,
            action="vault.secret_revoke",
            secret_ref=clean_ref,
        )
        if namespace != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=actor.product_id,
                action="vault.secret_revoke",
                resource_type="vault_secret",
                resource_id=clean_ref,
                outcome="denied",
                metadata={"reason": "secret_ref_namespace_mismatch"},
            )
            raise VaultPermissionError("vault operation denied")

        updated, prev_meta = self.backend.revoke_secret(
            secret_ref=clean_ref,
            tenant_id=tenant_id,
            rotated_by=actor.actor_id,
        )
        self.invalidate(clean_ref)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=updated.product_id,
            action="vault.secret_revoke",
            resource_type="vault_secret",
            resource_id=clean_ref,
            outcome="allowed",
            before_state=prev_meta.to_dict(),
            after_state=updated.to_dict(),
        )
        return updated

    def get_metadata(
        self,
        actor: VaultActorContext,
        *,
        secret_ref: str,
        tenant_id: str,
    ) -> VaultSecretMetadata | None:
        clean_ref, namespace = self._validate_namespaced_ref(secret_ref)
        self._authorize_admin(
            actor,
            target_tenant_id=tenant_id,
            action="vault.metadata_read",
            secret_ref=clean_ref,
        )
        if namespace != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id="*",
                action="vault.metadata_read",
                resource_type="vault_secret",
                resource_id=clean_ref,
                outcome="denied",
                metadata={"reason": "cross_tenant_ref_denied"},
            )
            raise VaultPermissionError("vault operation denied")
        return self.backend.get_metadata(secret_ref=clean_ref, tenant_id=tenant_id)

    def list_metadata(
        self,
        actor: VaultActorContext,
        *,
        tenant_id: str,
        product_id: str | None = None,
    ) -> list[VaultSecretMetadata]:
        self._authorize_admin(
            actor,
            target_tenant_id=tenant_id,
            action="vault.metadata_list",
            secret_ref="*",
            product_id=product_id or "*",
        )
        return self.backend.list_metadata(tenant_id=tenant_id, product_id=product_id)

    # --- SecretProviderPort implementation (internal runtime/server resolution only) ---

    def resolve(self, secret_ref: str, *, tenant_id: str | None = None) -> str:
        clean_ref, namespace = self._validate_namespaced_ref(secret_ref)
        if tenant_id is not None and namespace != tenant_id and namespace not in {"shared", "platform"}:
            raise SecretResolutionError("cross-tenant secret resolution denied")

        now = self._clock()
        with self._lock:
            cached = self._cache.get(clean_ref)
            if cached is not None and cached[1] > now:
                return cached[0]

        value = self.backend.resolve_raw(secret_ref=clean_ref, tenant_id=tenant_id)
        with self._lock:
            self._cache[clean_ref] = (value, self._clock() + self.cache_ttl_seconds)
        return value

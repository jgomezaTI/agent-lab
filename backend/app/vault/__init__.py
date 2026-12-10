from .external_backend import HashiCorpVaultManagementBackend
from .models import (
    ADMIN_VAULT_ROLES,
    ALLOWED_VAULT_PROVIDERS,
    VaultActorContext,
    VaultError,
    VaultIntegrityError,
    VaultMasterKeyError,
    VaultPermissionError,
    VaultSecretMetadata,
    VaultValidationError,
)
from .ports import SecretVaultBackendPort
from .service import SecretVaultService
from .sqlite_backend import EncryptedSqliteVaultBackend

# Backward-compatible alias referenced in spec 009
EncryptedLocalVaultBackend = EncryptedSqliteVaultBackend

__all__ = [
    "ADMIN_VAULT_ROLES",
    "ALLOWED_VAULT_PROVIDERS",
    "EncryptedLocalVaultBackend",
    "EncryptedSqliteVaultBackend",
    "HashiCorpVaultManagementBackend",
    "SecretVaultBackendPort",
    "SecretVaultService",
    "VaultActorContext",
    "VaultError",
    "VaultIntegrityError",
    "VaultMasterKeyError",
    "VaultPermissionError",
    "VaultSecretMetadata",
    "VaultValidationError",
]

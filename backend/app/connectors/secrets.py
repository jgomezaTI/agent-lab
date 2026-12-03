from __future__ import annotations

import os
import re
from typing import Mapping

from .models import OperationalConnectorBinding
from .ports import SecretProviderPort

_SECRET_REF_RE = re.compile(r"^secret://[A-Za-z0-9._/-]+$")


class SecretResolutionError(RuntimeError):
    """Raised when an external connector secret reference cannot be resolved safely."""


def _validate_secret_ref(secret_ref: str) -> str:
    if not secret_ref or not _SECRET_REF_RE.match(secret_ref):
        raise SecretResolutionError("invalid secret reference format; expected secret://<path>")
    return secret_ref


class InMemorySecretProvider:
    """In-memory external secret provider for offline tests and local development."""

    def __init__(self, secrets: Mapping[str, str] | None = None) -> None:
        self._secrets: dict[str, str] = {}
        if secrets:
            for ref, value in secrets.items():
                self.set_secret(ref, value)

    def set_secret(self, secret_ref: str, value: str) -> None:
        _validate_secret_ref(secret_ref)
        if not value:
            raise SecretResolutionError(f"secret value cannot be empty for {secret_ref}")
        self._secrets[secret_ref] = value

    def resolve(self, secret_ref: str) -> str:
        _validate_secret_ref(secret_ref)
        if secret_ref not in self._secrets:
            raise SecretResolutionError(f"connector secret reference not configured: {secret_ref}")
        return self._secrets[secret_ref]


class EnvSecretProvider:
    """Environment-backed secret provider mapping `secret://a/b` -> `AGENTLAB_SECRET_A_B`."""

    def __init__(self, *, prefix: str = "AGENTLAB_SECRET_", env: Mapping[str, str] | None = None) -> None:
        self.prefix = prefix
        self._env = env

    def _env_key(self, secret_ref: str) -> str:
        _validate_secret_ref(secret_ref)
        path = secret_ref.removeprefix("secret://")
        normalized = re.sub(r"[^A-Za-z0-9]+", "_", path).strip("_").upper()
        return f"{self.prefix}{normalized}"

    def resolve(self, secret_ref: str) -> str:
        env_key = self._env_key(secret_ref)
        source = self._env if self._env is not None else os.environ
        value = source.get(env_key, "")
        if not value:
            raise SecretResolutionError(f"missing environment secret for reference {secret_ref} ({env_key})")
        return value


def build_connector_auth_headers(
    binding: OperationalConnectorBinding,
    secret_provider: SecretProviderPort,
) -> dict[str, str]:
    """Resolve isolated customer connector credentials strictly via `SecretProviderPort`.

    Never accepts or forwards caller JWT/Bearer tokens (FR-005).
    """
    secret_value = secret_provider.resolve(binding.secret_ref)
    header_value = f"{binding.auth_scheme} {secret_value}".strip() if binding.auth_scheme else secret_value
    return {binding.auth_header_name: header_value}

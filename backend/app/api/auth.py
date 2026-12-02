from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping

from backend.app.orchestration.models import ENVIRONMENTS
from backend.app.storage.sqlite_store import FourEyesViolationError

VALID_ROLES = frozenset({"requester", "approver", "auditor"})
FOUR_EYES_ENVIRONMENTS = frozenset({"staging", "production"})
SELF_APPROVAL_ALLOWED_ENVIRONMENTS = frozenset({"local", "sandbox"})


class AuthenticationError(PermissionError):
    """Raised when caller credentials are missing or invalid (HTTP 401)."""


class AuthorizationError(PermissionError):
    """Raised when an authenticated caller lacks required role or customer/product scope (HTTP 403)."""


@dataclass(frozen=True)
class AuthenticatedActor:
    """Authenticated control-plane principal with explicit roles and tenant/product scopes."""

    actor_id: str
    roles: frozenset[str]
    customer_ids: frozenset[str]
    product_ids: frozenset[str]

    def __post_init__(self) -> None:
        if not self.actor_id or not self.actor_id.strip():
            raise ValueError("actor_id must be non-empty")
        invalid_roles = set(self.roles) - set(VALID_ROLES)
        if invalid_roles:
            raise ValueError(f"unsupported roles: {sorted(invalid_roles)}")

    def has_any_role(self, allowed_roles: set[str] | frozenset[str]) -> bool:
        return bool(self.roles.intersection(allowed_roles))

    def can_access_scope(self, *, customer_id: str, product_id: str) -> bool:
        return customer_id in self.customer_ids and product_id in self.product_ids


def requires_four_eyes(environment: str) -> bool:
    """Return True for staging/production (mandatory approver != requester); False for local/sandbox."""
    if environment not in ENVIRONMENTS:
        raise ValueError(f"unsupported environment: {environment!r}")
    return environment in FOUR_EYES_ENVIRONMENTS


def authorize_role(actor: AuthenticatedActor, allowed_roles: set[str] | frozenset[str]) -> None:
    if not actor.has_any_role(allowed_roles):
        raise AuthorizationError(
            f"actor '{actor.actor_id}' lacks required role (required one of {sorted(allowed_roles)})"
        )


def authorize_scope(actor: AuthenticatedActor, *, customer_id: str, product_id: str) -> None:
    if not actor.can_access_scope(customer_id=customer_id, product_id=product_id):
        raise AuthorizationError(
            f"actor '{actor.actor_id}' is not authorized for scope ({customer_id!r}, {product_id!r})"
        )


def authorize_approval_action(
    actor: AuthenticatedActor,
    *,
    customer_id: str,
    product_id: str,
    environment: str,
    requested_by: str,
) -> bool:
    """Enforce approver role, tenant scope, and environment-aware four-eyes separation.

    Returns whether four-eyes enforcement is active for the target environment.
    """
    authorize_role(actor, {"approver"})
    authorize_scope(actor, customer_id=customer_id, product_id=product_id)
    enforce_four_eyes = requires_four_eyes(environment)
    if enforce_four_eyes and actor.actor_id == requested_by:
        raise FourEyesViolationError(
            f"four-eyes separation violated: requester '{requested_by}' cannot self-approve in '{environment}'"
        )
    return enforce_four_eyes


class StaticTokenAuthenticator:
    """Bearer-token authenticator resolving HTTP Authorization headers to `AuthenticatedActor`."""

    def __init__(self, tokens: Mapping[str, AuthenticatedActor]) -> None:
        self._tokens = dict(tokens)

    def authenticate_headers(self, headers: Mapping[str, str]) -> AuthenticatedActor:
        auth_value = ""
        for key, value in headers.items():
            if key.lower() == "authorization":
                auth_value = value.strip()
                break
        if not auth_value:
            raise AuthenticationError("missing Authorization header")
        prefix = "bearer "
        if not auth_value.lower().startswith(prefix):
            raise AuthenticationError("Authorization header must use Bearer token scheme")
        token = auth_value[len(prefix) :].strip()
        actor = self._tokens.get(token)
        if actor is None:
            raise AuthenticationError("invalid or unknown bearer token")
        return actor

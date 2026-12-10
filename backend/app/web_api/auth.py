from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import secrets
from typing import Any, Callable, Iterable

from fastapi import HTTPException, Request, Response

from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.mcp.oidc import JwksCache, OidcIssuerConfig, OidcJwksTokenVerifier
from backend.app.repo_registry.models import RepoActorContext
from backend.app.vault.models import VaultActorContext
from backend.app.vault.service import SecretVaultService

from .config import LocalUserAccount, WebApiConfig, verify_local_password


ROLE_RANK: dict[str, int] = {
    "end_user": 1,
    "auditor": 2,
    "operator": 3,
    "customer_admin": 4,
    "approver": 5,
    "platform_admin": 6,
}

MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def new_trace_id(request: Request | None = None) -> str:
    if request is not None:
        header_trace = request.headers.get("X-Trace-Id", "").strip()
        if header_trace and len(header_trace) >= 4 and len(header_trace) <= 64:
            return header_trace
    return f"trc_web_{secrets.token_hex(8)}"


@dataclass(frozen=True)
class WebSessionContext:
    actor_id: str
    email: str
    roles: tuple[str, ...]
    tenant_ids: tuple[str, ...]
    product_ids: tuple[str, ...]
    csrf_token: str
    auth_method: str
    expires_at: str

    @property
    def primary_role(self) -> str:
        return max(self.roles, key=lambda r: ROLE_RANK.get(r, 0)) if self.roles else "end_user"

    def has_any_role(self, allowed: Iterable[str]) -> bool:
        allowed_set = set(allowed)
        return any(role in allowed_set for role in self.roles)

    def can_access_tenant(self, tenant_id: str) -> bool:
        return "*" in self.tenant_ids or tenant_id in self.tenant_ids

    def to_projection(self) -> dict[str, Any]:
        return {
            "actor_id": self.actor_id,
            "email": self.email,
            "roles": list(self.roles),
            "tenant_ids": list(self.tenant_ids),
            "product_ids": list(self.product_ids),
            "csrf_token": self.csrf_token,
            "auth_method": self.auth_method,
            "expires_at": self.expires_at,
        }

    def to_repo_actor(self, *, tenant_id: str, trace_id: str) -> RepoActorContext:
        return RepoActorContext(
            actor_id=self.actor_id,
            role=self.primary_role,
            tenant_id=tenant_id,
            trace_id=trace_id,
        )

    def to_vault_actor(self, *, tenant_id: str, trace_id: str) -> VaultActorContext:
        return VaultActorContext(
            actor_id=self.actor_id,
            role=self.primary_role,
            tenant_id=tenant_id,
            trace_id=trace_id,
        )


class WebSessionManager:
    """Authenticates OIDC JWTs, HMAC-SHA256 signed HttpOnly cookies, and masclientadmin widget proxy calls."""

    def __init__(
        self,
        *,
        config: WebApiConfig,
        audit_store: SqliteStructuredAuditStore,
        vault_service: SecretVaultService,
        oidc_verifier: OidcJwksTokenVerifier | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.config = config
        self.audit_store = audit_store
        self.vault_service = vault_service
        self._clock = clock or (lambda: datetime.now(timezone.utc))
        self._users_by_email: dict[str, LocalUserAccount] = {
            u.email.lower(): u for u in config.local_users
        }
        default_issuer = "https://auth.agentlab.local"
        self.oidc_verifier = oidc_verifier or OidcJwksTokenVerifier(
            expected_audience=config.oidc_audience,
            jwks_cache=JwksCache(
                issuers={
                    default_issuer: OidcIssuerConfig(
                        issuer=default_issuer,
                        jwks_uri=f"{default_issuer}/.well-known/jwks.json",
                    )
                },
                production_mode=config.production_mode,
            ),
            production_mode=config.production_mode,
            dev_hs256_secrets=config.oidc_dev_hs256_secrets or {default_issuer: config.session_secret},
        )

    def _sign_payload(self, payload_b64: str) -> str:
        return hmac.new(
            self.config.session_secret.encode("utf-8"),
            payload_b64.encode("ascii"),
            hashlib.sha256,
        ).hexdigest()

    def encode_session_cookie(self, session: WebSessionContext) -> str:
        raw = json.dumps(session.to_projection(), sort_keys=True, separators=(",", ":")).encode("utf-8")
        b64 = base64.urlsafe_b64encode(raw).decode("ascii")
        sig = self._sign_payload(b64)
        return f"{b64}.{sig}"

    def decode_session_cookie(self, token: str) -> WebSessionContext | None:
        parts = token.split(".")
        if len(parts) != 2:
            return None
        b64, sig = parts
        expected = self._sign_payload(b64)
        if not hmac.compare_digest(expected, sig):
            return None
        try:
            data = json.loads(base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8"))
            exp = datetime.fromisoformat(str(data["expires_at"]))
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if self._clock() >= exp:
                return None
            return WebSessionContext(
                actor_id=str(data["actor_id"]),
                email=str(data["email"]),
                roles=tuple(str(r) for r in data["roles"]),
                tenant_ids=tuple(str(t) for t in data["tenant_ids"]),
                product_ids=tuple(str(p) for p in data["product_ids"]),
                csrf_token=str(data["csrf_token"]),
                auth_method="signed_cookie",
                expires_at=str(data["expires_at"]),
            )
        except Exception:
            return None

    def authenticate_local(self, *, email: str, password: str, trace_id: str) -> WebSessionContext:
        if not self.config.allow_local_login:
            self.audit_store.emit(
                trace_id=trace_id,
                actor_id="anonymous",
                role="end_user",
                tenant_id="system",
                product_id="web_console",
                action="web.auth.login",
                resource_type="web_session",
                resource_id=email.lower(),
                outcome="denied",
                metadata={"reason": "local_login_disabled_in_production"},
            )
            raise HTTPException(status_code=403, detail="Local password login is disabled in production mode")

        account = self._users_by_email.get(email.strip().lower())
        if account is None or not verify_local_password(password, account.password_hash):
            self.audit_store.emit(
                trace_id=trace_id,
                actor_id=account.actor_id if account else "anonymous",
                role=account.roles[0] if account else "end_user",
                tenant_id=account.tenant_ids[0] if account else "system",
                product_id="web_console",
                action="web.auth.login",
                resource_type="web_session",
                resource_id=email.strip().lower(),
                outcome="denied",
                metadata={"reason": "invalid_credentials"},
            )
            raise HTTPException(status_code=401, detail="Invalid credentials")

        expires_at = (self._clock() + timedelta(seconds=self.config.session_ttl_seconds)).isoformat()
        session = WebSessionContext(
            actor_id=account.actor_id,
            email=account.email,
            roles=account.roles,
            tenant_ids=account.tenant_ids,
            product_ids=account.product_ids,
            csrf_token=secrets.token_hex(24),
            auth_method="signed_cookie",
            expires_at=expires_at,
        )
        self.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=session.tenant_ids[0],
            product_id="web_console",
            action="web.auth.login",
            resource_type="web_session",
            resource_id=session.actor_id,
            outcome="success",
            metadata={"auth_method": "signed_cookie"},
        )
        return session

    def set_session_cookie(self, response: Response, session: WebSessionContext) -> None:
        cookie_val = self.encode_session_cookie(session)
        response.set_cookie(
            key=self.config.cookie_name,
            value=cookie_val,
            httponly=True,
            secure=self.config.production_mode,
            samesite="lax",
            max_age=self.config.session_ttl_seconds,
            path="/",
        )

    def clear_session_cookie(self, response: Response) -> None:
        response.delete_cookie(key=self.config.cookie_name, path="/")

    def resolve_request_session(
        self,
        request: Request,
        *,
        allow_widget_proxy: bool = False,
        trace_id: str = "",
    ) -> WebSessionContext:
        # 1. OIDC Bearer JWT (no CSRF required for stateless Bearer auth)
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            try:
                runtime_ctx = self.oidc_verifier.verify_headers(
                    {"Authorization": auth_header},
                    trace_id=trace_id or new_trace_id(request),
                )
            except Exception as exc:
                raise HTTPException(status_code=401, detail="Invalid or expired OIDC bearer token") from exc
            roles = tuple(r for r in runtime_ctx.roles if r in ROLE_RANK) or ("end_user",)
            exp = (self._clock() + timedelta(seconds=self.config.session_ttl_seconds)).isoformat()
            return WebSessionContext(
                actor_id=runtime_ctx.actor_id,
                email=f"{runtime_ctx.actor_id}@oidc.local",
                roles=roles,
                tenant_ids=(runtime_ctx.customer_id,),
                product_ids=(runtime_ctx.product_id or "*",),
                csrf_token=secrets.token_hex(16),
                auth_method="oidc_jwt",
                expires_at=exp,
            )

        # 2. Optional masclientadmin widget proxy auth (Vault-backed secret, server-side role cap)
        widget_secret_hdr = request.headers.get("X-AgentLab-Widget-Secret")
        if allow_widget_proxy and widget_secret_hdr is not None:
            tenant_hdr = request.headers.get("X-AgentLab-Tenant-Id", "").strip()
            product_hdr = request.headers.get("X-AgentLab-Product-Id", "masclientadmin").strip()
            actor_hdr = request.headers.get("X-AgentLab-Widget-User", "widget_user").strip() or "widget_user"
            if not tenant_hdr:
                raise HTTPException(status_code=401, detail="Missing widget tenant header")
            secret_ref = f"secret://{tenant_hdr}/widget_proxy_secret"
            try:
                expected_secret = self.vault_service.resolve(secret_ref, tenant_id=tenant_hdr)
            except Exception as exc:
                raise HTTPException(status_code=401, detail="Widget proxy secret not configured") from exc
            if not hmac.compare_digest(expected_secret, widget_secret_hdr):
                self.audit_store.emit(
                    trace_id=trace_id or new_trace_id(request),
                    actor_id=actor_hdr,
                    role="end_user",
                    tenant_id=tenant_hdr,
                    product_id=product_hdr,
                    action="web.auth.widget_proxy",
                    resource_type="widget_session",
                    resource_id=actor_hdr,
                    outcome="denied",
                    metadata={"reason": "invalid_widget_secret"},
                )
                raise HTTPException(status_code=401, detail="Invalid widget proxy secret")
            # NEVER trust browser-supplied role headers from widget; always cap at end_user
            exp = (self._clock() + timedelta(seconds=300)).isoformat()
            return WebSessionContext(
                actor_id=f"widget:{actor_hdr}",
                email=f"{actor_hdr}@widget.local",
                roles=("end_user",),
                tenant_ids=(tenant_hdr,),
                product_ids=(product_hdr,),
                csrf_token=secrets.token_hex(16),
                auth_method="widget_proxy",
                expires_at=exp,
            )

        # 3. Signed HttpOnly Session Cookie
        cookie_val = request.cookies.get(self.config.cookie_name)
        if not cookie_val:
            raise HTTPException(status_code=401, detail="Authentication required")
        session = self.decode_session_cookie(cookie_val)
        if session is None:
            raise HTTPException(status_code=401, detail="Session expired or invalid")

        # Enforce synchronizer CSRF header on mutating cookie requests
        if request.method.upper() in MUTATING_METHODS:
            csrf_hdr = request.headers.get("X-CSRF-Token", "")
            if not csrf_hdr or not hmac.compare_digest(csrf_hdr, session.csrf_token):
                self.audit_store.emit(
                    trace_id=trace_id or new_trace_id(request),
                    actor_id=session.actor_id,
                    role=session.primary_role,
                    tenant_id=session.tenant_ids[0],
                    product_id="web_console",
                    action="web.security.csrf",
                    resource_type="http_request",
                    resource_id=request.url.path,
                    outcome="denied",
                    metadata={"method": request.method, "reason": "csrf_token_missing_or_invalid"},
                )
                raise HTTPException(status_code=403, detail="Invalid or missing X-CSRF-Token")

        return session

    def enforce_rbac(
        self,
        session: WebSessionContext,
        *,
        allowed_roles: Iterable[str],
        tenant_id: str | None,
        action: str,
        resource_type: str,
        resource_id: str,
        product_id: str = "web_console",
        trace_id: str,
    ) -> None:
        if not session.has_any_role(allowed_roles):
            self.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=session.primary_role,
                tenant_id=tenant_id or session.tenant_ids[0],
                product_id=product_id,
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                outcome="denied",
                metadata={"reason": "insufficient_role"},
            )
            raise HTTPException(status_code=403, detail="Insufficient role for requested action")

        if tenant_id is not None and not session.can_access_tenant(tenant_id):
            self.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=session.primary_role,
                tenant_id=tenant_id,
                product_id=product_id,
                action=action,
                resource_type=resource_type,
                resource_id=resource_id,
                outcome="denied",
                metadata={"reason": "cross_tenant_denied", "caller_tenants": list(session.tenant_ids)},
            )
            raise HTTPException(status_code=403, detail="Cross-tenant access denied")

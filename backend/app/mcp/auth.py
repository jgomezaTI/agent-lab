from __future__ import annotations

import base64
from dataclasses import dataclass
import hashlib
import hmac
import json
import time
from typing import Any, Callable, Mapping
import uuid

from backend.app.policies.context import RequestContext

from .errors import RuntimeErrorException, SemanticRuntimeError

VALID_ENVIRONMENTS = frozenset({"local", "sandbox", "staging", "production"})
ALLOWED_JWT_ALGORITHMS = frozenset({"HS256"})
LIFECYCLE_OPERATOR_ROLES = frozenset({"runtime_operator", "approver"})


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    try:
        return base64.urlsafe_b64decode((segment + padding).encode("ascii"))
    except Exception as exc:
        raise ValueError("invalid base64url segment") from exc


def issue_hs256_token(
    *,
    secret: str,
    issuer: str,
    audience: str | list[str],
    subject: str,
    customer_id: str,
    product_id: str,
    environment: str,
    permissions: list[str] | tuple[str, ...] | set[str] | frozenset[str],
    roles: list[str] | tuple[str, ...] | set[str] | frozenset[str] = ("consumer_agent",),
    exp: int | None = None,
    nbf: int | None = None,
    ttl_seconds: int = 3600,
    jti: str | None = None,
    agent_id: str = "",
    session_id: str = "",
    alg: str = "HS256",
    kid: str | None = None,
) -> str:
    """Issue a signed JWT (or intentionally altered-alg token for negative security tests)."""
    now = int(time.time())
    header: dict[str, Any] = {"typ": "JWT", "alg": alg}
    if kid:
        header["kid"] = kid
    claims: dict[str, Any] = {
        "iss": issuer,
        "sub": subject,
        "aud": audience,
        "iat": now,
        "exp": int(exp) if exp is not None else now + ttl_seconds,
        "jti": jti or f"jti_{uuid.uuid4().hex[:12]}",
        "customer_id": customer_id,
        "product_id": product_id,
        "environment": environment,
        "permissions": sorted(str(p) for p in permissions),
        "roles": sorted(str(r) for r in roles),
    }
    if nbf is not None:
        claims["nbf"] = int(nbf)
    if agent_id:
        claims["agent_id"] = agent_id
    if session_id:
        claims["sid"] = session_id

    head_b64 = _b64url_encode(json.dumps(header, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    body_b64 = _b64url_encode(json.dumps(claims, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{head_b64}.{body_b64}".encode("ascii")
    if alg == "none":
        return f"{head_b64}.{body_b64}."
    sig = hmac.new(secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{head_b64}.{body_b64}.{_b64url_encode(sig)}"


@dataclass(frozen=True)
class RuntimeAuthContext:
    """Verified runtime caller context. Deliberately omits raw Bearer tokens (FR-005)."""

    actor_id: str
    issuer: str
    audience: str
    customer_id: str
    product_id: str
    environment: str
    permissions: frozenset[str]
    roles: frozenset[str]
    trace_id: str
    agent_id: str = ""
    session_id: str = ""
    token_jti: str = ""
    expires_at: int = 0

    def has_lifecycle_operator_role(self) -> bool:
        return bool(self.roles & LIFECYCLE_OPERATOR_ROLES)

    def to_request_context(self) -> RequestContext:
        return RequestContext(
            actor_id=self.actor_id,
            customer_id=self.customer_id,
            product_id=self.product_id,
            environment=self.environment,
            permissions=self.permissions,
            trace_id=self.trace_id,
            agent_id=self.agent_id,
        )


class JwtRuntimeTokenVerifier:
    """Zero-dependency HS256 JWT verifier enforcing signature, alg, iss, sub, aud, exp/nbf, and scope."""

    def __init__(
        self,
        *,
        expected_audience: str,
        issuer_secrets: Mapping[str, str],
        clock_skew_seconds: int = 30,
        clock: Callable[[], float] | None = None,
    ) -> None:
        if not expected_audience.strip():
            raise ValueError("expected_audience must be non-empty")
        if not issuer_secrets:
            raise ValueError("issuer_secrets must define at least one trusted issuer")
        self.expected_audience = expected_audience
        self.issuer_secrets = dict(issuer_secrets)
        self.clock_skew_seconds = int(clock_skew_seconds)
        self._clock = clock or time.time

    @staticmethod
    def _header(headers: Mapping[str, str], key: str) -> str:
        target = key.lower()
        for k, v in headers.items():
            if k.lower() == target:
                return v.strip()
        return ""

    def _auth_fail(self, trace_id: str, reason: str) -> RuntimeErrorException:
        return RuntimeErrorException(
            SemanticRuntimeError(
                category="authentication_failed",
                retryable=False,
                safe_message="Authentication failed: valid audience-bound bearer token is required.",
                trace_id=trace_id,
            ),
            internal_reason=reason,
        )

    def verify_headers(self, headers: Mapping[str, str], *, trace_id: str = "") -> RuntimeAuthContext:
        resolved_trace = trace_id or self._header(headers, "X-Trace-Id") or f"trc_{uuid.uuid4().hex[:16]}"
        auth_header = self._header(headers, "Authorization")
        if not auth_header or not auth_header.startswith("Bearer "):
            raise self._auth_fail(resolved_trace, "missing_or_non_bearer_authorization_header")
        raw_token = auth_header[7:].strip()
        if not raw_token:
            raise self._auth_fail(resolved_trace, "empty_bearer_token")

        parts = raw_token.split(".")
        if len(parts) != 3:
            raise self._auth_fail(resolved_trace, "malformed_jwt_segments")
        head_b64, body_b64, sig_b64 = parts
        if not head_b64 or not body_b64 or not sig_b64:
            raise self._auth_fail(resolved_trace, "unsigned_or_empty_jwt_segment")

        try:
            header = json.loads(_b64url_decode(head_b64).decode("utf-8"))
            claims = json.loads(_b64url_decode(body_b64).decode("utf-8"))
            provided_sig = _b64url_decode(sig_b64)
        except Exception as exc:
            raise self._auth_fail(resolved_trace, f"jwt_decode_error:{type(exc).__name__}") from exc

        if not isinstance(header, dict) or not isinstance(claims, dict):
            raise self._auth_fail(resolved_trace, "jwt_header_or_claims_not_object")

        alg = header.get("alg")
        if not isinstance(alg, str) or alg not in ALLOWED_JWT_ALGORITHMS:
            raise self._auth_fail(resolved_trace, f"disallowed_jwt_algorithm:{alg!r}")

        issuer = str(claims.get("iss", "")).strip()
        if not issuer or issuer not in self.issuer_secrets:
            raise self._auth_fail(resolved_trace, f"untrusted_issuer:{issuer!r}")

        signing_input = f"{head_b64}.{body_b64}".encode("ascii")
        expected_sig = hmac.new(
            self.issuer_secrets[issuer].encode("utf-8"),
            signing_input,
            hashlib.sha256,
        ).digest()
        if not hmac.compare_digest(provided_sig, expected_sig):
            raise self._auth_fail(resolved_trace, "invalid_jwt_signature")

        # Validate audience
        raw_aud = claims.get("aud")
        matched_aud = ""
        if isinstance(raw_aud, str) and raw_aud == self.expected_audience:
            matched_aud = raw_aud
        elif isinstance(raw_aud, list) and self.expected_audience in raw_aud:
            matched_aud = self.expected_audience
        if not matched_aud:
            raise self._auth_fail(resolved_trace, "audience_mismatch")

        # Validate exp / nbf with bounded clock skew
        now = float(self._clock())
        exp = claims.get("exp")
        if not isinstance(exp, (int, float)) or isinstance(exp, bool):
            raise self._auth_fail(resolved_trace, "missing_or_invalid_exp")
        if now > float(exp) + self.clock_skew_seconds:
            raise self._auth_fail(resolved_trace, "token_expired")

        nbf = claims.get("nbf")
        if nbf is not None:
            if not isinstance(nbf, (int, float)) or isinstance(nbf, bool):
                raise self._auth_fail(resolved_trace, "invalid_nbf_claim")
            if now + self.clock_skew_seconds < float(nbf):
                raise self._auth_fail(resolved_trace, "token_not_yet_valid")

        # Validate mandatory subject and tenant/scope claims
        subject = str(claims.get("sub", "")).strip()
        customer_id = str(claims.get("customer_id", "")).strip()
        product_id = str(claims.get("product_id", "")).strip()
        environment = str(claims.get("environment", "")).strip()
        if not subject or not customer_id or not product_id or environment not in VALID_ENVIRONMENTS:
            raise self._auth_fail(resolved_trace, "missing_or_invalid_scope_claims")

        raw_perms = claims.get("permissions", [])
        raw_roles = claims.get("roles", [])
        if not isinstance(raw_perms, list) or not all(isinstance(p, str) and p.strip() for p in raw_perms):
            raise self._auth_fail(resolved_trace, "invalid_permissions_claim")
        if not isinstance(raw_roles, list) or not all(isinstance(r, str) and r.strip() for r in raw_roles):
            raise self._auth_fail(resolved_trace, "invalid_roles_claim")

        agent_id = self._header(headers, "X-Agent-Id") or str(claims.get("agent_id", "")).strip()
        session_id = self._header(headers, "Mcp-Session-Id") or str(claims.get("sid", "")).strip()
        token_jti = str(claims.get("jti", "")).strip()

        return RuntimeAuthContext(
            actor_id=subject,
            issuer=issuer,
            audience=matched_aud,
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            permissions=frozenset(p.strip() for p in raw_perms),
            roles=frozenset(r.strip() for r in raw_roles),
            trace_id=resolved_trace,
            agent_id=agent_id,
            session_id=session_id,
            token_jti=token_jti,
            expires_at=int(exp),
        )

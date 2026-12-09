from __future__ import annotations

from dataclasses import dataclass
import hashlib
import hmac
import json
import math
import secrets
import threading
import time
from typing import Any, Callable, Mapping
import urllib.error
import urllib.parse
import urllib.request
import uuid

from backend.app.policies.context import RequestContext

from .auth import (
    VALID_ENVIRONMENTS,
    RuntimeAuthContext,
    _b64url_decode,
    _b64url_encode,
)
from .errors import RuntimeErrorException, SemanticRuntimeError

# RFC 8017 Section 9.2 ASN.1 DER DigestInfo prefix for SHA-256
_SHA256_DIGEST_INFO_PREFIX = bytes.fromhex("3031300d060960864801650304020105000420")


def _int_to_b64url(value: int) -> str:
    length = max(1, (value.bit_length() + 7) // 8)
    return _b64url_encode(value.to_bytes(length, "big"))


def _b64url_to_int(segment: str) -> int:
    raw = _b64url_decode(segment)
    if not raw:
        raise ValueError("empty integer base64url segment")
    return int.from_bytes(raw, "big")


def _is_probable_prime(n: int, rounds: int = 16) -> bool:
    if n < 2:
        return False
    small_primes = (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37)
    for p in small_primes:
        if n == p:
            return True
        if n % p == 0:
            return False
    d = n - 1
    s = 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x == 1 or x == n - 1:
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _generate_prime(bits: int) -> int:
    while True:
        candidate = secrets.randbits(bits) | (1 << (bits - 1)) | 1
        if _is_probable_prime(candidate):
            return candidate


@dataclass(frozen=True)
class RsaKeyPair:
    """Stdlib RSA keypair for RS256 OIDC JWT signing & JWK publication (offline tests & dev)."""

    kid: str
    n: int
    e: int
    d: int

    def public_jwk(self) -> dict[str, Any]:
        return {
            "kty": "RSA",
            "use": "sig",
            "alg": "RS256",
            "kid": self.kid,
            "n": _int_to_b64url(self.n),
            "e": _int_to_b64url(self.e),
        }

    def sign_rs256(self, signing_input: bytes) -> bytes:
        k = (self.n.bit_length() + 7) // 8
        t = _SHA256_DIGEST_INFO_PREFIX + hashlib.sha256(signing_input).digest()
        ps_len = k - len(t) - 3
        if ps_len < 8:
            raise ValueError("RSA modulus too small for PKCS#1 v1.5 SHA-256")
        em = b"\x00\x01" + (b"\xff" * ps_len) + b"\x00" + t
        s = pow(int.from_bytes(em, "big"), self.d, self.n)
        return s.to_bytes(k, "big")


def generate_rsa_keypair(*, kid: str, bits: int = 1024, e: int = 65537) -> RsaKeyPair:
    """Generate a valid RSA keypair using Python stdlib (suitable for offline RS256 tests)."""
    half = bits // 2
    while True:
        p = _generate_prime(half)
        q = _generate_prime(bits - half)
        if p == q:
            continue
        phi = (p - 1) * (q - 1)
        if math.gcd(e, phi) != 1:
            continue
        d = pow(e, -1, phi)
        return RsaKeyPair(kid=kid, n=p * q, e=e, d=d)


def issue_rs256_token(
    *,
    keypair: RsaKeyPair,
    issuer: str,
    audience: str | list[str],
    subject: str,
    customer_id: str,
    product_id: str,
    environment: str,
    permissions: list[str] | tuple[str, ...] | set[str] | frozenset[str],
    roles: list[str] | tuple[str, ...] | set[str] | frozenset[str] = ("end_user",),
    exp: int | None = None,
    nbf: int | None = None,
    ttl_seconds: int = 3600,
    jti: str | None = None,
    agent_id: str = "",
    session_id: str = "",
) -> str:
    now = int(time.time())
    header = {"typ": "JWT", "alg": "RS256", "kid": keypair.kid}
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
    sig = keypair.sign_rs256(signing_input)
    return f"{head_b64}.{body_b64}.{_b64url_encode(sig)}"


def verify_rs256_jwk(jwk: Mapping[str, Any], signing_input: bytes, signature: bytes) -> bool:
    """RFC 8017 PKCS#1 v1.5 + SHA-256 verification using pure Python stdlib big-integer math."""
    if jwk.get("kty") != "RSA":
        return False
    try:
        n = _b64url_to_int(str(jwk["n"]))
        e = _b64url_to_int(str(jwk["e"]))
    except Exception:
        return False
    k = (n.bit_length() + 7) // 8
    if len(signature) != k or n <= 0 or e <= 1:
        return False
    sig_int = int.from_bytes(signature, "big")
    if sig_int >= n:
        return False
    em_actual = pow(sig_int, e, n).to_bytes(k, "big")
    t = _SHA256_DIGEST_INFO_PREFIX + hashlib.sha256(signing_input).digest()
    ps_len = k - len(t) - 3
    if ps_len < 8:
        return False
    em_expected = b"\x00\x01" + (b"\xff" * ps_len) + b"\x00" + t
    return hmac.compare_digest(em_actual, em_expected)


def verify_es256_jwk(jwk: Mapping[str, Any], signing_input: bytes, signature: bytes) -> bool:
    """Optional ES256 (P-256) JWK verification when `cryptography` is installed."""
    if jwk.get("kty") != "EC" or jwk.get("crv") != "P-256":
        return False
    try:
        from cryptography.hazmat.primitives import hashes  # type: ignore[import-not-found]
        from cryptography.hazmat.primitives.asymmetric import ec, utils  # type: ignore[import-not-found]
    except ImportError:
        return False
    if len(signature) != 64:
        return False
    try:
        x = _b64url_to_int(str(jwk["x"]))
        y = _b64url_to_int(str(jwk["y"]))
        pub = ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1()).public_key()
        r = int.from_bytes(signature[:32], "big")
        s = int.from_bytes(signature[32:], "big")
        der_sig = utils.encode_dss_signature(r, s)
        pub.verify(der_sig, signing_input, ec.ECDSA(hashes.SHA256()))
        return True
    except Exception:
        return False


@dataclass(frozen=True)
class OidcIssuerConfig:
    issuer: str
    jwks_uri: str
    allowed_algorithms: frozenset[str] = frozenset({"RS256", "ES256"})
    cache_ttl_seconds: float = 300.0
    min_refresh_interval_seconds: float = 10.0


class JwksCache:
    """Rate-limited, issuer-scoped JWKS public key cache with graceful stale-cache outage resilience."""

    def __init__(
        self,
        *,
        issuers: Mapping[str, OidcIssuerConfig],
        production_mode: bool = False,
        timeout_seconds: float = 5.0,
        clock: Callable[[], float] | None = None,
        fetcher: Callable[[str], dict[str, Any]] | None = None,
    ) -> None:
        if not issuers:
            raise ValueError("JwksCache requires at least one allowlisted OIDC issuer")
        for iss, cfg in issuers.items():
            for label, raw_url in (("issuer", cfg.issuer), ("jwks_uri", cfg.jwks_uri)):
                parsed = urllib.parse.urlsplit(raw_url)
                if parsed.scheme not in {"http", "https"} or not parsed.netloc:
                    raise ValueError(f"invalid {label} URL: {raw_url!r}")
                if production_mode and parsed.scheme != "https":
                    raise ValueError(f"production_mode requires HTTPS (TLS) for OIDC {label} '{raw_url}' (FR-012)")
            if production_mode and "HS256" in cfg.allowed_algorithms:
                raise ValueError("production_mode forbids HS256 in OIDC issuer allowed_algorithms (FR-006)")
            if iss != cfg.issuer:
                raise ValueError("issuer key must match OidcIssuerConfig.issuer")

        self.issuers = dict(issuers)
        self.production_mode = production_mode
        self.timeout_seconds = timeout_seconds
        self._clock = clock or time.monotonic
        self._fetcher = fetcher or self._http_fetch_jwks
        self._lock = threading.RLock()
        self._keys: dict[str, dict[str, dict[str, Any]]] = {}
        self._fetched_at: dict[str, float] = {}
        self._last_attempt_at: dict[str, float] = {}
        self.fetch_count: int = 0

    def _http_fetch_jwks(self, jwks_uri: str) -> dict[str, Any]:
        req = urllib.request.Request(jwks_uri, headers={"Accept": "application/json"}, method="GET")
        with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def _refresh(self, issuer: str, *, force: bool = False) -> bool:
        cfg = self.issuers[issuer]
        now = float(self._clock())
        last_try = self._last_attempt_at.get(issuer)
        if last_try is not None and (now - last_try) < cfg.min_refresh_interval_seconds:
            return False
        if not force:
            fetched = self._fetched_at.get(issuer)
            if fetched is not None and (now - fetched) < cfg.cache_ttl_seconds:
                return False

        self._last_attempt_at[issuer] = now
        try:
            doc = self._fetcher(cfg.jwks_uri)
            self.fetch_count += 1
            raw_keys = doc.get("keys") if isinstance(doc, dict) else None
            if not isinstance(raw_keys, list):
                return False
            by_kid: dict[str, dict[str, Any]] = {}
            for key in raw_keys:
                if isinstance(key, dict) and str(key.get("kid", "")).strip():
                    by_kid[str(key["kid"]).strip()] = dict(key)
            if by_kid:
                self._keys[issuer] = by_kid
                self._fetched_at[issuer] = now
                return True
            return False
        except Exception:
            # Graceful outage resilience: retain previously cached keys; unknown kids fail closed
            return False

    def get_key(self, *, issuer: str, kid: str) -> dict[str, Any] | None:
        if issuer not in self.issuers or not kid:
            return None
        with self._lock:
            now = float(self._clock())
            cfg = self.issuers[issuer]
            fetched = self._fetched_at.get(issuer)
            cached_map = self._keys.get(issuer, {})
            if fetched is None or (now - fetched) >= cfg.cache_ttl_seconds:
                self._refresh(issuer, force=False)
                cached_map = self._keys.get(issuer, {})
            if kid in cached_map:
                return cached_map[kid]
            # Unknown kid -> rate-limited refresh for live key rotation
            if self._refresh(issuer, force=True):
                return self._keys.get(issuer, {}).get(kid)
            return None


class OidcJwksTokenVerifier:
    """Standards-based OIDC/JWKS verifier (stdlib RS256 + optional ES256; dev-only HS256) conforming to RuntimeTokenVerifierPort."""

    def __init__(
        self,
        *,
        expected_audience: str,
        jwks_cache: JwksCache,
        production_mode: bool = False,
        dev_hs256_secrets: Mapping[str, str] | None = None,
        clock_skew_seconds: int = 30,
        wall_clock: Callable[[], float] | None = None,
        revoked_jti_checker: Callable[[str], bool] | None = None,
    ) -> None:
        if not expected_audience.strip():
            raise ValueError("expected_audience must be non-empty")
        if production_mode and dev_hs256_secrets:
            raise ValueError("production_mode forbids HS256 dev_hs256_secrets (FR-006)")
        self.expected_audience = expected_audience
        self.jwks_cache = jwks_cache
        self.production_mode = production_mode
        self.dev_hs256_secrets = dict(dev_hs256_secrets or {})
        self.clock_skew_seconds = int(clock_skew_seconds)
        self._wall_clock = wall_clock or time.time
        self._revoked_jti_checker = revoked_jti_checker
        self._revoked_jtis: set[str] = set()
        self._revocation_lock = threading.RLock()

    def revoke_jti(self, jti: str) -> None:
        clean = str(jti).strip()
        if clean:
            with self._revocation_lock:
                self._revoked_jtis.add(clean)

    def _is_jti_revoked(self, jti: str) -> bool:
        if not jti:
            return False
        with self._revocation_lock:
            if jti in self._revoked_jtis:
                return True
        return bool(self._revoked_jti_checker and self._revoked_jti_checker(jti))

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
                safe_message="Authentication failed: valid audience-bound OIDC bearer token is required.",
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
        parts = raw_token.split(".")
        if len(parts) != 3 or not all(parts):
            raise self._auth_fail(resolved_trace, "malformed_jwt_segments")
        head_b64, body_b64, sig_b64 = parts

        try:
            header = json.loads(_b64url_decode(head_b64).decode("utf-8"))
            claims = json.loads(_b64url_decode(body_b64).decode("utf-8"))
            provided_sig = _b64url_decode(sig_b64)
        except Exception as exc:
            raise self._auth_fail(resolved_trace, f"jwt_decode_error:{type(exc).__name__}") from exc

        if not isinstance(header, dict) or not isinstance(claims, dict):
            raise self._auth_fail(resolved_trace, "jwt_header_or_claims_not_object")

        alg = str(header.get("alg", "")).strip()
        issuer = str(claims.get("iss", "")).strip()
        signing_input = f"{head_b64}.{body_b64}".encode("ascii")

        if alg == "HS256":
            if self.production_mode or issuer not in self.dev_hs256_secrets:
                raise self._auth_fail(resolved_trace, "hs256_disallowed_in_oidc_mode")
            expected = hmac.new(self.dev_hs256_secrets[issuer].encode("utf-8"), signing_input, hashlib.sha256).digest()
            if not hmac.compare_digest(provided_sig, expected):
                raise self._auth_fail(resolved_trace, "invalid_hs256_signature")
        elif alg in {"RS256", "ES256"}:
            cfg = self.jwks_cache.issuers.get(issuer)
            if cfg is None:
                raise self._auth_fail(resolved_trace, f"untrusted_oidc_issuer:{issuer!r}")
            if alg not in cfg.allowed_algorithms:
                raise self._auth_fail(resolved_trace, f"disallowed_oidc_algorithm:{alg!r}")
            kid = str(header.get("kid", "")).strip()
            if not kid:
                raise self._auth_fail(resolved_trace, "missing_jwt_kid")
            jwk = self.jwks_cache.get_key(issuer=issuer, kid=kid)
            if jwk is None:
                raise self._auth_fail(resolved_trace, f"unknown_jwks_kid:{kid}")
            sig_ok = verify_rs256_jwk(jwk, signing_input, provided_sig) if alg == "RS256" else verify_es256_jwk(jwk, signing_input, provided_sig)
            if not sig_ok:
                raise self._auth_fail(resolved_trace, "invalid_oidc_signature")
        else:
            raise self._auth_fail(resolved_trace, f"disallowed_jwt_algorithm:{alg!r}")

        # Audience binding (FR-006, FR-007)
        raw_aud = claims.get("aud")
        matched_aud = ""
        if isinstance(raw_aud, str) and raw_aud == self.expected_audience:
            matched_aud = raw_aud
        elif isinstance(raw_aud, list) and self.expected_audience in raw_aud:
            matched_aud = self.expected_audience
        if not matched_aud:
            raise self._auth_fail(resolved_trace, "audience_mismatch")

        # Expiration & not-before
        now = float(self._wall_clock())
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

        token_jti = str(claims.get("jti", "")).strip()
        if self._is_jti_revoked(token_jti):
            raise self._auth_fail(resolved_trace, "token_revoked")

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
            agent_id=self._header(headers, "X-Agent-Id") or str(claims.get("agent_id", "")).strip(),
            session_id=self._header(headers, "Mcp-Session-Id") or str(claims.get("sid", "")).strip(),
            token_jti=token_jti,
            expires_at=int(exp),
        )

    def verify_to_request_context(self, headers: Mapping[str, str], *, trace_id: str = "") -> RequestContext:
        """Bridge for 003 Control Plane API endpoints consuming RequestContext."""
        return self.verify_headers(headers, trace_id=trace_id).to_request_context()

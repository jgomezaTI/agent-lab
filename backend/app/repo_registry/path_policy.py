from __future__ import annotations

from fnmatch import fnmatch
import ipaddress
from pathlib import Path, PurePosixPath
import re
from typing import Iterable
from urllib.parse import urlsplit

from backend.app.connectors.ssrf_guard import _is_forbidden_ip

from .models import (
    ALLOWED_GIT_PULL_MODES,
    ALLOWED_REPO_LANGUAGES,
    FrontendReviewConfig,
    RepoValidationError,
)

REPO_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
SAFE_BRANCH_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{1,118}[A-Za-z0-9]$")
TENANT_SECRET_REF_RE = re.compile(r"^secret://([A-Za-z0-9._-]+)/([A-Za-z0-9._/-]+)$")

LITERAL_SECRET_PATTERNS = (
    re.compile(r"\b(?:ghp|gho|ghs|ghu)_[A-Za-z0-9_]{8,}\b"),
    re.compile(r"\bgithub_pat_[A-Za-z0-9_]{8,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{12,}\b"),
    re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(r"\bAIza[0-9A-Za-z_-]{16,}\b"),
)

MANDATORY_PROTECTED_BRANCHES = frozenset({"master", "main", "testing"})
MANDATORY_FORBIDDEN_PATHS: tuple[str, ...] = (
    ".git/**",
    ".github/workflows/**",
    "**/.env",
    "**/.env.*",
    "**/config.php",
    "**/*.pem",
    "**/*.key",
)


def contains_literal_secret(text: str) -> bool:
    if not text:
        return False
    return any(pattern.search(text) is not None for pattern in LITERAL_SECRET_PATTERNS)


def validate_repo_id(repo_id: str) -> str:
    clean = str(repo_id).strip()
    if not REPO_ID_RE.match(clean):
        raise RepoValidationError(f"invalid repo_id {repo_id!r}; expected ^[a-z0-9][a-z0-9._-]{{1,63}}$")
    return clean


def validate_branch_syntax(branch: str, *, field_name: str = "branch") -> str:
    clean = str(branch).strip()
    if not clean or not SAFE_BRANCH_RE.match(clean):
        raise RepoValidationError(f"invalid {field_name}: {branch!r}")
    if ".." in clean or "//" in clean or "@{" in clean or clean.endswith(".lock") or clean.startswith("-"):
        raise RepoValidationError(f"unsafe {field_name}: {branch!r}")
    return clean


def compute_protected_branches(
    production_branch: str,
    testing_branch: str,
    extra_protected: Iterable[str] = (),
) -> tuple[str, ...]:
    prod = validate_branch_syntax(production_branch, field_name="production_branch")
    test = validate_branch_syntax(testing_branch, field_name="testing_branch")
    if prod.lower() == test.lower():
        raise RepoValidationError("production_branch and testing_branch must be distinct")
    ordered: list[str] = []
    for candidate in (prod, test, "master", "main", "testing", *extra_protected):
        clean = validate_branch_syntax(candidate, field_name="protected_branch")
        if clean not in ordered:
            ordered.append(clean)
    return tuple(ordered)


def validate_feature_branch_name(
    feature_branch: str,
    *,
    protected_branches: Iterable[str] = MANDATORY_PROTECTED_BRANCHES,
) -> str:
    """Validate flexible developer/run-chosen feature branch names while strictly blocking protected branches."""
    clean = validate_branch_syntax(feature_branch, field_name="feature_branch")
    protected_lower = {b.lower() for b in protected_branches} | {b.lower() for b in MANDATORY_PROTECTED_BRANCHES}
    if clean.lower() in protected_lower:
        raise RepoValidationError(
            f"feature_branch {clean!r} is protected and cannot be written directly by agents"
        )
    return clean


def validate_tenant_secret_ref(secret_ref: str, *, tenant_id: str, field_name: str = "vault_token_ref") -> str:
    clean = str(secret_ref).strip()
    if contains_literal_secret(clean):
        raise RepoValidationError(f"{field_name} must be a Vault secret:// reference, never a literal secret")
    match = TENANT_SECRET_REF_RE.match(clean)
    if not match:
        raise RepoValidationError(
            f"invalid {field_name}; expected secret://<tenant_id>/<name>"
        )
    namespace, rest = match.group(1), match.group(2)
    if any(seg in {".", "..", ""} for seg in rest.split("/")):
        raise RepoValidationError(f"{field_name} contains forbidden path traversal segments")
    if namespace != tenant_id and namespace not in {"shared", "platform"}:
        raise RepoValidationError(
            f"{field_name} namespace '{namespace}' does not belong to tenant '{tenant_id}'"
        )
    return clean


def validate_repo_url(repo_url: str, *, production_mode: bool) -> str:
    clean = str(repo_url).strip()
    if not clean:
        raise RepoValidationError("repo_url must be non-empty")
    if contains_literal_secret(clean):
        raise RepoValidationError("repo_url must not contain literal credentials or tokens")

    parsed = urlsplit(clean)
    scheme = parsed.scheme.lower()
    if scheme in {"http", "https"}:
        if parsed.username is not None or parsed.password is not None or "@" in parsed.netloc:
            raise RepoValidationError("repo_url must not contain embedded userinfo credentials")
        if production_mode and scheme != "https":
            raise RepoValidationError("production_mode requires HTTPS repo_url")
        hostname = (parsed.hostname or "").lower().strip()
        if not hostname:
            raise RepoValidationError("repo_url must specify a valid hostname")
        if production_mode:
            is_ip = False
            try:
                ipaddress.ip_address(hostname)
                is_ip = True
            except ValueError:
                is_ip = False
            if is_ip:
                if _is_forbidden_ip(hostname):
                    raise RepoValidationError("repo_url cannot target private, loopback, or metadata IP addresses")
            elif hostname in {"localhost", "localhost.localdomain"}:
                raise RepoValidationError("repo_url cannot target localhost in production_mode")
        return clean

    if scheme in {"file", ""}:
        if production_mode:
            raise RepoValidationError("local filesystem repo_url is forbidden in production_mode")
        if "@" in clean and "://" not in clean and ":" in clean:
            raise RepoValidationError("SSH/userinfo repository URLs are not supported; use HTTPS with Vault token")
        local_path = clean.removeprefix("file://")
        if not local_path or ".." in Path(local_path).parts:
            raise RepoValidationError(f"invalid local repo_url: {repo_url!r}")
        return clean

    raise RepoValidationError(f"unsupported repo_url scheme: {scheme!r}")


def validate_dev_server_config(
    *,
    dev_server_base_url: str | None,
    dev_git_pull_path: str,
    dev_git_pull_mode: str,
    dev_auth_secret_ref: str | None,
    tenant_id: str,
    production_mode: bool,
) -> tuple[str | None, str, str, str | None]:
    if dev_git_pull_mode not in ALLOWED_GIT_PULL_MODES:
        raise RepoValidationError(f"invalid dev_git_pull_mode: {dev_git_pull_mode!r}")
    pull_path = str(dev_git_pull_path or "/gitPull").strip()
    if not pull_path.startswith("/") or ".." in pull_path or "//" in pull_path:
        raise RepoValidationError(f"invalid dev_git_pull_path: {dev_git_pull_path!r}")

    clean_url: str | None = None
    if dev_server_base_url is not None and str(dev_server_base_url).strip():
        clean_url = str(dev_server_base_url).strip().rstrip("/")
        if contains_literal_secret(clean_url):
            raise RepoValidationError("dev_server_base_url must not contain literal secrets")
        parsed = urlsplit(clean_url)
        scheme = parsed.scheme.lower()
        if scheme not in {"http", "https"} or not parsed.hostname:
            raise RepoValidationError("dev_server_base_url must be a valid HTTP(S) URL")
        if parsed.username is not None or parsed.password is not None:
            raise RepoValidationError("dev_server_base_url must not embed credentials")
        if production_mode and scheme != "https":
            raise RepoValidationError("production_mode requires HTTPS for dev_server_base_url")
        host = parsed.hostname.lower()
        is_ip = False
        try:
            ipaddress.ip_address(host)
            is_ip = True
        except ValueError:
            is_ip = False
        if production_mode:
            if is_ip and _is_forbidden_ip(host):
                raise RepoValidationError("dev_server_base_url cannot target private/metadata IP addresses")
            if not is_ip and host in {"localhost", "localhost.localdomain"}:
                raise RepoValidationError("dev_server_base_url cannot target localhost in production_mode")

    clean_secret: str | None = None
    if dev_auth_secret_ref is not None and str(dev_auth_secret_ref).strip():
        clean_secret = validate_tenant_secret_ref(
            dev_auth_secret_ref,
            tenant_id=tenant_id,
            field_name="dev_auth_secret_ref",
        )
    return clean_url, pull_path, dev_git_pull_mode, clean_secret


def validate_languages(languages: Iterable[str]) -> tuple[str, ...]:
    cleaned: list[str] = []
    for lang in languages:
        val = str(lang).strip().lower()
        if val not in ALLOWED_REPO_LANGUAGES:
            raise RepoValidationError(f"unsupported language {lang!r}")
        if val not in cleaned:
            cleaned.append(val)
    if not cleaned:
        raise RepoValidationError("at least one repository language is required")
    return tuple(cleaned)


def validate_frontend_review_config(config: FrontendReviewConfig) -> FrontendReviewConfig:
    routes: list[str] = []
    for route in config.review_routes:
        clean = str(route).strip()
        if not clean.startswith("/") or ".." in clean:
            raise RepoValidationError(f"invalid frontend review route: {route!r}")
        if clean not in routes:
            routes.append(clean)
    globs = normalize_glob_list(config.frontend_file_globs, allow_empty=True)
    return FrontendReviewConfig(
        enabled=bool(config.enabled),
        frontend_file_globs=globs,
        review_routes=tuple(routes),
    )


def normalize_glob_list(patterns: Iterable[str], *, allow_empty: bool = False) -> tuple[str, ...]:
    normalized: list[str] = []
    for raw in patterns:
        clean = str(raw).strip().replace("\\", "/")
        if not clean:
            continue
        if clean.startswith("/") or ".." in PurePosixPath(clean).parts:
            raise RepoValidationError(f"unsafe glob pattern {raw!r}; must be relative with no '..'")
        if clean not in normalized:
            normalized.append(clean)
    if not allow_empty and not normalized:
        raise RepoValidationError("at least one allowed_paths glob pattern is required")
    return tuple(normalized)


def merge_forbidden_paths(forbidden_paths: Iterable[str]) -> tuple[str, ...]:
    custom = normalize_glob_list(forbidden_paths, allow_empty=True)
    merged: list[str] = list(MANDATORY_FORBIDDEN_PATHS)
    for item in custom:
        if item not in merged:
            merged.append(item)
    return tuple(merged)


def _glob_matches(relative_path: str, pattern: str) -> bool:
    """Match POSIX relative path against standard globs including `**`."""
    rel = relative_path.strip("/")
    pat = pattern.strip("/")
    if fnmatch(rel, pat):
        return True
    if pat.startswith("**/") and fnmatch(rel, pat[3:]):
        return True
    if pat.endswith("/**"):
        prefix = pat[:-3]
        if rel == prefix or rel.startswith(prefix + "/"):
            return True
    if "/**/" in pat:
        left, right = pat.split("/**/", 1)
        if fnmatch(rel, f"{left}/{right}"):
            return True
    # Also support PurePosixPath.match as fallback for single-segment wildcards
    try:
        if PurePosixPath(rel).match(pat):
            return True
    except ValueError:
        return False
    return False


class PathPolicyEvaluator:
    """Evaluates repository paths with absolute `forbidden_paths` precedence over `allowed_paths`."""

    def __init__(
        self,
        *,
        allowed_paths: Iterable[str],
        forbidden_paths: Iterable[str] = (),
    ) -> None:
        self.allowed_paths = normalize_glob_list(allowed_paths, allow_empty=False)
        self.forbidden_paths = merge_forbidden_paths(forbidden_paths)

    @staticmethod
    def normalize_relative_path(path: str) -> str:
        clean = str(path).strip().replace("\\", "/")
        if not clean or clean.startswith("/"):
            raise RepoValidationError(f"path must be relative: {path!r}")
        parts = PurePosixPath(clean).parts
        if not parts or any(part in {"..", "."} for part in parts):
            raise RepoValidationError(f"path traversal forbidden: {path!r}")
        return "/".join(parts)

    def is_forbidden(self, relative_path: str) -> bool:
        rel = self.normalize_relative_path(relative_path)
        return any(_glob_matches(rel, pattern) for pattern in self.forbidden_paths)

    def is_allowed(self, relative_path: str) -> bool:
        rel = self.normalize_relative_path(relative_path)
        if any(_glob_matches(rel, pattern) for pattern in self.forbidden_paths):
            return False
        return any(_glob_matches(rel, pattern) for pattern in self.allowed_paths)

    def assert_allowed(self, relative_path: str) -> str:
        rel = self.normalize_relative_path(relative_path)
        if self.is_forbidden(rel):
            raise RepoValidationError(f"path '{rel}' is blocked by forbidden_paths policy")
        if not any(_glob_matches(rel, pattern) for pattern in self.allowed_paths):
            raise RepoValidationError(f"path '{rel}' is outside allowed_paths policy")
        return rel

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

ALLOWED_REPO_LANGUAGES = frozenset(
    {"php", "python", "typescript", "javascript", "rust", "java", "sql", "css", "html", "mustache"}
)
ALLOWED_GIT_PULL_MODES = frozenset({"manual_assisted", "auto_http"})
ALLOWED_REPO_STATUSES = frozenset({"active", "disabled"})
ALLOWED_SOURCE_CHANNELS = frozenset({"chat", "mas_ticketera", "slack", "web_console", "api"})
ALLOWED_AFFECTED_AREAS = frozenset({"backend", "frontend", "fullstack", "unknown"})
ALLOWED_CLASSIFICATIONS = frozenset({"knowledge_query", "mcp_operation", "product_code_change"})

ALLOWED_CHANGE_REQUEST_STATUSES = frozenset(
    {
        "intake_queued",
        "workspace_ready",
        "workspace_error",
        "in_progress",
        "awaiting_pr_review",
        "in_testing",
        "promoted",
        "rejected",
        "cancelled",
    }
)

VALID_CHANGE_REQUEST_TRANSITIONS: dict[str, frozenset[str]] = {
    "intake_queued": frozenset({"workspace_ready", "workspace_error", "rejected", "cancelled"}),
    "workspace_error": frozenset({"workspace_ready", "rejected", "cancelled"}),
    "workspace_ready": frozenset({"in_progress", "workspace_error", "rejected", "cancelled"}),
    "in_progress": frozenset({"awaiting_pr_review", "workspace_error", "rejected", "cancelled"}),
    "awaiting_pr_review": frozenset({"in_testing", "in_progress", "rejected", "cancelled"}),
    "in_testing": frozenset({"promoted", "in_progress", "rejected", "cancelled"}),
    "promoted": frozenset(),
    "rejected": frozenset(),
    "cancelled": frozenset(),
}

DEFAULT_FRONTEND_FILE_GLOBS: tuple[str, ...] = (
    "**/*.tsx",
    "**/*.jsx",
    "**/*.ts",
    "**/*.js",
    "**/*.css",
    "**/*.scss",
    "**/*.html",
    "**/*.mustache",
    "**/*.ctp",
    "**/templates/**",
    "**/views/**",
)


class RepoRegistryError(RuntimeError):
    """Base error for repository registry, workspaces, and change intake."""


class RepoValidationError(ValueError, RepoRegistryError):
    """Raised when repository config, branch name, URL, or path policy fails validation."""


class RepoPermissionError(PermissionError, RepoRegistryError):
    """Raised when caller lacks RBAC permissions or attempts cross-tenant access."""


class RepoConflictError(RepoRegistryError):
    """Raised on duplicate registration or stale optimistic concurrency version_token (HTTP 409)."""


class WorkspacePreparationError(RepoRegistryError):
    """Raised when ephemeral Git clone, checkout, or static mapping fails."""


class ChangeRequestTransitionError(RepoConflictError):
    """Raised when an invalid ProductChangeRequest lifecycle transition is attempted (HTTP 409)."""


@dataclass(frozen=True)
class RepoActorContext:
    actor_id: str
    tenant_id: str
    role: str
    trace_id: str
    product_id: str = "*"


@dataclass(frozen=True)
class FrontendReviewConfig:
    enabled: bool = True
    frontend_file_globs: tuple[str, ...] = DEFAULT_FRONTEND_FILE_GLOBS
    review_routes: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "frontend_file_globs": list(self.frontend_file_globs),
            "review_routes": list(self.review_routes),
        }

    @classmethod
    def from_dict(cls, payload: dict[str, Any] | None) -> "FrontendReviewConfig":
        if not payload:
            return cls()
        return cls(
            enabled=bool(payload.get("enabled", True)),
            frontend_file_globs=tuple(str(x) for x in payload.get("frontend_file_globs", DEFAULT_FRONTEND_FILE_GLOBS)),
            review_routes=tuple(str(x) for x in payload.get("review_routes", ())),
        )


@dataclass(frozen=True)
class ProductRepositoryRegistration:
    repo_id: str
    tenant_id: str
    product_id: str
    repo_url: str
    production_branch: str
    testing_branch: str
    protected_branches: tuple[str, ...]
    allowed_paths: tuple[str, ...]
    forbidden_paths: tuple[str, ...]
    vault_token_ref: str
    languages: tuple[str, ...]
    verification_profile: str
    version_token: str
    status: str
    created_at: str
    updated_at: str
    dev_server_base_url: str | None = None
    dev_git_pull_path: str = "/gitPull"
    dev_git_pull_mode: str = "manual_assisted"
    dev_auth_secret_ref: str | None = None
    frontend_review_config: FrontendReviewConfig = field(default_factory=FrontendReviewConfig)

    def to_dict(self) -> dict[str, Any]:
        return {
            "repo_id": self.repo_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "repo_url": self.repo_url,
            "production_branch": self.production_branch,
            "testing_branch": self.testing_branch,
            "protected_branches": list(self.protected_branches),
            "allowed_paths": list(self.allowed_paths),
            "forbidden_paths": list(self.forbidden_paths),
            "vault_token_ref": self.vault_token_ref,
            "languages": list(self.languages),
            "verification_profile": self.verification_profile,
            "dev_server_base_url": self.dev_server_base_url,
            "dev_git_pull_path": self.dev_git_pull_path,
            "dev_git_pull_mode": self.dev_git_pull_mode,
            "dev_auth_secret_ref": self.dev_auth_secret_ref,
            "frontend_review_config": self.frontend_review_config.to_dict(),
            "version_token": self.version_token,
            "status": self.status,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ProductRepositoryRegistration":
        return cls(
            repo_id=str(data["repo_id"]),
            tenant_id=str(data["tenant_id"]),
            product_id=str(data["product_id"]),
            repo_url=str(data["repo_url"]),
            production_branch=str(data["production_branch"]),
            testing_branch=str(data["testing_branch"]),
            protected_branches=tuple(str(x) for x in data["protected_branches"]),
            allowed_paths=tuple(str(x) for x in data["allowed_paths"]),
            forbidden_paths=tuple(str(x) for x in data["forbidden_paths"]),
            vault_token_ref=str(data["vault_token_ref"]),
            languages=tuple(str(x) for x in data["languages"]),
            verification_profile=str(data["verification_profile"]),
            version_token=str(data["version_token"]),
            status=str(data["status"]),
            created_at=str(data["created_at"]),
            updated_at=str(data["updated_at"]),
            dev_server_base_url=data.get("dev_server_base_url"),
            dev_git_pull_path=str(data.get("dev_git_pull_path", "/gitPull")),
            dev_git_pull_mode=str(data.get("dev_git_pull_mode", "manual_assisted")),
            dev_auth_secret_ref=data.get("dev_auth_secret_ref"),
            frontend_review_config=FrontendReviewConfig.from_dict(data.get("frontend_review_config")),
        )


@dataclass(frozen=True)
class EphemeralGitWorkspace:
    workspace_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    workspace_path: str
    base_branch: str
    base_commit_sha: str
    feature_branch: str
    graph_id: str
    graph_path: str
    scanned_file_count: int
    status: str
    created_at: str
    cleaned_at: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ProductChangeRequest:
    request_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    requested_by: str
    source_channel: str
    summary: str
    description: str
    target_branch_base: str
    suggested_feature_branch: str
    affected_area_hint: str
    routing_rationale: str
    status: str
    version_token: str
    created_at: str
    updated_at: str
    external_ticket_ref: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ProductChangeRequest":
        return cls(
            request_id=str(data["request_id"]),
            trace_id=str(data["trace_id"]),
            tenant_id=str(data["tenant_id"]),
            product_id=str(data["product_id"]),
            repo_id=str(data["repo_id"]),
            requested_by=str(data["requested_by"]),
            source_channel=str(data["source_channel"]),
            external_ticket_ref=data.get("external_ticket_ref"),
            summary=str(data["summary"]),
            description=str(data["description"]),
            target_branch_base=str(data["target_branch_base"]),
            suggested_feature_branch=str(data["suggested_feature_branch"]),
            affected_area_hint=str(data["affected_area_hint"]),
            routing_rationale=str(data["routing_rationale"]),
            status=str(data["status"]),
            version_token=str(data["version_token"]),
            created_at=str(data["created_at"]),
            updated_at=str(data["updated_at"]),
        )


@dataclass(frozen=True)
class IntakeDecision:
    classification: str
    confidence: float
    rationale: str
    trace_id: str
    matched_capability: str | None = None
    change_request: ProductChangeRequest | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "classification": self.classification,
            "confidence": self.confidence,
            "rationale": self.rationale,
            "matched_capability": self.matched_capability,
            "change_request": self.change_request.to_dict() if self.change_request is not None else None,
            "trace_id": self.trace_id,
        }

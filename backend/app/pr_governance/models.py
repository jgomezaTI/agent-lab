from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

ALLOWED_DEPLOY_MODES = frozenset({"auto_http", "manual_assisted"})
ALLOWED_DEPLOY_STATUSES = frozenset({"awaiting_manual_pull", "deployed", "failed"})
ALLOWED_DEV_VERIFY_STATUSES = frozenset({"passed", "failed", "error"})
ALLOWED_FRONT_REVIEW_STATUSES = frozenset(
    {"approved", "changes_requested", "failed", "skipped_not_applicable", "capture_error"}
)
ALLOWED_VISION_MODES = frozenset({"multimodal_llm", "dom_only_fallback", "not_applicable"})
ALLOWED_CI_STATUSES = frozenset({"pending", "passed", "failed"})
ALLOWED_PR_STATUSES = frozenset({"open", "merged", "merge_conflict", "closed", "github_auth_error"})
ALLOWED_PROMOTION_OUTCOMES = frozenset(
    {"approved_and_merged", "rejected", "denied_4eyes", "blocked_precondition", "invalidated_toctou"}
)


class PrGovernanceError(RuntimeError):
    """Base error for 011 PR governance, dev-server /gitPull, FrontReviewer, and promotion."""


class ProtectedBranchPushError(PermissionError, PrGovernanceError):
    """Raised fail-closed when a direct push or force-push targets a protected branch."""


class PrPermissionError(PermissionError, PrGovernanceError):
    """Raised on RBAC, cross-tenant, or 4-eyes separation violation (HTTP 403)."""


class PromotionGateError(PrGovernanceError):
    """Raised when mandatory CI, dev verification, or FrontReviewer preconditions are unmet (HTTP 412)."""


class ToctouConflictError(PrGovernanceError):
    """Raised when live PR head_sha diverges from approver's expected_head_sha (HTTP 409)."""


class MergeConflictError(PrGovernanceError):
    """Raised when GitHub reports mergeable=False on a Pull Request (HTTP 409)."""


class DevServerEgressError(PermissionError, PrGovernanceError):
    """Raised when a development-server URL violates SSRF or HTTPS egress policy."""


class GitHubAuthError(PrGovernanceError):
    """Raised cleanly when GitHub rejects Vault credentials (401/403) without leaking tokens."""


@dataclass(frozen=True)
class DevServerDeploymentRecord:
    deployment_id: str
    request_id: str
    revision_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    dev_server_base_url: str
    git_pull_url: str
    feature_branch: str
    mode: str
    deployed_commit_sha: str | None
    status: str
    confirmed_by: str | None
    redacted_details: str
    executed_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DevServerDeploymentRecord":
        return cls(**data)


@dataclass(frozen=True)
class FunctionalProbeCheck:
    name: str
    path: str
    http_status: int | None
    passed: bool
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "FunctionalProbeCheck":
        return cls(
            name=str(data["name"]),
            path=str(data["path"]),
            http_status=int(data["http_status"]) if data.get("http_status") is not None else None,
            passed=bool(data["passed"]),
            detail=str(data["detail"]),
        )


@dataclass(frozen=True)
class DevServerVerificationReport:
    verification_id: str
    deployment_id: str
    request_id: str
    revision_id: str
    trace_id: str
    dev_server_base_url: str
    checks: tuple[FunctionalProbeCheck, ...]
    status: str
    executed_at: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "verification_id": self.verification_id,
            "deployment_id": self.deployment_id,
            "request_id": self.request_id,
            "revision_id": self.revision_id,
            "trace_id": self.trace_id,
            "dev_server_base_url": self.dev_server_base_url,
            "checks": [c.to_dict() for c in self.checks],
            "status": self.status,
            "executed_at": self.executed_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DevServerVerificationReport":
        return cls(
            verification_id=str(data["verification_id"]),
            deployment_id=str(data["deployment_id"]),
            request_id=str(data["request_id"]),
            revision_id=str(data["revision_id"]),
            trace_id=str(data["trace_id"]),
            dev_server_base_url=str(data["dev_server_base_url"]),
            checks=tuple(FunctionalProbeCheck.from_dict(c) for c in data.get("checks", ())),
            status=str(data["status"]),
            executed_at=str(data["executed_at"]),
        )


@dataclass(frozen=True)
class FrontendCaptureArtifact:
    route: str
    viewport: str
    artifact_path: str
    sha256: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "FrontendCaptureArtifact":
        return cls(**data)


@dataclass(frozen=True)
class FrontReviewReport:
    front_review_id: str
    request_id: str
    revision_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    status: str
    vision_mode: str
    matched_frontend_files: tuple[str, ...]
    routes_checked: tuple[str, ...]
    console_errors: tuple[str, ...]
    failed_network_requests: tuple[str, ...]
    layout_findings: tuple[str, ...]
    screenshot_artifacts: tuple[FrontendCaptureArtifact, ...]
    summary: str
    cost_usd: float
    executed_at: str

    def to_dict(self) -> dict[str, Any]:
        return {
            "front_review_id": self.front_review_id,
            "request_id": self.request_id,
            "revision_id": self.revision_id,
            "trace_id": self.trace_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "status": self.status,
            "vision_mode": self.vision_mode,
            "matched_frontend_files": list(self.matched_frontend_files),
            "routes_checked": list(self.routes_checked),
            "console_errors": list(self.console_errors),
            "failed_network_requests": list(self.failed_network_requests),
            "layout_findings": list(self.layout_findings),
            "screenshot_artifacts": [a.to_dict() for a in self.screenshot_artifacts],
            "summary": self.summary,
            "cost_usd": round(float(self.cost_usd), 6),
            "executed_at": self.executed_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "FrontReviewReport":
        return cls(
            front_review_id=str(data["front_review_id"]),
            request_id=str(data["request_id"]),
            revision_id=str(data["revision_id"]),
            trace_id=str(data["trace_id"]),
            tenant_id=str(data["tenant_id"]),
            product_id=str(data["product_id"]),
            status=str(data["status"]),
            vision_mode=str(data["vision_mode"]),
            matched_frontend_files=tuple(str(x) for x in data.get("matched_frontend_files", ())),
            routes_checked=tuple(str(x) for x in data.get("routes_checked", ())),
            console_errors=tuple(str(x) for x in data.get("console_errors", ())),
            failed_network_requests=tuple(str(x) for x in data.get("failed_network_requests", ())),
            layout_findings=tuple(str(x) for x in data.get("layout_findings", ())),
            screenshot_artifacts=tuple(
                FrontendCaptureArtifact.from_dict(a) for a in data.get("screenshot_artifacts", ())
            ),
            summary=str(data["summary"]),
            cost_usd=float(data.get("cost_usd", 0.0)),
            executed_at=str(data["executed_at"]),
        )


@dataclass(frozen=True)
class PullRequestRecord:
    pr_record_id: str
    request_id: str
    revision_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    source_branch: str
    target_branch: str
    pr_number: int
    pr_url: str
    head_sha: str
    merge_commit_sha: str | None
    ci_status: str
    front_review_id: str | None
    dev_verification_id: str | None
    governance_body: str
    status: str
    created_at: str
    updated_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "PullRequestRecord":
        return cls(**data)


@dataclass(frozen=True)
class PromotionDecision:
    decision_id: str
    pr_record_id: str
    tenant_id: str
    product_id: str
    target_branch: str
    approver_id: str
    requester_id: str
    author_id: str
    expected_head_sha: str
    observed_head_sha: str
    outcome: str
    rationale: str
    trace_id: str
    decided_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "PromotionDecision":
        return cls(**data)


@dataclass(frozen=True)
class RollbackPullRequest:
    rollback_id: str
    original_pr_record_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    target_branch: str
    reverted_commit_sha: str
    rollback_branch: str
    pr_number: int
    pr_url: str
    requested_by: str
    reason: str
    trace_id: str
    status: str
    created_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "RollbackPullRequest":
        return cls(**data)


@dataclass(frozen=True)
class ChangeLifecycleNotification:
    notification_id: str
    channel: str
    event_type: str
    tenant_id: str
    product_id: str
    request_id: str
    trace_id: str
    summary: str
    external_ticket_ref: str | None
    pr_url: str | None
    dev_server_url: str | None
    sent_at: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

from __future__ import annotations

from dataclasses import asdict, dataclass, field
import re
from typing import Any

PROFILE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
ALLOWED_TIER2_RUNNERS = frozenset({"none", "local_docker_compose", "github_actions_ci"})
ALLOWED_REVISION_STATUSES = frozenset(
    {
        "ready_for_pr",
        "blocked_by_guard",
        "high_risk_migration",
        "verification_failed",
        "review_rejected",
        "needs_human_intervention",
        "budget_exhausted",
    }
)
ALLOWED_VERIFICATION_STATUSES = frozenset({"passed", "failed", "timed_out", "skipped", "error"})
ALLOWED_REVIEW_VERDICTS = frozenset({"approved", "changes_requested", "rejected"})
ALLOWED_REVIEWER_NAMES = frozenset({"security_reviewer", "optimization_reviewer"})
ALLOWED_TELEMETRY_ROLES = frozenset({"planner", "patch_generator", "security_reviewer", "optimization_reviewer"})


class CodeChangeError(RuntimeError):
    """Base error for governed code-change engine operations."""


class CodeChangePermissionError(PermissionError, CodeChangeError):
    """Raised when caller lacks RBAC or cross-tenant isolation fails."""


class CodeChangeValidationError(ValueError, CodeChangeError):
    """Raised when VerificationProfile, budget, or revision arguments are invalid."""


class PatchApplyError(CodeChangeError):
    """Raised when a proposed patch cannot be applied cleanly inside the ephemeral workspace."""


@dataclass(frozen=True)
class VerificationProfile:
    profile_id: str
    product_id: str
    tier1_commands: tuple[tuple[str, ...], ...]
    tier1_timeout_seconds: int = 60
    tier2_runner: str = "none"
    tier2_compose_files: tuple[str, ...] = ()
    tier2_command: tuple[str, ...] = ()
    tier2_workflow_name: str | None = None
    tier2_timeout_seconds: int = 300
    require_unit_tests_changed: bool = False

    def __post_init__(self) -> None:
        if not PROFILE_ID_RE.match(self.profile_id):
            raise CodeChangeValidationError(f"invalid profile_id: {self.profile_id!r}")
        if not str(self.product_id).strip():
            raise CodeChangeValidationError("product_id must be non-empty")
        if not self.tier1_commands:
            raise CodeChangeValidationError("tier1_commands must contain at least one command")
        for cmd in self.tier1_commands:
            if not cmd or any(not isinstance(arg, str) or not arg for arg in cmd):
                raise CodeChangeValidationError(f"invalid tier1 command tuple: {cmd!r}")
        if not (5 <= int(self.tier1_timeout_seconds) <= 120):
            raise CodeChangeValidationError("tier1_timeout_seconds must be between 5 and 120")
        if self.tier2_runner not in ALLOWED_TIER2_RUNNERS:
            raise CodeChangeValidationError(f"invalid tier2_runner: {self.tier2_runner!r}")
        if not (10 <= int(self.tier2_timeout_seconds) <= 900):
            raise CodeChangeValidationError("tier2_timeout_seconds must be between 10 and 900")
        if self.tier2_runner == "local_docker_compose" and not self.tier2_compose_files:
            raise CodeChangeValidationError("local_docker_compose requires at least one compose file")
        if self.tier2_runner == "github_actions_ci" and not (self.tier2_workflow_name or "").strip():
            raise CodeChangeValidationError("github_actions_ci requires tier2_workflow_name")

    def to_dict(self) -> dict[str, Any]:
        return {
            "profile_id": self.profile_id,
            "product_id": self.product_id,
            "tier1_commands": [list(cmd) for cmd in self.tier1_commands],
            "tier1_timeout_seconds": int(self.tier1_timeout_seconds),
            "tier2_runner": self.tier2_runner,
            "tier2_compose_files": list(self.tier2_compose_files),
            "tier2_command": list(self.tier2_command),
            "tier2_workflow_name": self.tier2_workflow_name,
            "tier2_timeout_seconds": int(self.tier2_timeout_seconds),
            "require_unit_tests_changed": bool(self.require_unit_tests_changed),
        }


@dataclass(frozen=True)
class CodeChangeBudget:
    max_changed_files: int = 10
    max_changed_lines: int = 400
    max_iterations: int = 2
    max_cost_usd: float = 0.50
    allow_test_deletion: bool = False

    def __post_init__(self) -> None:
        if not (1 <= int(self.max_changed_files) <= 50):
            raise CodeChangeValidationError("max_changed_files must be between 1 and 50")
        if not (10 <= int(self.max_changed_lines) <= 5000):
            raise CodeChangeValidationError("max_changed_lines must be between 10 and 5000")
        if not (1 <= int(self.max_iterations) <= 5):
            raise CodeChangeValidationError("max_iterations must be between 1 and 5")
        if float(self.max_cost_usd) <= 0.0:
            raise CodeChangeValidationError("max_cost_usd must be > 0")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class DiffGuardFinding:
    rule_id: str
    severity: str
    file_path: str
    line_number: int | None
    message: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DiffGuardFinding":
        return cls(
            rule_id=str(data["rule_id"]),
            severity=str(data["severity"]),
            file_path=str(data["file_path"]),
            line_number=int(data["line_number"]) if data.get("line_number") is not None else None,
            message=str(data["message"]),
        )


@dataclass(frozen=True)
class DiffGuardResult:
    passed: bool
    high_risk_migration: bool
    changed_files: tuple[str, ...]
    changed_lines: int
    findings: tuple[DiffGuardFinding, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "high_risk_migration": self.high_risk_migration,
            "changed_files": list(self.changed_files),
            "changed_lines": int(self.changed_lines),
            "findings": [f.to_dict() for f in self.findings],
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "DiffGuardResult":
        return cls(
            passed=bool(data["passed"]),
            high_risk_migration=bool(data["high_risk_migration"]),
            changed_files=tuple(str(x) for x in data["changed_files"]),
            changed_lines=int(data["changed_lines"]),
            findings=tuple(DiffGuardFinding.from_dict(f) for f in data.get("findings", ())),
        )


@dataclass(frozen=True)
class VerificationReport:
    tier: int
    runner_kind: str
    status: str
    exit_code: int
    passed_count: int
    failed_count: int
    duration_ms: float
    commands_executed: tuple[str, ...]
    redacted_log_excerpt: str

    def __post_init__(self) -> None:
        if self.tier not in {1, 2}:
            raise CodeChangeValidationError(f"invalid verification tier: {self.tier}")
        if self.status not in ALLOWED_VERIFICATION_STATUSES:
            raise CodeChangeValidationError(f"invalid verification status: {self.status!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "tier": int(self.tier),
            "runner_kind": self.runner_kind,
            "status": self.status,
            "exit_code": int(self.exit_code),
            "passed_count": int(self.passed_count),
            "failed_count": int(self.failed_count),
            "duration_ms": round(float(self.duration_ms), 3),
            "commands_executed": list(self.commands_executed),
            "redacted_log_excerpt": self.redacted_log_excerpt,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "VerificationReport":
        return cls(
            tier=int(data["tier"]),
            runner_kind=str(data["runner_kind"]),
            status=str(data["status"]),
            exit_code=int(data["exit_code"]),
            passed_count=int(data["passed_count"]),
            failed_count=int(data["failed_count"]),
            duration_ms=float(data["duration_ms"]),
            commands_executed=tuple(str(x) for x in data["commands_executed"]),
            redacted_log_excerpt=str(data["redacted_log_excerpt"]),
        )


@dataclass(frozen=True)
class ReviewVerdict:
    reviewer_name: str
    verdict: str
    summary: str
    findings: tuple[str, ...] = ()
    cost_usd: float = 0.0
    latency_ms: float = 0.0

    def __post_init__(self) -> None:
        if self.reviewer_name not in ALLOWED_REVIEWER_NAMES:
            raise CodeChangeValidationError(f"invalid reviewer_name: {self.reviewer_name!r}")
        if self.verdict not in ALLOWED_REVIEW_VERDICTS:
            raise CodeChangeValidationError(f"invalid review verdict: {self.verdict!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "reviewer_name": self.reviewer_name,
            "verdict": self.verdict,
            "summary": self.summary,
            "findings": list(self.findings),
            "cost_usd": round(float(self.cost_usd), 6),
            "latency_ms": round(float(self.latency_ms), 3),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ReviewVerdict":
        return cls(
            reviewer_name=str(data["reviewer_name"]),
            verdict=str(data["verdict"]),
            summary=str(data["summary"]),
            findings=tuple(str(x) for x in data.get("findings", ())),
            cost_usd=float(data.get("cost_usd", 0.0)),
            latency_ms=float(data.get("latency_ms", 0.0)),
        )


@dataclass(frozen=True)
class LlmCallTelemetry:
    role: str
    model_name: str
    iteration: int
    prompt_tokens: int
    completion_tokens: int
    cost_usd: float
    latency_ms: float

    def __post_init__(self) -> None:
        if self.role not in ALLOWED_TELEMETRY_ROLES:
            raise CodeChangeValidationError(f"invalid telemetry role: {self.role!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "role": self.role,
            "model_name": self.model_name,
            "iteration": int(self.iteration),
            "prompt_tokens": int(self.prompt_tokens),
            "completion_tokens": int(self.completion_tokens),
            "cost_usd": round(float(self.cost_usd), 6),
            "latency_ms": round(float(self.latency_ms), 3),
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "LlmCallTelemetry":
        return cls(
            role=str(data["role"]),
            model_name=str(data["model_name"]),
            iteration=int(data["iteration"]),
            prompt_tokens=int(data["prompt_tokens"]),
            completion_tokens=int(data["completion_tokens"]),
            cost_usd=float(data["cost_usd"]),
            latency_ms=float(data["latency_ms"]),
        )


@dataclass(frozen=True)
class FileEditOperation:
    """Structured file modification operation applied safely inside the feature workspace."""

    action: str  # "create" | "replace" | "delete"
    file_path: str
    content: str = ""
    target: str = ""


@dataclass(frozen=True)
class PatchProposal:
    """Candidate change returned by PatchGeneratorPort (either file_edits or unified_diff)."""

    summary: str
    file_edits: tuple[FileEditOperation, ...] = ()
    unified_diff: str = ""
    telemetry: tuple[LlmCallTelemetry, ...] = ()


@dataclass(frozen=True)
class CodeChangeRevision:
    revision_id: str
    request_id: str
    trace_id: str
    tenant_id: str
    product_id: str
    repo_id: str
    feature_branch: str
    revision_number: int
    base_commit_sha: str
    diff_digest: str
    unified_diff: str
    changed_files: tuple[str, ...]
    changed_lines: int
    diff_guard: DiffGuardResult
    tier1_report: VerificationReport | None
    tier2_report: VerificationReport | None
    review_reports: tuple[ReviewVerdict, ...]
    llm_telemetry: tuple[LlmCallTelemetry, ...]
    total_cost_usd: float
    status: str
    escalation_reason: str | None
    created_at: str

    def __post_init__(self) -> None:
        if self.status not in ALLOWED_REVISION_STATUSES:
            raise CodeChangeValidationError(f"invalid revision status: {self.status!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "revision_id": self.revision_id,
            "request_id": self.request_id,
            "trace_id": self.trace_id,
            "tenant_id": self.tenant_id,
            "product_id": self.product_id,
            "repo_id": self.repo_id,
            "feature_branch": self.feature_branch,
            "revision_number": int(self.revision_number),
            "base_commit_sha": self.base_commit_sha,
            "diff_digest": self.diff_digest,
            "unified_diff": self.unified_diff,
            "changed_files": list(self.changed_files),
            "changed_lines": int(self.changed_lines),
            "diff_guard": self.diff_guard.to_dict(),
            "tier1_report": self.tier1_report.to_dict() if self.tier1_report is not None else None,
            "tier2_report": self.tier2_report.to_dict() if self.tier2_report is not None else None,
            "review_reports": [r.to_dict() for r in self.review_reports],
            "llm_telemetry": [t.to_dict() for t in self.llm_telemetry],
            "total_cost_usd": round(float(self.total_cost_usd), 6),
            "status": self.status,
            "escalation_reason": self.escalation_reason,
            "created_at": self.created_at,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "CodeChangeRevision":
        return cls(
            revision_id=str(data["revision_id"]),
            request_id=str(data["request_id"]),
            trace_id=str(data["trace_id"]),
            tenant_id=str(data["tenant_id"]),
            product_id=str(data["product_id"]),
            repo_id=str(data["repo_id"]),
            feature_branch=str(data["feature_branch"]),
            revision_number=int(data["revision_number"]),
            base_commit_sha=str(data["base_commit_sha"]),
            diff_digest=str(data["diff_digest"]),
            unified_diff=str(data["unified_diff"]),
            changed_files=tuple(str(x) for x in data["changed_files"]),
            changed_lines=int(data["changed_lines"]),
            diff_guard=DiffGuardResult.from_dict(data["diff_guard"]),
            tier1_report=VerificationReport.from_dict(data["tier1_report"]) if data.get("tier1_report") else None,
            tier2_report=VerificationReport.from_dict(data["tier2_report"]) if data.get("tier2_report") else None,
            review_reports=tuple(ReviewVerdict.from_dict(r) for r in data.get("review_reports", ())),
            llm_telemetry=tuple(LlmCallTelemetry.from_dict(t) for t in data.get("llm_telemetry", ())),
            total_cost_usd=float(data["total_cost_usd"]),
            status=str(data["status"]),
            escalation_reason=data.get("escalation_reason"),
            created_at=str(data["created_at"]),
        )

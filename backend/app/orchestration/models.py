from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import json
from pathlib import PurePosixPath
import re
from typing import Any

ENVIRONMENTS = {"local", "sandbox", "staging", "production"}
RUN_STATES = {
    "queued",
    "running",
    "initialized",
    "generating",
    "validating",
    "needs_clarification",
    "revision_required",
    "review",
    "validation_failed",
    "approved",
    "rejected",
    "cancelled",
    "expired",
    "published",
}
ORCHESTRATOR_ACTIONS = {
    "dispatch_generation",
    "dispatch_reviews",
    "request_revision",
    "request_clarification",
    "advance_to_human_review",
    "escalate_failure",
}
GUARDRAIL_STATUSES = {"accepted", "rejected_by_guardrail"}
FINDING_CATEGORIES = {
    "deterministic_safety",
    "contract",
    "security",
    "testing",
    "optimization",
    "quality",
    "compliance",
    "documentation",
}
FINDING_SEVERITIES = {"blocking", "advisory"}
REVIEWER_KINDS = {"deterministic", "agent"}
REVIEW_VERDICTS = {"approved", "changes_requested", "rejected"}
GATE_OUTCOMES = {"ready_for_human_review", "revision_required", "validation_failed"}
HUMAN_DECISIONS = {"approved", "rejected"}
RISK_LEVELS = {"read_only", "sensitive_read", "write", "irreversible"}

DEFAULT_MANDATORY_DETERMINISTIC_CHECKS = (
    "contract_validation",
    "static_safety",
    "sandbox_tests",
)
DEFAULT_MANDATORY_REVIEWER_ROLES = (
    "security_reviewer",
    "optimization_reviewer",
)
DEFAULT_PRIORITY_ORDER = (
    "deterministic_safety",
    "contract",
    "security",
    "testing",
    "optimization",
    "quality",
    "compliance",
    "documentation",
)

_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")
_ROLE_RE = re.compile(r"^[a-z][a-z0-9_]{2,63}$")


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def stable_prefixed_id(prefix: str, parts: list[Any]) -> str:
    payload = json.dumps(parts, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]
    return f"{prefix}_{digest}"


def compute_revision_digest(
    *,
    proposal_id: str,
    source_commit: str,
    graph_id: str,
    revision_number: int,
    manifest: dict[str, Any],
    source_files: dict[str, str],
    test_files: dict[str, str],
) -> str:
    canonical = json.dumps(
        {
            "proposal_id": proposal_id,
            "source_commit": source_commit,
            "graph_id": graph_id,
            "revision_number": revision_number,
            "manifest": manifest,
            "source_files": source_files,
            "test_files": test_files,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def validate_relative_file_map(files: dict[str, str], label: str) -> None:
    if not files:
        raise ValueError(f"{label} must contain at least one file")
    for raw_path, content in files.items():
        if not raw_path or raw_path.startswith("/") or raw_path.startswith("\\"):
            raise ValueError(f"{label} path must be relative: {raw_path!r}")
        if ":" in raw_path.split("/", 1)[0]:
            raise ValueError(f"{label} path must not contain a drive prefix: {raw_path!r}")
        posix = PurePosixPath(raw_path.replace("\\", "/"))
        if ".." in posix.parts:
            raise ValueError(f"{label} path must not escape root with '..': {raw_path!r}")
        if not isinstance(content, str):
            raise ValueError(f"{label} content for {raw_path!r} must be a string")


@dataclass(frozen=True)
class ReviewerPolicy:
    policy_id: str = "default_provisioning_policy"
    mandatory_deterministic_checks: tuple[str, ...] = DEFAULT_MANDATORY_DETERMINISTIC_CHECKS
    mandatory_reviewer_roles: tuple[str, ...] = DEFAULT_MANDATORY_REVIEWER_ROLES
    max_iterations: int = 3
    step_timeout_seconds: float = 30.0
    total_timeout_seconds: float = 120.0
    max_budget_units: int = 20
    priority_order: tuple[str, ...] = DEFAULT_PRIORITY_ORDER
    require_human_approval: bool = True

    def __post_init__(self) -> None:
        if not self.policy_id:
            raise ValueError("policy_id must be non-empty")
        if not self.mandatory_deterministic_checks:
            raise ValueError("mandatory_deterministic_checks must be non-empty")
        if not self.mandatory_reviewer_roles:
            raise ValueError("mandatory_reviewer_roles must be non-empty")
        if not (1 <= self.max_iterations <= 10):
            raise ValueError("max_iterations must be between 1 and 10")
        if self.step_timeout_seconds <= 0:
            raise ValueError("step_timeout_seconds must be > 0")
        if self.total_timeout_seconds <= 0:
            raise ValueError("total_timeout_seconds must be > 0")
        if self.max_budget_units < 1:
            raise ValueError("max_budget_units must be >= 1")
        if not self.priority_order:
            raise ValueError("priority_order must be non-empty")
        if not self.require_human_approval:
            raise ValueError("require_human_approval must remain True for this release")

    def priority_rank(self, category: str) -> int:
        try:
            return self.priority_order.index(category)
        except ValueError:
            return len(self.priority_order)

    def to_dict(self) -> dict[str, Any]:
        return {
            "policy_id": self.policy_id,
            "mandatory_deterministic_checks": list(self.mandatory_deterministic_checks),
            "mandatory_reviewer_roles": list(self.mandatory_reviewer_roles),
            "max_iterations": self.max_iterations,
            "step_timeout_seconds": self.step_timeout_seconds,
            "total_timeout_seconds": self.total_timeout_seconds,
            "max_budget_units": self.max_budget_units,
            "priority_order": list(self.priority_order),
            "require_human_approval": self.require_human_approval,
        }


@dataclass(frozen=True)
class ArtifactRevision:
    artifact_id: str
    artifact_version: str
    revision_number: int
    proposal_id: str
    graph_id: str
    source_commit: str
    source_files: dict[str, str]
    test_files: dict[str, str]
    manifest: dict[str, Any]
    package_digest: str
    created_by: str
    created_at: str = field(default_factory=utc_now_iso)
    addressed_finding_ids: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if len(self.artifact_id) < 8:
            raise ValueError("artifact_id must be at least 8 characters")
        if self.revision_number < 1:
            raise ValueError("revision_number must be >= 1")
        if len(self.proposal_id) < 8 or len(self.graph_id) < 8 or not self.source_commit:
            raise ValueError("artifact revision requires proposal_id, graph_id, and source_commit")
        validate_relative_file_map(self.source_files, "source_files")
        validate_relative_file_map(self.test_files, "test_files")
        required_manifest = ("name", "permissions", "data_sources", "risk_level", "input_schema", "output_schema")
        missing = [k for k in required_manifest if k not in self.manifest]
        if missing:
            raise ValueError(f"manifest missing required keys: {', '.join(missing)}")
        if self.manifest["risk_level"] not in RISK_LEVELS:
            raise ValueError(f"invalid manifest risk_level: {self.manifest['risk_level']}")
        if not _HEX64_RE.match(self.package_digest):
            raise ValueError("package_digest must be a 64-character lowercase SHA-256 hex digest")
        expected = compute_revision_digest(
            proposal_id=self.proposal_id,
            source_commit=self.source_commit,
            graph_id=self.graph_id,
            revision_number=self.revision_number,
            manifest=self.manifest,
            source_files=self.source_files,
            test_files=self.test_files,
        )
        if self.package_digest != expected:
            raise ValueError("package_digest does not match canonical artifact revision content")

    @classmethod
    def create(
        cls,
        *,
        artifact_id: str,
        artifact_version: str,
        revision_number: int,
        proposal_id: str,
        graph_id: str,
        source_commit: str,
        source_files: dict[str, str],
        test_files: dict[str, str],
        manifest: dict[str, Any],
        created_by: str,
        addressed_finding_ids: tuple[str, ...] = (),
        created_at: str | None = None,
    ) -> ArtifactRevision:
        digest = compute_revision_digest(
            proposal_id=proposal_id,
            source_commit=source_commit,
            graph_id=graph_id,
            revision_number=revision_number,
            manifest=manifest,
            source_files=source_files,
            test_files=test_files,
        )
        return cls(
            artifact_id=artifact_id,
            artifact_version=artifact_version,
            revision_number=revision_number,
            proposal_id=proposal_id,
            graph_id=graph_id,
            source_commit=source_commit,
            source_files=dict(source_files),
            test_files=dict(test_files),
            manifest=dict(manifest),
            package_digest=digest,
            created_by=created_by,
            created_at=created_at or utc_now_iso(),
            addressed_finding_ids=tuple(addressed_finding_ids),
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "artifact_id": self.artifact_id,
            "artifact_version": self.artifact_version,
            "revision_number": self.revision_number,
            "proposal_id": self.proposal_id,
            "graph_id": self.graph_id,
            "source_commit": self.source_commit,
            "source_files": dict(self.source_files),
            "test_files": dict(self.test_files),
            "manifest": dict(self.manifest),
            "package_digest": self.package_digest,
            "addressed_finding_ids": list(self.addressed_finding_ids),
            "created_by": self.created_by,
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class ReviewFinding:
    finding_id: str
    category: str
    severity: str
    target: str
    rationale: str
    remediation: str
    rule_id: str = ""

    def __post_init__(self) -> None:
        if len(self.finding_id) < 4:
            raise ValueError("finding_id must be at least 4 characters")
        if self.category not in FINDING_CATEGORIES:
            raise ValueError(f"unsupported finding category: {self.category}")
        if self.severity not in FINDING_SEVERITIES:
            raise ValueError(f"unsupported finding severity: {self.severity}")
        if not self.target or not self.rationale or not self.remediation:
            raise ValueError("finding requires non-empty target, rationale, and remediation")

    def to_dict(self) -> dict[str, Any]:
        payload = {
            "finding_id": self.finding_id,
            "category": self.category,
            "severity": self.severity,
            "target": self.target,
            "rationale": self.rationale,
            "remediation": self.remediation,
        }
        if self.rule_id:
            payload["rule_id"] = self.rule_id
        return payload


@dataclass(frozen=True)
class ReviewReport:
    report_id: str
    run_id: str
    artifact_id: str
    revision_number: int
    package_digest: str
    reviewer_role: str
    reviewer_kind: str
    verdict: str
    findings: tuple[ReviewFinding, ...]
    summary: str
    duration_ms: float
    created_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if len(self.report_id) < 4 or len(self.run_id) < 4 or len(self.artifact_id) < 8:
            raise ValueError("review report requires valid report_id, run_id, and artifact_id")
        if self.revision_number < 1:
            raise ValueError("revision_number must be >= 1")
        if not _HEX64_RE.match(self.package_digest):
            raise ValueError("package_digest must be a 64-character lowercase hex digest")
        if not _ROLE_RE.match(self.reviewer_role):
            raise ValueError(f"invalid reviewer_role: {self.reviewer_role!r}")
        if self.reviewer_kind not in REVIEWER_KINDS:
            raise ValueError(f"invalid reviewer_kind: {self.reviewer_kind!r}")
        if self.verdict not in REVIEW_VERDICTS:
            raise ValueError(f"invalid verdict: {self.verdict!r}")
        if self.duration_ms < 0:
            raise ValueError("duration_ms must be >= 0")
        if not self.summary:
            raise ValueError("summary must be non-empty")
        has_blocking = any(f.severity == "blocking" for f in self.findings)
        if self.verdict == "approved" and has_blocking:
            raise ValueError("verdict 'approved' is forbidden when blocking findings exist")

    @property
    def blocking_findings(self) -> tuple[ReviewFinding, ...]:
        return tuple(f for f in self.findings if f.severity == "blocking")

    @property
    def advisory_findings(self) -> tuple[ReviewFinding, ...]:
        return tuple(f for f in self.findings if f.severity == "advisory")

    def to_dict(self) -> dict[str, Any]:
        return {
            "report_id": self.report_id,
            "run_id": self.run_id,
            "artifact_id": self.artifact_id,
            "revision_number": self.revision_number,
            "package_digest": self.package_digest,
            "reviewer_role": self.reviewer_role,
            "reviewer_kind": self.reviewer_kind,
            "verdict": self.verdict,
            "findings": [f.to_dict() for f in self.findings],
            "summary": self.summary,
            "duration_ms": self.duration_ms,
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class ConsolidatedGateDecision:
    gate_id: str
    run_id: str
    artifact_id: str
    revision_number: int
    package_digest: str
    reports: tuple[ReviewReport, ...]
    outcome: str
    blocking_findings: tuple[ReviewFinding, ...]
    advisory_findings: tuple[ReviewFinding, ...]
    conflicts_detected: tuple[str, ...]
    passed_deterministic: bool
    passed_agent_reviews: bool
    created_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if self.outcome not in GATE_OUTCOMES:
            raise ValueError(f"invalid gate outcome: {self.outcome}")
        if self.outcome == "ready_for_human_review":
            if not (self.passed_deterministic and self.passed_agent_reviews) or self.blocking_findings:
                raise ValueError("ready_for_human_review requires passing deterministic + agent reviews and 0 blocking findings")

    def to_dict(self) -> dict[str, Any]:
        return {
            "gate_id": self.gate_id,
            "run_id": self.run_id,
            "artifact_id": self.artifact_id,
            "revision_number": self.revision_number,
            "package_digest": self.package_digest,
            "reports": [r.to_dict() for r in self.reports],
            "outcome": self.outcome,
            "blocking_findings": [f.to_dict() for f in self.blocking_findings],
            "advisory_findings": [f.to_dict() for f in self.advisory_findings],
            "conflicts_detected": list(self.conflicts_detected),
            "passed_deterministic": self.passed_deterministic,
            "passed_agent_reviews": self.passed_agent_reviews,
            "created_at": self.created_at,
        }


@dataclass(frozen=True)
class OrchestratorDecision:
    decision_id: str
    run_id: str
    step_number: int
    orchestrator_agent_id: str
    action: str
    rationale: str
    guardrail_status: str = "accepted"
    guardrail_note: str = ""
    selected_optional_reviewers: tuple[str, ...] = ()
    remediation_brief: str = ""
    executive_summary: str = ""
    conflict_resolution_rationale: str = ""
    clarification_payload: Any | None = None
    created_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if len(self.decision_id) < 4 or len(self.run_id) < 4:
            raise ValueError("orchestrator decision requires decision_id and run_id")
        if self.step_number < 1:
            raise ValueError("step_number must be >= 1")
        if not self.orchestrator_agent_id or not self.rationale:
            raise ValueError("orchestrator_agent_id and rationale are required")
        if self.action not in ORCHESTRATOR_ACTIONS:
            raise ValueError(f"invalid orchestrator action: {self.action!r}")
        if self.guardrail_status not in GUARDRAIL_STATUSES:
            raise ValueError(f"invalid guardrail_status: {self.guardrail_status!r}")

    def to_dict(self) -> dict[str, Any]:
        return {
            "decision_id": self.decision_id,
            "run_id": self.run_id,
            "step_number": self.step_number,
            "orchestrator_agent_id": self.orchestrator_agent_id,
            "action": self.action,
            "rationale": self.rationale,
            "selected_optional_reviewers": list(self.selected_optional_reviewers),
            "remediation_brief": self.remediation_brief,
            "executive_summary": self.executive_summary,
            "guardrail_status": self.guardrail_status,
            "guardrail_note": self.guardrail_note,
            "created_at": self.created_at,
        }

    def to_persisted_dict(self) -> dict[str, Any]:
        payload = self.to_dict()
        payload["conflict_resolution_rationale"] = self.conflict_resolution_rationale
        return payload


@dataclass(frozen=True)
class HumanApprovalDecision:
    decision_id: str
    run_id: str
    artifact_id: str
    revision_number: int
    package_digest: str
    gate_id: str
    decision: str
    decided_by: str
    rationale: str
    decided_at: str = field(default_factory=utc_now_iso)

    def __post_init__(self) -> None:
        if self.decision not in HUMAN_DECISIONS:
            raise ValueError(f"invalid human decision: {self.decision!r}")
        if not self.decided_by:
            raise ValueError("decided_by is required")
        if self.decision == "rejected" and not self.rationale.strip():
            raise ValueError("rationale is required when rejecting an artifact")
        if not _HEX64_RE.match(self.package_digest):
            raise ValueError("package_digest must be a 64-character lowercase hex digest")

    def to_dict(self) -> dict[str, Any]:
        return {
            "decision_id": self.decision_id,
            "run_id": self.run_id,
            "artifact_id": self.artifact_id,
            "revision_number": self.revision_number,
            "package_digest": self.package_digest,
            "gate_id": self.gate_id,
            "decision": self.decision,
            "decided_by": self.decided_by,
            "rationale": self.rationale,
            "decided_at": self.decided_at,
        }


@dataclass
class ProvisioningRun:
    run_id: str
    trace_id: str
    customer_id: str
    product_id: str
    environment: str
    proposal_id: str
    graph_id: str
    source_commit: str
    policy: ReviewerPolicy
    orchestrator_agent_id: str
    state: str = "initialized"
    current_iteration: int = 0
    budget_units_used: int = 0
    orchestrator_decisions: list[OrchestratorDecision] = field(default_factory=list)
    revisions: list[ArtifactRevision] = field(default_factory=list)
    gate_decisions: list[ConsolidatedGateDecision] = field(default_factory=list)
    human_decision: HumanApprovalDecision | None = None
    escalation_required: bool = False
    escalation_reason: str = ""
    started_at: str = field(default_factory=utc_now_iso)
    completed_at: str = ""
    requested_by: str = "system"
    risk_tier: str = "standard"
    request_text: str = ""
    last_checkpoint_stage: str = "initialized"
    review_expires_at: str | None = None
    clarification_expires_at: str | None = None
    clarifications: list[Any] = field(default_factory=list)
    total_tokens_used: int = 0
    total_estimated_cost_usd: float = 0.0
    max_cost_usd: float = 5.0
    telemetry: list[Any] = field(default_factory=list)
    version_lock: int = 1
    active_elapsed_seconds: float = 0.0

    def __post_init__(self) -> None:
        if self.environment not in ENVIRONMENTS:
            raise ValueError(f"unsupported environment: {self.environment!r}")
        if self.state not in RUN_STATES:
            raise ValueError(f"unsupported run state: {self.state!r}")
        if self.current_iteration < 0 or self.current_iteration > self.policy.max_iterations:
            raise ValueError("current_iteration must satisfy 0 <= current_iteration <= policy.max_iterations")
        if not self.customer_id or not self.product_id or not self.orchestrator_agent_id:
            raise ValueError("customer_id, product_id, and orchestrator_agent_id are required")
        if self.risk_tier not in {"low", "standard", "high"}:
            raise ValueError(f"unsupported risk_tier: {self.risk_tier!r}")
        if self.max_cost_usd <= 0:
            raise ValueError("max_cost_usd must be > 0")
        if self.version_lock < 1:
            raise ValueError("version_lock must be >= 1")

    @property
    def latest_revision(self) -> ArtifactRevision | None:
        return self.revisions[-1] if self.revisions else None

    @property
    def latest_gate(self) -> ConsolidatedGateDecision | None:
        return self.gate_decisions[-1] if self.gate_decisions else None

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "run_id": self.run_id,
            "trace_id": self.trace_id,
            "customer_id": self.customer_id,
            "product_id": self.product_id,
            "environment": self.environment,
            "proposal_id": self.proposal_id,
            "graph_id": self.graph_id,
            "source_commit": self.source_commit,
            "policy": self.policy.to_dict(),
            "state": self.state,
            "current_iteration": self.current_iteration,
            "orchestrator_agent_id": self.orchestrator_agent_id,
            "orchestrator_decisions": [d.to_dict() for d in self.orchestrator_decisions],
            "revisions": [r.to_dict() for r in self.revisions],
            "gate_decisions": [g.to_dict() for g in self.gate_decisions],
            "human_decision": self.human_decision.to_dict() if self.human_decision else None,
            "escalation_required": self.escalation_required,
            "escalation_reason": self.escalation_reason,
            "started_at": self.started_at,
        }
        if self.completed_at:
            payload["completed_at"] = self.completed_at
        return payload

    def to_persisted_dict(self) -> dict[str, Any]:
        payload = self.to_dict()
        payload["orchestrator_decisions"] = [d.to_persisted_dict() for d in self.orchestrator_decisions]
        payload["requested_by"] = self.requested_by
        payload["risk_tier"] = self.risk_tier
        payload["request_text"] = self.request_text
        payload["last_checkpoint_stage"] = self.last_checkpoint_stage
        payload["review_expires_at"] = self.review_expires_at
        payload["clarification_expires_at"] = self.clarification_expires_at
        payload["clarifications"] = [
            c.to_dict() if hasattr(c, "to_dict") else dict(c) for c in self.clarifications
        ]
        payload["telemetry"] = [
            t.to_dict() if hasattr(t, "to_dict") else dict(t) for t in self.telemetry
        ]
        payload["total_tokens_used"] = self.total_tokens_used
        payload["total_estimated_cost_usd"] = round(self.total_estimated_cost_usd, 6)
        payload["max_cost_usd"] = self.max_cost_usd
        payload["version_lock"] = self.version_lock
        return payload

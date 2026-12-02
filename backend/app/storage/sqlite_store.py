from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import threading
from typing import Any

from backend.app.audit.events import AuditEvent, redact_text, redact_value
from backend.app.llm.models import EscalationPayload, ModelInvocationTelemetry
from backend.app.orchestration.guardrails import ProvisioningGuardrails
from backend.app.orchestration.models import (
    ArtifactRevision,
    ConsolidatedGateDecision,
    HumanApprovalDecision,
    OrchestratorDecision,
    ProvisioningRun,
    ReviewFinding,
    ReviewReport,
    ReviewerPolicy,
    stable_prefixed_id,
    utc_now_iso,
)
from backend.app.provisioning.models import ToolProposal

FORBIDDEN_TELEMETRY_KEYS = {"raw_prompt", "raw_response", "system_prompt", "user_payload"}


class NotFoundError(LookupError):
    """Raised when a requested provisioning run or sub-resource does not exist."""


class ConflictError(RuntimeError):
    """Raised on invalid state transitions, digest mismatch, expiration, or concurrent races."""


class FourEyesViolationError(PermissionError):
    """Raised when an approver attempts self-approval in a four-eyes enforced environment."""


class SqliteAuditSink:
    """AuditSink backed by `SqliteProvisioningStore`, drop-in compatible with `InMemoryAuditSink`."""

    def __init__(self, store: SqliteProvisioningStore) -> None:
        self._store = store

    def append(self, event: AuditEvent) -> None:
        self._store.append_audit_event(event)

    def by_trace(self, trace_id: str) -> list[dict[str, Any]]:
        return self._store.list_audit_events(trace_id)


def _deserialize_proposal(data: dict[str, Any] | None) -> ToolProposal | None:
    if not data:
        return None
    return ToolProposal(
        proposal_id=str(data["proposal_id"]),
        name=str(data["name"]),
        description=str(data["description"]),
        input_schema=dict(data["input_schema"]),
        output_schema=dict(data["output_schema"]),
        permissions=list(data["permissions"]),
        data_sources=list(data["data_sources"]),
        risk_level=str(data["risk_level"]),
        graph_references=list(data["graph_references"]),
        assumptions=list(data.get("assumptions", [])),
        lifecycle_state=str(data.get("lifecycle_state", "draft")),
        provenance=dict(data.get("provenance", {})),
    )


def _deserialize_finding(data: dict[str, Any]) -> ReviewFinding:
    return ReviewFinding(
        finding_id=str(data["finding_id"]),
        category=str(data["category"]),
        severity=str(data["severity"]),
        target=str(data["target"]),
        rationale=str(data["rationale"]),
        remediation=str(data["remediation"]),
        rule_id=str(data.get("rule_id", "")),
    )


def _deserialize_report(data: dict[str, Any]) -> ReviewReport:
    return ReviewReport(
        report_id=str(data["report_id"]),
        run_id=str(data["run_id"]),
        artifact_id=str(data["artifact_id"]),
        revision_number=int(data["revision_number"]),
        package_digest=str(data["package_digest"]),
        reviewer_role=str(data["reviewer_role"]),
        reviewer_kind=str(data["reviewer_kind"]),
        verdict=str(data["verdict"]),
        findings=tuple(_deserialize_finding(f) for f in data.get("findings", [])),
        summary=str(data["summary"]),
        duration_ms=float(data["duration_ms"]),
        created_at=str(data["created_at"]),
    )


def _deserialize_gate(data: dict[str, Any]) -> ConsolidatedGateDecision:
    return ConsolidatedGateDecision(
        gate_id=str(data["gate_id"]),
        run_id=str(data["run_id"]),
        artifact_id=str(data["artifact_id"]),
        revision_number=int(data["revision_number"]),
        package_digest=str(data["package_digest"]),
        reports=tuple(_deserialize_report(r) for r in data.get("reports", [])),
        outcome=str(data["outcome"]),
        blocking_findings=tuple(_deserialize_finding(f) for f in data.get("blocking_findings", [])),
        advisory_findings=tuple(_deserialize_finding(f) for f in data.get("advisory_findings", [])),
        conflicts_detected=tuple(str(c) for c in data.get("conflicts_detected", [])),
        passed_deterministic=bool(data["passed_deterministic"]),
        passed_agent_reviews=bool(data["passed_agent_reviews"]),
        created_at=str(data["created_at"]),
    )


def _deserialize_revision(data: dict[str, Any]) -> ArtifactRevision:
    return ArtifactRevision(
        artifact_id=str(data["artifact_id"]),
        artifact_version=str(data["artifact_version"]),
        revision_number=int(data["revision_number"]),
        proposal_id=str(data["proposal_id"]),
        graph_id=str(data["graph_id"]),
        source_commit=str(data["source_commit"]),
        source_files={str(k): str(v) for k, v in data["source_files"].items()},
        test_files={str(k): str(v) for k, v in data["test_files"].items()},
        manifest=dict(data["manifest"]),
        package_digest=str(data["package_digest"]),
        created_by=str(data["created_by"]),
        created_at=str(data["created_at"]),
        addressed_finding_ids=tuple(str(fid) for fid in data.get("addressed_finding_ids", [])),
    )


def _deserialize_orchestrator_decision(data: dict[str, Any]) -> OrchestratorDecision:
    return OrchestratorDecision(
        decision_id=str(data["decision_id"]),
        run_id=str(data["run_id"]),
        step_number=int(data["step_number"]),
        orchestrator_agent_id=str(data["orchestrator_agent_id"]),
        action=str(data["action"]),
        rationale=str(data["rationale"]),
        guardrail_status=str(data.get("guardrail_status", "accepted")),
        guardrail_note=str(data.get("guardrail_note", "")),
        selected_optional_reviewers=tuple(str(r) for r in data.get("selected_optional_reviewers", [])),
        remediation_brief=str(data.get("remediation_brief", "")),
        executive_summary=str(data.get("executive_summary", "")),
        conflict_resolution_rationale=str(data.get("conflict_resolution_rationale", "")),
        created_at=str(data["created_at"]),
    )


def _deserialize_human_decision(data: dict[str, Any] | None) -> HumanApprovalDecision | None:
    if not data:
        return None
    return HumanApprovalDecision(
        decision_id=str(data["decision_id"]),
        run_id=str(data["run_id"]),
        artifact_id=str(data["artifact_id"]),
        revision_number=int(data["revision_number"]),
        package_digest=str(data["package_digest"]),
        gate_id=str(data["gate_id"]),
        decision=str(data["decision"]),
        decided_by=str(data["decided_by"]),
        rationale=str(data["rationale"]),
        decided_at=str(data["decided_at"]),
    )


def _deserialize_escalation(data: dict[str, Any]) -> EscalationPayload:
    return EscalationPayload(
        escalation_id=str(data["escalation_id"]),
        escalation_type=str(data["escalation_type"]),
        blocking_reason=str(data["blocking_reason"]),
        missing_evidence_items=tuple(str(x) for x in data.get("missing_evidence_items", [])),
        concrete_questions_for_human=tuple(str(q) for q in data.get("concrete_questions_for_human", [])),
        conflict_resolution_rationale=str(data.get("conflict_resolution_rationale", "")),
        answered_by=data.get("answered_by"),
        answers={str(k): str(v) for k, v in (data.get("answers") or {}).items()},
        answered_at=data.get("answered_at"),
        expires_at=str(data["expires_at"]),
    )


def _deserialize_telemetry(data: dict[str, Any]) -> ModelInvocationTelemetry:
    return ModelInvocationTelemetry(
        invocation_id=str(data["invocation_id"]),
        run_id=str(data["run_id"]),
        trace_id=str(data["trace_id"]),
        role=str(data["role"]),
        model_profile_id=str(data["model_profile_id"]),
        provider=str(data["provider"]),
        model_version=str(data["model_version"]),
        prompt_template_version=str(data["prompt_template_version"]),
        used_backup_failover=bool(data["used_backup_failover"]),
        input_tokens=int(data["input_tokens"]),
        output_tokens=int(data["output_tokens"]),
        estimated_cost_usd=float(data["estimated_cost_usd"]),
        latency_ms=float(data["latency_ms"]),
        format_retry_count=int(data["format_retry_count"]),
        transient_retry_count=int(data["transient_retry_count"]),
        contract_valid=bool(data["contract_valid"]),
        outcome=str(data["outcome"]),
        reasoning_summary=str(data["reasoning_summary"]),
        created_at=str(data["created_at"]),
    )


def _deserialize_run(
    data: dict[str, Any],
    *,
    budget_units_used: int = 0,
    active_elapsed_seconds: float = 0.0,
    telemetry_rows: list[ModelInvocationTelemetry] | None = None,
) -> ProvisioningRun:
    pol = data["policy"]
    policy = ReviewerPolicy(
        policy_id=str(pol["policy_id"]),
        mandatory_deterministic_checks=tuple(str(x) for x in pol["mandatory_deterministic_checks"]),
        mandatory_reviewer_roles=tuple(str(x) for x in pol["mandatory_reviewer_roles"]),
        max_iterations=int(pol["max_iterations"]),
        step_timeout_seconds=float(pol["step_timeout_seconds"]),
        total_timeout_seconds=float(pol["total_timeout_seconds"]),
        max_budget_units=int(pol["max_budget_units"]),
        priority_order=tuple(str(x) for x in pol["priority_order"]),
        require_human_approval=bool(pol["require_human_approval"]),
    )
    telemetry = (
        list(telemetry_rows)
        if telemetry_rows is not None
        else [_deserialize_telemetry(t) for t in data.get("telemetry", [])]
    )
    return ProvisioningRun(
        run_id=str(data["run_id"]),
        trace_id=str(data["trace_id"]),
        customer_id=str(data["customer_id"]),
        product_id=str(data["product_id"]),
        environment=str(data["environment"]),
        proposal_id=str(data["proposal_id"]),
        graph_id=str(data["graph_id"]),
        source_commit=str(data["source_commit"]),
        policy=policy,
        orchestrator_agent_id=str(data["orchestrator_agent_id"]),
        state=str(data["state"]),
        current_iteration=int(data["current_iteration"]),
        budget_units_used=int(budget_units_used),
        orchestrator_decisions=[_deserialize_orchestrator_decision(d) for d in data.get("orchestrator_decisions", [])],
        revisions=[_deserialize_revision(r) for r in data.get("revisions", [])],
        gate_decisions=[_deserialize_gate(g) for g in data.get("gate_decisions", [])],
        human_decision=_deserialize_human_decision(data.get("human_decision")),
        escalation_required=bool(data.get("escalation_required", False)),
        escalation_reason=str(data.get("escalation_reason", "")),
        started_at=str(data["started_at"]),
        completed_at=str(data.get("completed_at", "")),
        requested_by=str(data.get("requested_by", "system")),
        risk_tier=str(data.get("risk_tier", "standard")),
        request_text=str(data.get("request_text", "")),
        last_checkpoint_stage=str(data.get("last_checkpoint_stage", "initialized")),
        review_expires_at=data.get("review_expires_at"),
        clarification_expires_at=data.get("clarification_expires_at"),
        clarifications=[_deserialize_escalation(c) for c in data.get("clarifications", [])],
        total_tokens_used=int(data.get("total_tokens_used", 0)),
        total_estimated_cost_usd=float(data.get("total_estimated_cost_usd", 0.0)),
        max_cost_usd=float(data.get("max_cost_usd", 5.0)),
        telemetry=telemetry,
        version_lock=int(data.get("version_lock", 1)),
        active_elapsed_seconds=float(active_elapsed_seconds),
    )


class SqliteProvisioningStore:
    """Durable SQLite WAL-mode persistence adapter conforming to `ProvisioningStorePort`."""

    def __init__(self, db_path: str | Path) -> None:
        self._is_memory = str(db_path) == ":memory:"
        self._db_path = ":memory:" if self._is_memory else str(Path(db_path))
        self._lock = threading.RLock()
        self._mem_conn: sqlite3.Connection | None = None
        if not self._is_memory:
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @property
    def db_path(self) -> str:
        return self._db_path

    def _connect(self) -> sqlite3.Connection:
        if self._is_memory:
            if self._mem_conn is None:
                conn = sqlite3.connect(":memory:", timeout=30.0, isolation_level=None, check_same_thread=False)
                conn.row_factory = sqlite3.Row
                conn.execute("PRAGMA foreign_keys=ON;")
                self._mem_conn = conn
            return self._mem_conn
        conn = sqlite3.connect(self._db_path, timeout=30.0, isolation_level=None, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=10000;")
        return conn

    def _close_if_needed(self, conn: sqlite3.Connection) -> None:
        if not self._is_memory:
            conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS provisioning_runs (
                        run_id TEXT PRIMARY KEY,
                        trace_id TEXT NOT NULL,
                        customer_id TEXT NOT NULL,
                        product_id TEXT NOT NULL,
                        environment TEXT NOT NULL,
                        state TEXT NOT NULL,
                        requested_by TEXT NOT NULL,
                        risk_tier TEXT NOT NULL,
                        last_checkpoint_stage TEXT NOT NULL,
                        review_expires_at TEXT,
                        clarification_expires_at TEXT,
                        budget_units_used INTEGER NOT NULL DEFAULT 0,
                        active_elapsed_seconds REAL NOT NULL DEFAULT 0.0,
                        version_lock INTEGER NOT NULL DEFAULT 1,
                        run_json TEXT NOT NULL,
                        proposal_json TEXT,
                        graph_json TEXT,
                        pending_remediation_brief TEXT NOT NULL DEFAULT '',
                        pending_finding_ids_json TEXT NOT NULL DEFAULT '[]',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );
                    """
                )
                existing_cols = {
                    row[1] for row in conn.execute("PRAGMA table_info(provisioning_runs);").fetchall()
                }
                if "active_elapsed_seconds" not in existing_cols:
                    conn.execute(
                        "ALTER TABLE provisioning_runs ADD COLUMN active_elapsed_seconds REAL NOT NULL DEFAULT 0.0;"
                    )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_runs_scope ON provisioning_runs(customer_id, product_id);"
                )
                conn.execute("CREATE INDEX IF NOT EXISTS idx_runs_state ON provisioning_runs(state);")
                conn.execute("CREATE INDEX IF NOT EXISTS idx_runs_trace ON provisioning_runs(trace_id);")
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS model_telemetry (
                        invocation_id TEXT PRIMARY KEY,
                        run_id TEXT NOT NULL,
                        trace_id TEXT NOT NULL,
                        role TEXT NOT NULL,
                        model_profile_id TEXT NOT NULL,
                        provider TEXT NOT NULL,
                        model_version TEXT NOT NULL,
                        prompt_template_version TEXT NOT NULL,
                        used_backup_failover INTEGER NOT NULL,
                        input_tokens INTEGER NOT NULL,
                        output_tokens INTEGER NOT NULL,
                        estimated_cost_usd REAL NOT NULL,
                        latency_ms REAL NOT NULL,
                        format_retry_count INTEGER NOT NULL,
                        transient_retry_count INTEGER NOT NULL,
                        contract_valid INTEGER NOT NULL,
                        outcome TEXT NOT NULL,
                        reasoning_summary TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (run_id) REFERENCES provisioning_runs(run_id) ON DELETE CASCADE
                    );
                    """
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_telemetry_run ON model_telemetry(run_id, created_at);"
                )
                conn.execute(
                    """
                    CREATE TABLE IF NOT EXISTS audit_events (
                        seq INTEGER PRIMARY KEY AUTOINCREMENT,
                        event_id TEXT NOT NULL,
                        trace_id TEXT NOT NULL,
                        action TEXT NOT NULL,
                        customer_id TEXT NOT NULL,
                        product_id TEXT NOT NULL,
                        actor TEXT NOT NULL,
                        occurred_at TEXT NOT NULL,
                        event_json TEXT NOT NULL
                    );
                    """
                )
                conn.execute("CREATE INDEX IF NOT EXISTS idx_audit_trace ON audit_events(trace_id, seq);")
                conn.execute("COMMIT;")
            except Exception:
                conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)

    def get_journal_mode(self) -> str:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute("PRAGMA journal_mode;").fetchone()
                return str(row[0]).lower() if row else ""
            finally:
                self._close_if_needed(conn)

    def save_run(
        self,
        run: ProvisioningRun,
        *,
        proposal: ToolProposal | None = None,
        graph: dict[str, Any] | None = None,
        checkpoint_stage: str | None = None,
        pending_remediation_brief: str = "",
        pending_finding_ids: tuple[str, ...] = (),
    ) -> None:
        if checkpoint_stage is not None:
            run.last_checkpoint_stage = checkpoint_stage
        now = utc_now_iso()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                existing = conn.execute(
                    "SELECT version_lock, proposal_json, graph_json, created_at FROM provisioning_runs WHERE run_id = ?;",
                    (run.run_id,),
                ).fetchone()

                if existing is not None:
                    new_version = int(existing["version_lock"]) + 1
                    run.version_lock = new_version
                    prop_json = (
                        json.dumps(proposal.to_dict(), sort_keys=True)
                        if proposal is not None
                        else existing["proposal_json"]
                    )
                    gr_json = (
                        json.dumps(graph, sort_keys=True)
                        if graph is not None
                        else existing["graph_json"]
                    )
                    created_at = str(existing["created_at"])
                else:
                    run.version_lock = max(1, run.version_lock)
                    prop_json = json.dumps(proposal.to_dict(), sort_keys=True) if proposal is not None else None
                    gr_json = json.dumps(graph, sort_keys=True) if graph is not None else None
                    created_at = run.started_at or now

                persisted = run.to_persisted_dict()
                run_json = json.dumps(persisted, sort_keys=True)
                finding_ids_json = json.dumps(list(pending_finding_ids))

                conn.execute(
                    """
                    INSERT INTO provisioning_runs (
                        run_id, trace_id, customer_id, product_id, environment, state,
                        requested_by, risk_tier, last_checkpoint_stage, review_expires_at,
                        clarification_expires_at, budget_units_used, active_elapsed_seconds, version_lock, run_json,
                        proposal_json, graph_json, pending_remediation_brief,
                        pending_finding_ids_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(run_id) DO UPDATE SET
                        state=excluded.state,
                        last_checkpoint_stage=excluded.last_checkpoint_stage,
                        review_expires_at=excluded.review_expires_at,
                        clarification_expires_at=excluded.clarification_expires_at,
                        budget_units_used=excluded.budget_units_used,
                        active_elapsed_seconds=excluded.active_elapsed_seconds,
                        version_lock=excluded.version_lock,
                        run_json=excluded.run_json,
                        proposal_json=excluded.proposal_json,
                        graph_json=excluded.graph_json,
                        pending_remediation_brief=excluded.pending_remediation_brief,
                        pending_finding_ids_json=excluded.pending_finding_ids_json,
                        updated_at=excluded.updated_at;
                    """,
                    (
                        run.run_id,
                        run.trace_id,
                        run.customer_id,
                        run.product_id,
                        run.environment,
                        run.state,
                        run.requested_by,
                        run.risk_tier,
                        run.last_checkpoint_stage,
                        run.review_expires_at,
                        run.clarification_expires_at,
                        run.budget_units_used,
                        round(max(0.0, float(run.active_elapsed_seconds)), 4),
                        run.version_lock,
                        run_json,
                        prop_json,
                        gr_json,
                        redact_text(pending_remediation_brief),
                        finding_ids_json,
                        created_at,
                        now,
                    ),
                )
                for item in run.telemetry:
                    t_dict = item.to_dict() if hasattr(item, "to_dict") else dict(item)
                    self._insert_telemetry_row(conn, t_dict)
                conn.execute("COMMIT;")
            except Exception:
                conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)

    def _insert_telemetry_row(self, conn: sqlite3.Connection, data: dict[str, Any]) -> None:
        if any(k in data for k in FORBIDDEN_TELEMETRY_KEYS):
            raise ValueError("telemetry record must never contain raw prompt or raw response fields")
        conn.execute(
            """
            INSERT OR IGNORE INTO model_telemetry (
                invocation_id, run_id, trace_id, role, model_profile_id, provider,
                model_version, prompt_template_version, used_backup_failover,
                input_tokens, output_tokens, estimated_cost_usd, latency_ms,
                format_retry_count, transient_retry_count, contract_valid,
                outcome, reasoning_summary, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            (
                str(data["invocation_id"]),
                str(data["run_id"]),
                str(data["trace_id"]),
                str(data["role"]),
                str(data["model_profile_id"]),
                str(data["provider"]),
                str(data["model_version"]),
                str(data["prompt_template_version"]),
                1 if data["used_backup_failover"] else 0,
                int(data["input_tokens"]),
                int(data["output_tokens"]),
                float(data["estimated_cost_usd"]),
                float(data["latency_ms"]),
                int(data["format_retry_count"]),
                int(data["transient_retry_count"]),
                1 if data["contract_valid"] else 0,
                str(data["outcome"]),
                redact_text(str(data["reasoning_summary"])),
                str(data["created_at"]),
            ),
        )

    def _load_telemetry_rows(self, conn: sqlite3.Connection, run_id: str) -> list[ModelInvocationTelemetry]:
        rows = conn.execute(
            "SELECT * FROM model_telemetry WHERE run_id = ? ORDER BY created_at ASC, rowid ASC;",
            (run_id,),
        ).fetchall()
        result: list[ModelInvocationTelemetry] = []
        for row in rows:
            result.append(
                ModelInvocationTelemetry(
                    invocation_id=str(row["invocation_id"]),
                    run_id=str(row["run_id"]),
                    trace_id=str(row["trace_id"]),
                    role=str(row["role"]),
                    model_profile_id=str(row["model_profile_id"]),
                    provider=str(row["provider"]),
                    model_version=str(row["model_version"]),
                    prompt_template_version=str(row["prompt_template_version"]),
                    used_backup_failover=bool(row["used_backup_failover"]),
                    input_tokens=int(row["input_tokens"]),
                    output_tokens=int(row["output_tokens"]),
                    estimated_cost_usd=float(row["estimated_cost_usd"]),
                    latency_ms=float(row["latency_ms"]),
                    format_retry_count=int(row["format_retry_count"]),
                    transient_retry_count=int(row["transient_retry_count"]),
                    contract_valid=bool(row["contract_valid"]),
                    outcome=str(row["outcome"]),
                    reasoning_summary=str(row["reasoning_summary"]),
                    created_at=str(row["created_at"]),
                )
            )
        return result

    def get_run(self, run_id: str) -> ProvisioningRun | None:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    "SELECT run_json, budget_units_used, active_elapsed_seconds FROM provisioning_runs WHERE run_id = ?;",
                    (run_id,),
                ).fetchone()
                if row is None:
                    return None
                telemetry_rows = self._load_telemetry_rows(conn, run_id)
                data = json.loads(row["run_json"])
                return _deserialize_run(
                    data,
                    budget_units_used=int(row["budget_units_used"]),
                    active_elapsed_seconds=float(row["active_elapsed_seconds"]),
                    telemetry_rows=telemetry_rows if telemetry_rows else None,
                )
            finally:
                self._close_if_needed(conn)

    def get_run_bundle(self, run_id: str) -> dict[str, Any] | None:
        with self._lock:
            conn = self._connect()
            try:
                row = conn.execute(
                    """
                    SELECT run_json, budget_units_used, active_elapsed_seconds, proposal_json, graph_json,
                           pending_remediation_brief, pending_finding_ids_json
                    FROM provisioning_runs WHERE run_id = ?;
                    """,
                    (run_id,),
                ).fetchone()
                if row is None:
                    return None
                telemetry_rows = self._load_telemetry_rows(conn, run_id)
                run = _deserialize_run(
                    json.loads(row["run_json"]),
                    budget_units_used=int(row["budget_units_used"]),
                    active_elapsed_seconds=float(row["active_elapsed_seconds"]),
                    telemetry_rows=telemetry_rows if telemetry_rows else None,
                )
                proposal = _deserialize_proposal(json.loads(row["proposal_json"])) if row["proposal_json"] else None
                graph = json.loads(row["graph_json"]) if row["graph_json"] else None
                finding_ids = tuple(str(x) for x in json.loads(row["pending_finding_ids_json"] or "[]"))
                return {
                    "run": run,
                    "proposal": proposal,
                    "graph": graph,
                    "pending_remediation_brief": str(row["pending_remediation_brief"] or ""),
                    "pending_finding_ids": finding_ids,
                }
            finally:
                self._close_if_needed(conn)

    def list_runs(
        self,
        *,
        customer_ids: set[str] | None = None,
        product_ids: set[str] | None = None,
        states: set[str] | None = None,
    ) -> list[ProvisioningRun]:
        clauses: list[str] = []
        params: list[Any] = []
        if customer_ids is not None:
            if not customer_ids:
                return []
            placeholders = ",".join("?" for _ in customer_ids)
            clauses.append(f"customer_id IN ({placeholders})")
            params.extend(sorted(customer_ids))
        if product_ids is not None:
            if not product_ids:
                return []
            placeholders = ",".join("?" for _ in product_ids)
            clauses.append(f"product_id IN ({placeholders})")
            params.extend(sorted(product_ids))
        if states is not None:
            if not states:
                return []
            placeholders = ",".join("?" for _ in states)
            clauses.append(f"state IN ({placeholders})")
            params.extend(sorted(states))

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    f"SELECT run_id, run_json, budget_units_used, active_elapsed_seconds FROM provisioning_runs {where_sql} ORDER BY created_at ASC, rowid ASC;",
                    tuple(params),
                ).fetchall()
                result: list[ProvisioningRun] = []
                for row in rows:
                    telemetry_rows = self._load_telemetry_rows(conn, str(row["run_id"]))
                    result.append(
                        _deserialize_run(
                            json.loads(row["run_json"]),
                            budget_units_used=int(row["budget_units_used"]),
                            active_elapsed_seconds=float(row["active_elapsed_seconds"]),
                            telemetry_rows=telemetry_rows if telemetry_rows else None,
                        )
                    )
                return result
            finally:
                self._close_if_needed(conn)

    def record_human_decision_atomic(
        self,
        *,
        run_id: str,
        expected_digest: str,
        decision: str,
        decided_by: str,
        rationale: str,
        enforce_four_eyes: bool,
        now_iso: str | None = None,
    ) -> tuple[HumanApprovalDecision, bool]:
        if decision not in {"approved", "rejected"}:
            raise ValueError(f"unsupported human decision: {decision!r}")
        if not decided_by:
            raise ValueError("decided_by is required")
        if decision == "rejected" and not rationale.strip():
            raise ValueError("rationale is required when rejecting an artifact")

        now_dt = datetime.fromisoformat(now_iso) if now_iso else datetime.now(timezone.utc)
        if now_dt.tzinfo is None:
            now_dt = now_dt.replace(tzinfo=timezone.utc)
        now_str = now_dt.isoformat()

        deferred_audit: AuditEvent | None = None

        def _make_decision_audit(
            run_obj: ProvisioningRun, *, action: str, outcome: str, reason: str, extra: dict[str, Any] | None = None
        ) -> AuditEvent:
            meta: dict[str, Any] = {
                "environment": run_obj.environment,
                "requested_decision": decision,
                "expected_digest": expected_digest,
                "reason": redact_text(reason),
            }
            if extra:
                meta.update(extra)
            return AuditEvent(
                event_id=stable_prefixed_id("evt", [run_obj.run_id, action, decided_by, now_str, reason]),
                trace_id=run_obj.trace_id,
                actor=decided_by,
                customer_id=run_obj.customer_id,
                product_id=run_obj.product_id,
                action=action,
                resource_type="provisioning_run",
                resource_id=run_obj.run_id,
                outcome=outcome,
                metadata=meta,
                timestamp=now_str,
                source_reference=run_obj.source_commit,
            )

        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                row = conn.execute(
                    "SELECT run_json, budget_units_used, active_elapsed_seconds, version_lock FROM provisioning_runs WHERE run_id = ?;",
                    (run_id,),
                ).fetchone()
                if row is None:
                    conn.execute("ROLLBACK;")
                    raise NotFoundError(f"provisioning run '{run_id}' not found")

                telemetry_rows = self._load_telemetry_rows(conn, run_id)
                run = _deserialize_run(
                    json.loads(row["run_json"]),
                    budget_units_used=int(row["budget_units_used"]),
                    active_elapsed_seconds=float(row["active_elapsed_seconds"]),
                    telemetry_rows=telemetry_rows if telemetry_rows else None,
                )
                current_version = int(row["version_lock"])

                # Idempotent replay check before state conflict
                if run.human_decision is not None:
                    existing = run.human_decision
                    if (
                        existing.decision == decision
                        and existing.decided_by == decided_by
                        and existing.package_digest == expected_digest
                    ):
                        conn.execute("COMMIT;")
                        return existing, True
                    conn.execute("ROLLBACK;")
                    msg = f"provisioning run '{run_id}' already decided as '{existing.decision}' by '{existing.decided_by}'"
                    deferred_audit = _make_decision_audit(
                        run,
                        action="provisioning.decision_conflict",
                        outcome="conflict",
                        reason=msg,
                        extra={"existing_decision": existing.decision, "existing_decided_by": existing.decided_by},
                    )
                    raise ConflictError(msg)

                # Enforce 24h (or configured) review expiration atomically
                if run.state == "review" and ProvisioningGuardrails.is_expired(run.review_expires_at, now=now_dt):
                    run.state = "expired"
                    run.last_checkpoint_stage = "expired"
                    run.completed_at = now_str
                    run.version_lock = current_version + 1
                    conn.execute(
                        """
                        UPDATE provisioning_runs
                        SET state = ?, last_checkpoint_stage = ?, version_lock = ?, run_json = ?, updated_at = ?
                        WHERE run_id = ? AND version_lock = ?;
                        """,
                        (
                            "expired",
                            "expired",
                            run.version_lock,
                            json.dumps(run.to_persisted_dict(), sort_keys=True),
                            now_str,
                            run_id,
                            current_version,
                        ),
                    )
                    conn.execute("COMMIT;")
                    msg = f"provisioning run '{run_id}' review window expired at {run.review_expires_at}; fresh validation required"
                    deferred_audit = _make_decision_audit(
                        run,
                        action="provisioning.decision_conflict",
                        outcome="expired",
                        reason=msg,
                    )
                    raise ConflictError(msg)

                if run.state != "review":
                    conn.execute("ROLLBACK;")
                    msg = f"cannot record human decision for run '{run_id}' in state '{run.state}' (expected 'review')"
                    deferred_audit = _make_decision_audit(
                        run,
                        action="provisioning.decision_conflict",
                        outcome="conflict",
                        reason=msg,
                        extra={"current_state": run.state},
                    )
                    raise ConflictError(msg)

                if enforce_four_eyes and decided_by == run.requested_by:
                    conn.execute("ROLLBACK;")
                    msg = f"four-eyes separation violated: actor '{decided_by}' cannot approve own run in '{run.environment}'"
                    deferred_audit = _make_decision_audit(
                        run,
                        action="provisioning.approval_denied",
                        outcome="denied",
                        reason=msg,
                        extra={"requested_by": run.requested_by},
                    )
                    raise FourEyesViolationError(msg)

                if run.latest_revision is None or run.latest_gate is None:
                    conn.execute("ROLLBACK;")
                    msg = f"run '{run_id}' lacks a validated artifact revision and gate decision"
                    deferred_audit = _make_decision_audit(
                        run, action="provisioning.decision_conflict", outcome="conflict", reason=msg
                    )
                    raise ConflictError(msg)

                if expected_digest != run.latest_revision.package_digest:
                    conn.execute("ROLLBACK;")
                    msg = f"expected_digest '{expected_digest}' does not match latest revision digest '{run.latest_revision.package_digest}'"
                    deferred_audit = _make_decision_audit(
                        run,
                        action="provisioning.decision_conflict",
                        outcome="conflict",
                        reason=msg,
                        extra={"active_digest": run.latest_revision.package_digest},
                    )
                    raise ConflictError(msg)

                if (
                    run.latest_gate.outcome != "ready_for_human_review"
                    or run.latest_gate.blocking_findings
                    or not (run.latest_gate.passed_deterministic and run.latest_gate.passed_agent_reviews)
                ):
                    conn.execute("ROLLBACK;")
                    msg = f"run '{run_id}' has unresolved blocking findings and cannot be approved"
                    deferred_audit = _make_decision_audit(
                        run, action="provisioning.decision_conflict", outcome="conflict", reason=msg
                    )
                    raise ConflictError(msg)

                hd = HumanApprovalDecision(
                    decision_id=stable_prefixed_id(
                        "hdec",
                        [run.run_id, run.latest_revision.package_digest, decision, decided_by],
                    ),
                    run_id=run.run_id,
                    artifact_id=run.latest_revision.artifact_id,
                    revision_number=run.latest_revision.revision_number,
                    package_digest=run.latest_revision.package_digest,
                    gate_id=run.latest_gate.gate_id,
                    decision=decision,
                    decided_by=decided_by,
                    rationale=redact_text(rationale.strip() or ("Approved for publication." if decision == "approved" else "")),
                    decided_at=now_str,
                )

                run.human_decision = hd
                run.state = decision
                run.last_checkpoint_stage = decision
                run.completed_at = now_str
                run.version_lock = current_version + 1

                cur = conn.execute(
                    """
                    UPDATE provisioning_runs
                    SET state = ?, last_checkpoint_stage = ?, version_lock = ?, run_json = ?, updated_at = ?
                    WHERE run_id = ? AND version_lock = ?;
                    """,
                    (
                        run.state,
                        run.last_checkpoint_stage,
                        run.version_lock,
                        json.dumps(run.to_persisted_dict(), sort_keys=True),
                        now_str,
                        run_id,
                        current_version,
                    ),
                )
                if cur.rowcount != 1:
                    conn.execute("ROLLBACK;")
                    msg = f"optimistic version_lock conflict while deciding run '{run_id}'"
                    deferred_audit = _make_decision_audit(
                        run, action="provisioning.decision_conflict", outcome="conflict", reason=msg
                    )
                    raise ConflictError(msg)

                conn.execute("COMMIT;")
                return hd, False
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)
                if deferred_audit is not None:
                    self.append_audit_event(deferred_audit)

    def expire_overdue_runs(self, *, now_iso: str | None = None) -> list[tuple[str, str, str]]:
        """Expire overdue `review` (-> `expired`) and `needs_clarification` (-> `validation_failed`) runs."""
        now_dt = datetime.fromisoformat(now_iso) if now_iso else datetime.now(timezone.utc)
        if now_dt.tzinfo is None:
            now_dt = now_dt.replace(tzinfo=timezone.utc)
        now_str = now_dt.isoformat()
        transitioned: list[tuple[str, str, str]] = []

        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                rows = conn.execute(
                    """
                    SELECT run_id, state, review_expires_at, clarification_expires_at,
                           budget_units_used, active_elapsed_seconds, version_lock, run_json
                    FROM provisioning_runs
                    WHERE state IN ('review', 'needs_clarification');
                    """
                ).fetchall()
                for row in rows:
                    run_id = str(row["run_id"])
                    old_state = str(row["state"])
                    new_state: str | None = None
                    if old_state == "review" and ProvisioningGuardrails.is_expired(row["review_expires_at"], now=now_dt):
                        new_state = "expired"
                    elif old_state == "needs_clarification" and ProvisioningGuardrails.is_expired(
                        row["clarification_expires_at"], now=now_dt
                    ):
                        new_state = "validation_failed"

                    if new_state is None:
                        continue

                    telemetry_rows = self._load_telemetry_rows(conn, run_id)
                    run = _deserialize_run(
                        json.loads(row["run_json"]),
                        budget_units_used=int(row["budget_units_used"]),
                        active_elapsed_seconds=float(row["active_elapsed_seconds"]),
                        telemetry_rows=telemetry_rows if telemetry_rows else None,
                    )
                    run.state = new_state
                    run.last_checkpoint_stage = new_state
                    run.completed_at = now_str
                    if new_state == "validation_failed":
                        run.escalation_required = True
                        run.escalation_reason = "clarification window expired without operator response"
                    run.version_lock = int(row["version_lock"]) + 1
                    conn.execute(
                        """
                        UPDATE provisioning_runs
                        SET state = ?, last_checkpoint_stage = ?, version_lock = ?, run_json = ?, updated_at = ?
                        WHERE run_id = ? AND version_lock = ?;
                        """,
                        (
                            run.state,
                            run.last_checkpoint_stage,
                            run.version_lock,
                            json.dumps(run.to_persisted_dict(), sort_keys=True),
                            now_str,
                            run_id,
                            int(row["version_lock"]),
                        ),
                    )
                    transitioned.append((run_id, old_state, new_state))
                conn.execute("COMMIT;")
                return transitioned
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)

    def append_telemetry(self, telemetry: ModelInvocationTelemetry) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                self._insert_telemetry_row(conn, telemetry.to_dict())
                conn.execute("COMMIT;")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)

    def get_telemetry(self, run_id: str) -> list[ModelInvocationTelemetry]:
        with self._lock:
            conn = self._connect()
            try:
                return self._load_telemetry_rows(conn, run_id)
            finally:
                self._close_if_needed(conn)

    def append_audit_event(self, event: AuditEvent) -> None:
        redacted_event = event.to_dict()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("BEGIN IMMEDIATE;")
                conn.execute(
                    """
                    INSERT INTO audit_events (
                        event_id, trace_id, action, customer_id, product_id,
                        actor, occurred_at, event_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    (
                        str(redacted_event["event_id"]),
                        str(redacted_event["trace_id"]),
                        str(redacted_event["action"]),
                        str(redacted_event["customer_id"]),
                        str(redacted_event["product_id"]),
                        str(redacted_event["actor"]),
                        str(redacted_event["timestamp"]),
                        json.dumps(redacted_event, sort_keys=True),
                    ),
                )
                conn.execute("COMMIT;")
            except Exception:
                if conn.in_transaction:
                    conn.execute("ROLLBACK;")
                raise
            finally:
                self._close_if_needed(conn)

    def list_audit_events(self, trace_id: str) -> list[dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT event_json FROM audit_events WHERE trace_id = ? ORDER BY seq ASC;",
                    (trace_id,),
                ).fetchall()
                return [json.loads(row["event_json"]) for row in rows]
            finally:
                self._close_if_needed(conn)

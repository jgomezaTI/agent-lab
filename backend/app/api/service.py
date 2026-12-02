from __future__ import annotations

import difflib
import re
from typing import Any

from backend.app.api.auth import (
    AuthenticatedActor,
    AuthorizationError,
    authorize_approval_action,
    authorize_role,
    authorize_scope,
)
from backend.app.audit.events import AuditEvent, redact_text
from backend.app.llm.models import RISK_TIERS
from backend.app.orchestration.models import (
    ENVIRONMENTS,
    ProvisioningRun,
    ReviewerPolicy,
    stable_prefixed_id,
    utc_now_iso,
)
from backend.app.orchestration.scheduler import AsyncProvisioningCoordinator
from backend.app.provisioning.artifacts import build_human_review_summary
from backend.app.provisioning.models import ToolProposal
from backend.app.storage.sqlite_store import FourEyesViolationError, NotFoundError, SqliteProvisioningStore

_HEX64_RE = re.compile(r"^[a-f0-9]{64}$")

_CREATE_RUN_REQUIRED = {
    "customer_id",
    "product_id",
    "environment",
    "request_text",
    "proposal",
    "graph",
    "source_commit",
}
_CREATE_RUN_ALLOWED = _CREATE_RUN_REQUIRED | {"risk_tier", "max_cost_usd"}
_CLARIFY_ALLOWED = {"escalation_id", "answers"}
_APPROVE_ALLOWED = {"expected_digest", "rationale"}
_REJECT_ALLOWED = {"expected_digest", "rationale"}
_CANCEL_ALLOWED = {"reason"}


class ValidationError(ValueError):
    """Raised when an API request payload fails schema validation (HTTP 400)."""


def _require_dict_body(payload: Any, *, allowed: set[str], required: set[str]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValidationError("request body must be a JSON object")
    extra = set(payload.keys()) - allowed
    if extra:
        raise ValidationError(f"unexpected request fields: {sorted(extra)}")
    missing = [k for k in sorted(required) if k not in payload]
    if missing:
        raise ValidationError(f"missing required fields: {missing}")
    return payload


def _parse_proposal(raw: Any) -> ToolProposal:
    if not isinstance(raw, dict):
        raise ValidationError("proposal must be a JSON object")
    required = (
        "proposal_id",
        "name",
        "description",
        "input_schema",
        "output_schema",
        "permissions",
        "data_sources",
        "risk_level",
        "graph_references",
    )
    missing = [k for k in required if k not in raw]
    if missing:
        raise ValidationError(f"proposal missing required fields: {missing}")
    return ToolProposal(
        proposal_id=str(raw["proposal_id"]),
        name=str(raw["name"]),
        description=str(raw["description"]),
        input_schema=dict(raw["input_schema"]),
        output_schema=dict(raw["output_schema"]),
        permissions=list(raw["permissions"]),
        data_sources=list(raw["data_sources"]),
        risk_level=str(raw["risk_level"]),
        graph_references=list(raw["graph_references"]),
        assumptions=list(raw.get("assumptions", [])),
        lifecycle_state=str(raw.get("lifecycle_state", "draft")),
        provenance=dict(raw.get("provenance", {})),
    )


class ControlPlaneService:
    """Transport-neutral authenticated control-plane service backing HTTP and FastAPI layers."""

    def __init__(
        self,
        *,
        store: SqliteProvisioningStore,
        coordinator: AsyncProvisioningCoordinator,
        default_policy: ReviewerPolicy | None = None,
        orchestrator_agent_id: str = "llm_orchestrator_agent_v1",
    ) -> None:
        self.store = store
        self.coordinator = coordinator
        self.default_policy = default_policy or ReviewerPolicy()
        self.orchestrator_agent_id = orchestrator_agent_id

    def create_run(self, actor: AuthenticatedActor, payload: dict[str, Any]) -> dict[str, Any]:
        authorize_role(actor, {"requester"})
        data = _require_dict_body(payload, allowed=_CREATE_RUN_ALLOWED, required=_CREATE_RUN_REQUIRED)

        customer_id = str(data["customer_id"]).strip()
        product_id = str(data["product_id"]).strip()
        environment = str(data["environment"]).strip()
        request_text = str(data["request_text"]).strip()
        source_commit = str(data["source_commit"]).strip()
        risk_tier = str(data.get("risk_tier", "standard")).strip()
        max_cost_usd = float(data.get("max_cost_usd", 5.0))

        if not customer_id or not product_id or not source_commit:
            raise ValidationError("customer_id, product_id, and source_commit must be non-empty")
        if environment not in ENVIRONMENTS:
            raise ValidationError(f"invalid environment: {environment!r}")
        if len(request_text) < 5:
            raise ValidationError("request_text must be at least 5 characters")
        if risk_tier not in RISK_TIERS:
            raise ValidationError(f"invalid risk_tier: {risk_tier!r}")
        if max_cost_usd <= 0:
            raise ValidationError("max_cost_usd must be > 0")
        if not isinstance(data["graph"], dict) or not data["graph"].get("graph_id"):
            raise ValidationError("graph must be a JSON object with a non-empty graph_id")

        authorize_scope(actor, customer_id=customer_id, product_id=product_id)

        proposal = _parse_proposal(data["proposal"])
        graph = dict(data["graph"])
        ts = utc_now_iso()
        trace_id = stable_prefixed_id("trace", [actor.actor_id, customer_id, product_id, proposal.proposal_id, ts])
        run_id = stable_prefixed_id(
            "run", [trace_id, customer_id, product_id, environment, proposal.proposal_id, source_commit]
        )

        run = ProvisioningRun(
            run_id=run_id,
            trace_id=trace_id,
            customer_id=customer_id,
            product_id=product_id,
            environment=environment,
            proposal_id=proposal.proposal_id,
            graph_id=str(graph["graph_id"]),
            source_commit=source_commit,
            policy=self.default_policy,
            orchestrator_agent_id=self.orchestrator_agent_id,
            state="queued",
            started_at=ts,
            requested_by=actor.actor_id,
            risk_tier=risk_tier,
            request_text=redact_text(request_text),
            last_checkpoint_stage="queued",
            max_cost_usd=max_cost_usd,
        )

        self.coordinator.enqueue_run(run, proposal=proposal, graph=graph)
        return {
            "run_id": run.run_id,
            "trace_id": run.trace_id,
            "state": run.state,
            "customer_id": run.customer_id,
            "product_id": run.product_id,
            "environment": run.environment,
            "risk_tier": run.risk_tier,
            "requested_by": run.requested_by,
            "started_at": run.started_at,
        }

    def list_runs(
        self,
        actor: AuthenticatedActor,
        *,
        states: set[str] | None = None,
    ) -> dict[str, Any]:
        authorize_role(actor, {"requester", "approver", "auditor"})
        runs = self.store.list_runs(
            customer_ids=set(actor.customer_ids),
            product_ids=set(actor.product_ids),
            states=states,
        )
        return {"runs": [r.to_persisted_dict() for r in runs], "count": len(runs)}

    def get_run(self, actor: AuthenticatedActor, run_id: str) -> dict[str, Any]:
        authorize_role(actor, {"requester", "approver", "auditor"})
        run = self._load_scoped_run(actor, run_id)
        return run.to_persisted_dict()

    def get_summary(self, actor: AuthenticatedActor, run_id: str) -> dict[str, Any]:
        authorize_role(actor, {"requester", "approver", "auditor"})
        run = self._load_scoped_run(actor, run_id)
        revision = run.latest_revision
        prev_revision = run.revisions[-2] if len(run.revisions) >= 2 else None
        telemetry = self.store.get_telemetry(run.run_id) or list(run.telemetry)
        latency_by_role: dict[str, float] = {}
        total_latency_ms = 0.0
        for item in telemetry:
            lat = float(item.latency_ms)
            total_latency_ms += lat
            latency_by_role[item.role] = round(latency_by_role.get(item.role, 0.0) + lat, 2)

        code_diff: dict[str, str] = {}
        if revision is not None:
            curr_files = {**revision.source_files, **revision.test_files}
            prev_files = (
                {**prev_revision.source_files, **prev_revision.test_files}
                if prev_revision is not None
                else {}
            )
            for fname in sorted(set(curr_files) | set(prev_files)):
                old_lines = prev_files.get(fname, "").splitlines(keepends=True)
                new_lines = curr_files.get(fname, "").splitlines(keepends=True)
                from_label = f"rev{prev_revision.revision_number}/{fname}" if prev_revision else "/dev/null"
                to_label = f"rev{revision.revision_number}/{fname}"
                diff_text = "".join(
                    difflib.unified_diff(old_lines, new_lines, fromfile=from_label, tofile=to_label)
                )
                code_diff[fname] = redact_text(diff_text)

        summary = build_human_review_summary(run)
        summary.update(
            {
                "package_digest": revision.package_digest if revision else "",
                "source_files": dict(revision.source_files) if revision else {},
                "test_files": dict(revision.test_files) if revision else {},
                "manifest": dict(revision.manifest) if revision else {},
                "code_diff": code_diff,
                "orchestrator_decisions": [d.to_persisted_dict() for d in run.orchestrator_decisions],
                "total_latency_ms": round(total_latency_ms, 2),
                "latency_by_role_ms": latency_by_role,
                "requested_by": run.requested_by,
                "risk_tier": run.risk_tier,
                "last_checkpoint_stage": run.last_checkpoint_stage,
                "review_expires_at": run.review_expires_at,
                "clarification_expires_at": run.clarification_expires_at,
                "clarifications": [c.to_dict() if hasattr(c, "to_dict") else dict(c) for c in run.clarifications],
                "total_tokens_used": run.total_tokens_used,
                "total_estimated_cost_usd": round(run.total_estimated_cost_usd, 6),
                "max_cost_usd": run.max_cost_usd,
                "conflict_resolution_rationales": [
                    d.conflict_resolution_rationale
                    for d in run.orchestrator_decisions
                    if d.conflict_resolution_rationale
                ],
            }
        )
        return summary

    def submit_clarifications(
        self,
        actor: AuthenticatedActor,
        run_id: str,
        payload: dict[str, Any],
        *,
        now_iso: str | None = None,
    ) -> dict[str, Any]:
        authorize_role(actor, {"requester", "approver"})
        data = _require_dict_body(payload, allowed=_CLARIFY_ALLOWED, required=_CLARIFY_ALLOWED)
        escalation_id = str(data["escalation_id"]).strip()
        answers = data["answers"]
        if len(escalation_id) < 4:
            raise ValidationError("escalation_id must be at least 4 characters")
        if not isinstance(answers, dict) or not answers:
            raise ValidationError("answers must be a non-empty object mapping question keys to string answers")
        clean_answers: dict[str, str] = {}
        for k, v in answers.items():
            if not isinstance(v, str) or not v.strip():
                raise ValidationError(f"answer for '{k}' must be a non-empty string")
            clean_answers[str(k)] = v.strip()

        self._load_scoped_run(actor, run_id)
        resumed = self.coordinator.submit_clarification_answers(
            run_id=run_id,
            escalation_id=escalation_id,
            answers=clean_answers,
            actor_id=actor.actor_id,
            now_iso=now_iso,
        )
        return {
            "run_id": resumed.run_id,
            "trace_id": resumed.trace_id,
            "state": resumed.state,
            "escalation_id": escalation_id,
            "resumed": True,
        }

    def cancel_run(
        self,
        actor: AuthenticatedActor,
        run_id: str,
        payload: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        authorize_role(actor, {"requester", "approver"})
        reason = "cancelled by operator"
        if payload:
            data = _require_dict_body(payload, allowed=_CANCEL_ALLOWED, required=set())
            if data.get("reason"):
                reason = str(data["reason"]).strip()

        self._load_scoped_run(actor, run_id)
        cancelled = self.coordinator.cancel_run(run_id=run_id, actor_id=actor.actor_id, reason=reason)
        return {
            "run_id": cancelled.run_id,
            "trace_id": cancelled.trace_id,
            "state": cancelled.state,
            "cancelled": True,
            "reason": cancelled.escalation_reason,
        }

    def approve_run(
        self,
        actor: AuthenticatedActor,
        run_id: str,
        payload: dict[str, Any],
        *,
        now_iso: str | None = None,
    ) -> dict[str, Any]:
        try:
            authorize_role(actor, {"approver"})
        except AuthorizationError as exc:
            self._append_denied_decision_audit(actor, run_id, requested_action="approve", reason=str(exc))
            raise
        data = _require_dict_body(payload, allowed=_APPROVE_ALLOWED, required={"expected_digest"})
        expected_digest = str(data["expected_digest"]).strip()
        if not _HEX64_RE.match(expected_digest):
            raise ValidationError("expected_digest must be a 64-character lowercase SHA-256 hex digest")
        rationale = str(data.get("rationale", "Approved after reviewing consolidated summary.")).strip()

        try:
            run = self._load_scoped_run(actor, run_id)
            enforce_four_eyes = authorize_approval_action(
                actor,
                customer_id=run.customer_id,
                product_id=run.product_id,
                environment=run.environment,
                requested_by=run.requested_by,
            )
        except (AuthorizationError, FourEyesViolationError) as exc:
            self._append_denied_decision_audit(actor, run_id, requested_action="approve", reason=str(exc))
            raise

        decision, idempotent = self.store.record_human_decision_atomic(
            run_id=run_id,
            expected_digest=expected_digest,
            decision="approved",
            decided_by=actor.actor_id,
            rationale=rationale,
            enforce_four_eyes=enforce_four_eyes,
            now_iso=now_iso,
        )
        if not idempotent:
            self._append_decision_audit(run, actor.actor_id, decision.to_dict(), action="provisioning.approved")
        return {
            "run_id": run.run_id,
            "trace_id": run.trace_id,
            "state": "approved",
            "idempotent": idempotent,
            "human_decision": decision.to_dict(),
        }

    def reject_run(
        self,
        actor: AuthenticatedActor,
        run_id: str,
        payload: dict[str, Any],
        *,
        now_iso: str | None = None,
    ) -> dict[str, Any]:
        try:
            authorize_role(actor, {"approver"})
        except AuthorizationError as exc:
            self._append_denied_decision_audit(actor, run_id, requested_action="reject", reason=str(exc))
            raise
        data = _require_dict_body(payload, allowed=_REJECT_ALLOWED, required={"expected_digest", "rationale"})
        expected_digest = str(data["expected_digest"]).strip()
        rationale = str(data["rationale"]).strip()
        if not _HEX64_RE.match(expected_digest):
            raise ValidationError("expected_digest must be a 64-character lowercase SHA-256 hex digest")
        if not rationale:
            raise ValidationError("rationale must be non-empty when rejecting a run")

        try:
            run = self._load_scoped_run(actor, run_id)
        except AuthorizationError as exc:
            self._append_denied_decision_audit(actor, run_id, requested_action="reject", reason=str(exc))
            raise
        decision, idempotent = self.store.record_human_decision_atomic(
            run_id=run_id,
            expected_digest=expected_digest,
            decision="rejected",
            decided_by=actor.actor_id,
            rationale=rationale,
            enforce_four_eyes=False,
            now_iso=now_iso,
        )
        if not idempotent:
            self._append_decision_audit(run, actor.actor_id, decision.to_dict(), action="provisioning.rejected")
        return {
            "run_id": run.run_id,
            "trace_id": run.trace_id,
            "state": "rejected",
            "idempotent": idempotent,
            "human_decision": decision.to_dict(),
        }

    def get_audit(self, actor: AuthenticatedActor, run_id: str) -> dict[str, Any]:
        authorize_role(actor, {"auditor", "approver", "requester"})
        run = self._load_scoped_run(actor, run_id)
        events = self.store.list_audit_events(run.trace_id)
        telemetry = [t.to_dict() for t in self.store.get_telemetry(run.run_id)]
        return {
            "run_id": run.run_id,
            "trace_id": run.trace_id,
            "customer_id": run.customer_id,
            "product_id": run.product_id,
            "environment": run.environment,
            "state": run.state,
            "audit_events": events,
            "telemetry": telemetry,
            "total_tokens_used": run.total_tokens_used,
            "total_estimated_cost_usd": round(run.total_estimated_cost_usd, 6),
        }

    def _load_scoped_run(self, actor: AuthenticatedActor, run_id: str) -> ProvisioningRun:
        run = self.store.get_run(run_id)
        if run is None:
            raise NotFoundError(f"provisioning run '{run_id}' not found")
        authorize_scope(actor, customer_id=run.customer_id, product_id=run.product_id)
        return run

    def _append_decision_audit(
        self,
        run: ProvisioningRun,
        actor_id: str,
        decision_dict: dict[str, Any],
        *,
        action: str,
    ) -> None:
        ts = utc_now_iso()
        self.store.append_audit_event(
            AuditEvent(
                event_id=stable_prefixed_id("evt", [run.run_id, action, actor_id, ts]),
                trace_id=run.trace_id,
                actor=actor_id,
                customer_id=run.customer_id,
                product_id=run.product_id,
                action=action,
                resource_type="provisioning_run",
                resource_id=run.run_id,
                outcome=str(decision_dict["decision"]),
                metadata={"environment": run.environment, **decision_dict},
                timestamp=ts,
                source_reference=run.source_commit,
            )
        )

    def _append_denied_decision_audit(
        self,
        actor: AuthenticatedActor,
        run_id: str,
        *,
        requested_action: str,
        reason: str,
    ) -> None:
        run = self.store.get_run(run_id)
        if run is None:
            return
        ts = utc_now_iso()
        action = f"provisioning.{requested_action}_denied"
        self.store.append_audit_event(
            AuditEvent(
                event_id=stable_prefixed_id("evt", [run.run_id, action, actor.actor_id, ts, reason]),
                trace_id=run.trace_id,
                actor=actor.actor_id,
                customer_id=run.customer_id,
                product_id=run.product_id,
                action=action,
                resource_type="provisioning_run",
                resource_id=run.run_id,
                outcome="denied",
                metadata={
                    "environment": run.environment,
                    "requested_action": requested_action,
                    "actor_roles": sorted(actor.roles),
                    "reason": redact_text(reason),
                },
                timestamp=ts,
                source_reference=run.source_commit,
            )
        )

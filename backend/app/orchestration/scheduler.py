from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timezone
import threading
from typing import Any, Callable

from backend.app.audit.events import AuditEvent, redact_text
from backend.app.orchestration.guardrails import ProvisioningGuardrails
from backend.app.orchestration.models import ProvisioningRun, stable_prefixed_id, utc_now_iso
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.provisioning.models import ToolProposal
from backend.app.storage.sqlite_store import ConflictError, NotFoundError, SqliteProvisioningStore

RunnerFactory = Callable[[], ProvisioningRunner]

TERMINAL_OR_PAUSED_STATES = {
    "needs_clarification",
    "review",
    "validation_failed",
    "approved",
    "rejected",
    "cancelled",
    "expired",
    "published",
}

RECOVERABLE_IN_FLIGHT_STATES = {
    "queued",
    "running",
    "initialized",
    "generating",
    "validating",
    "revision_required",
}


class QueueFullError(RuntimeError):
    """Raised when a customer's fair provisioning queue reaches max_queue_depth_per_customer."""


class AsyncProvisioningCoordinator:
    """Fair per-customer background worker pool with cooperative cancellation and crash recovery."""

    def __init__(
        self,
        *,
        store: SqliteProvisioningStore,
        runner_factory: RunnerFactory,
        max_active_per_customer: int = 2,
        max_global_workers: int = 4,
        max_queue_depth_per_customer: int = 20,
        auto_start: bool = True,
    ) -> None:
        if max_active_per_customer < 1 or max_global_workers < 1 or max_queue_depth_per_customer < 1:
            raise ValueError("concurrency and queue depth limits must be >= 1")
        self.store = store
        self._runner_factory = runner_factory
        self.max_active_per_customer = max_active_per_customer
        self.max_global_workers = max_global_workers
        self.max_queue_depth_per_customer = max_queue_depth_per_customer

        self._cond = threading.Condition()
        self._queues: dict[str, deque[str]] = defaultdict(deque)
        self._rr_customers: deque[str] = deque()
        self._active_by_customer: dict[str, set[str]] = defaultdict(set)
        self._queued_runs: dict[str, str] = {}
        self._active_runs: dict[str, str] = {}
        self._cancel_events: dict[str, threading.Event] = {}
        self._done_events: dict[str, threading.Event] = {}
        self._dispatch_history: list[tuple[str, str]] = []
        self._stopped = False
        self._started = False
        self._workers: list[threading.Thread] = []

        if auto_start:
            self.start()

    @property
    def dispatch_history(self) -> list[tuple[str, str]]:
        """Ordered list of `(customer_id, run_id)` dispatched to workers (for fairness verification)."""
        with self._cond:
            return list(self._dispatch_history)

    def start(self) -> None:
        with self._cond:
            if self._started:
                return
            self._stopped = False
            self._started = True
            for idx in range(self.max_global_workers):
                worker = threading.Thread(
                    target=self._worker_loop,
                    name=f"agentlab-provisioning-worker-{idx}",
                    daemon=True,
                )
                worker.start()
                self._workers.append(worker)

    def shutdown(self, *, wait: bool = True, timeout: float = 5.0) -> None:
        with self._cond:
            self._stopped = True
            for ev in self._cancel_events.values():
                ev.set()
            self._cond.notify_all()
            workers = list(self._workers)
            self._workers.clear()
            self._started = False
        if wait:
            for worker in workers:
                worker.join(timeout=timeout)

    def enqueue_run(
        self,
        run: ProvisioningRun,
        *,
        proposal: ToolProposal,
        graph: dict[str, Any],
        pending_remediation_brief: str = "",
        pending_finding_ids: tuple[str, ...] = (),
        persist: bool = True,
    ) -> ProvisioningRun:
        with self._cond:
            if self._stopped:
                raise RuntimeError("AsyncProvisioningCoordinator has been shut down")
            if run.run_id in self._queued_runs or run.run_id in self._active_runs:
                return run
            customer_queue = self._queues[run.customer_id]
            if len(customer_queue) >= self.max_queue_depth_per_customer:
                raise QueueFullError(
                    f"queue capacity exceeded for customer '{run.customer_id}' "
                    f"({self.max_queue_depth_per_customer} pending runs)"
                )

            if persist:
                self.store.save_run(
                    run,
                    proposal=proposal,
                    graph=graph,
                    checkpoint_stage=run.last_checkpoint_stage,
                    pending_remediation_brief=pending_remediation_brief,
                    pending_finding_ids=pending_finding_ids,
                )
            customer_queue.append(run.run_id)
            self._queued_runs[run.run_id] = run.customer_id
            if run.customer_id not in self._rr_customers:
                self._rr_customers.append(run.customer_id)
            self._cancel_events[run.run_id] = threading.Event()
            self._done_events[run.run_id] = threading.Event()
            self._record_audit(
                run=run,
                event_type="provisioning.queued",
                actor_id=run.requested_by,
                payload={
                    "run_id": run.run_id,
                    "state": run.state,
                    "risk_tier": run.risk_tier,
                    "checkpoint_stage": run.last_checkpoint_stage,
                },
            )
            self._cond.notify_all()
            return run

    def submit_clarification_answers(
        self,
        *,
        run_id: str,
        escalation_id: str,
        answers: dict[str, str],
        actor_id: str,
        now_iso: str | None = None,
    ) -> ProvisioningRun:
        if not answers:
            raise ValueError("clarification answers must be a non-empty mapping")

        now_dt = datetime.fromisoformat(now_iso) if now_iso else datetime.now(timezone.utc)
        if now_dt.tzinfo is None:
            now_dt = now_dt.replace(tzinfo=timezone.utc)

        bundle = self.store.get_run_bundle(run_id)
        if bundle is None:
            raise NotFoundError(f"provisioning run '{run_id}' not found")
        run: ProvisioningRun = bundle["run"]
        proposal: ToolProposal | None = bundle["proposal"]
        graph: dict[str, Any] | None = bundle["graph"]

        if run.state == "needs_clarification" and ProvisioningGuardrails.is_expired(
            run.clarification_expires_at, now=now_dt
        ):
            self.sweep_expirations(now_iso=now_dt.isoformat())
            raise ConflictError(f"clarification window for run '{run_id}' has expired")

        if run.state != "needs_clarification":
            raise ConflictError(
                f"run '{run_id}' is in state '{run.state}', not 'needs_clarification'"
            )

        updated_clarifications = []
        matched = False
        for clar in run.clarifications:
            if clar.escalation_id == escalation_id:
                updated_clarifications.append(clar.with_answers(answered_by=actor_id, answers=answers))
                matched = True
            else:
                updated_clarifications.append(clar)
        if not matched:
            raise NotFoundError(f"escalation '{escalation_id}' not found on run '{run_id}'")

        if proposal is None or graph is None:
            raise ConflictError(f"run '{run_id}' lacks persisted proposal/graph context for resumption")

        guardrails = ProvisioningGuardrails()
        guardrails.assert_transition(run.state, "queued")
        run.clarifications = updated_clarifications
        run.state = "queued"
        run.clarification_expires_at = None
        run.last_checkpoint_stage = f"clarification_{len(run.clarifications)}_answered"

        self.store.save_run(
            run,
            proposal=proposal,
            graph=graph,
            checkpoint_stage=run.last_checkpoint_stage,
            pending_remediation_brief=bundle["pending_remediation_brief"],
            pending_finding_ids=bundle["pending_finding_ids"],
        )
        self._record_audit(
            run=run,
            event_type="provisioning.clarification_answered",
            actor_id=actor_id,
            payload={
                "run_id": run.run_id,
                "escalation_id": escalation_id,
                "answer_count": len(answers),
            },
        )
        return self.enqueue_run(
            run,
            proposal=proposal,
            graph=graph,
            pending_remediation_brief=bundle["pending_remediation_brief"],
            pending_finding_ids=bundle["pending_finding_ids"],
            persist=False,
        )

    def cancel_run(
        self,
        *,
        run_id: str,
        actor_id: str,
        reason: str = "cancelled by operator",
        wait_seconds: float = 2.0,
    ) -> ProvisioningRun:
        run = self.store.get_run(run_id)
        if run is None:
            raise NotFoundError(f"provisioning run '{run_id}' not found")
        if run.state == "cancelled":
            return run
        if run.state in {"approved", "rejected", "published", "validation_failed", "expired"}:
            raise ConflictError(f"cannot cancel run '{run_id}' in terminal state '{run.state}'")

        done_ev: threading.Event | None = None
        cancelled_immediately = False

        with self._cond:
            cancel_ev = self._cancel_events.get(run_id)
            if cancel_ev is not None:
                cancel_ev.set()

            if run_id in self._queued_runs:
                cid = self._queued_runs.pop(run_id)
                try:
                    self._queues[cid].remove(run_id)
                except ValueError:
                    pass
                cancelled_immediately = True
                done_ev = self._done_events.get(run_id)
                if done_ev is not None:
                    done_ev.set()
            elif run_id in self._active_runs:
                done_ev = self._done_events.get(run_id)
            else:
                cancelled_immediately = True

        if cancelled_immediately:
            safe_reason = redact_text(reason)
            run.state = "cancelled"
            run.escalation_required = False
            run.escalation_reason = safe_reason
            run.completed_at = utc_now_iso()
            run.last_checkpoint_stage = "cancelled"
            self.store.save_run(run, checkpoint_stage="cancelled")
            self._record_audit(
                run=run,
                event_type="provisioning.cancelled",
                actor_id=actor_id,
                payload={"run_id": run.run_id, "reason": safe_reason},
            )
            return run

        if done_ev is not None:
            done_ev.wait(timeout=wait_seconds)

        refreshed = self.store.get_run(run_id)
        if refreshed is not None and refreshed.state != "cancelled":
            if refreshed.state not in {"approved", "rejected", "published", "expired"}:
                safe_reason = redact_text(reason)
                refreshed.state = "cancelled"
                refreshed.escalation_required = False
                refreshed.escalation_reason = safe_reason
                refreshed.completed_at = utc_now_iso()
                refreshed.last_checkpoint_stage = "cancelled"
                self.store.save_run(refreshed, checkpoint_stage="cancelled")
                self._record_audit(
                    run=refreshed,
                    event_type="provisioning.cancelled",
                    actor_id=actor_id,
                    payload={"run_id": refreshed.run_id, "reason": safe_reason},
                )
        return self.store.get_run(run_id) or run

    def sweep_expirations(self, *, now_iso: str | None = None) -> list[tuple[str, str, str]]:
        expired = self.store.expire_overdue_runs(now_iso=now_iso)
        for run_id, old_state, new_state in expired:
            run = self.store.get_run(run_id)
            if run is not None:
                self._record_audit(
                    run=run,
                    event_type=f"provisioning.{new_state}",
                    actor_id="system:expiration_sweeper",
                    payload={"run_id": run_id, "from_state": old_state, "to_state": new_state},
                )
        return expired

    def recover_in_flight_runs(self, *, now_iso: str | None = None) -> dict[str, list[str]]:
        """Automatically resume interrupted runs from last checkpoint and expire overdue pauses."""
        expired = self.sweep_expirations(now_iso=now_iso)
        interrupted = self.store.list_runs(states=RECOVERABLE_IN_FLIGHT_STATES)
        resumed_ids: list[str] = []

        for run in interrupted:
            bundle = self.store.get_run_bundle(run.run_id)
            if bundle is None or bundle["proposal"] is None or bundle["graph"] is None:
                continue
            loaded_run: ProvisioningRun = bundle["run"]
            # If interrupted in `generating` before any revision was persisted, reset to `queued`
            if loaded_run.state == "generating" and not loaded_run.revisions:
                loaded_run.state = "queued"
                self.store.save_run(
                    loaded_run,
                    proposal=bundle["proposal"],
                    graph=bundle["graph"],
                    checkpoint_stage=loaded_run.last_checkpoint_stage,
                    pending_remediation_brief=bundle["pending_remediation_brief"],
                    pending_finding_ids=bundle["pending_finding_ids"],
                )
            self._record_audit(
                run=loaded_run,
                event_type="provisioning.recovered",
                actor_id="system:crash_recovery",
                payload={
                    "run_id": loaded_run.run_id,
                    "state": loaded_run.state,
                    "last_checkpoint_stage": loaded_run.last_checkpoint_stage,
                    "revisions_completed": len(loaded_run.revisions),
                    "gates_completed": len(loaded_run.gate_decisions),
                },
            )
            self.enqueue_run(
                loaded_run,
                proposal=bundle["proposal"],
                graph=bundle["graph"],
                pending_remediation_brief=bundle["pending_remediation_brief"],
                pending_finding_ids=bundle["pending_finding_ids"],
                persist=False,
            )
            resumed_ids.append(loaded_run.run_id)

        return {
            "resumed_run_ids": resumed_ids,
            "expired_run_ids": [item[0] for item in expired],
        }

    def wait_for_run(self, run_id: str, *, timeout: float = 10.0) -> ProvisioningRun | None:
        with self._cond:
            ev = self._done_events.get(run_id)
        if ev is not None:
            ev.wait(timeout=timeout)
        return self.store.get_run(run_id)

    def _pick_next_run_locked(self) -> tuple[str, str, threading.Event] | None:
        n_customers = len(self._rr_customers)
        for _ in range(n_customers):
            cid = self._rr_customers.popleft()
            queue = self._queues[cid]
            if not queue:
                continue
            if len(self._active_by_customer[cid]) >= self.max_active_per_customer:
                self._rr_customers.append(cid)
                continue
            run_id = queue.popleft()
            self._queued_runs.pop(run_id, None)
            if queue:
                self._rr_customers.append(cid)
            self._active_by_customer[cid].add(run_id)
            self._active_runs[run_id] = cid
            self._dispatch_history.append((cid, run_id))
            cancel_ev = self._cancel_events.setdefault(run_id, threading.Event())
            return cid, run_id, cancel_ev
        return None

    def _worker_loop(self) -> None:
        while True:
            with self._cond:
                picked = None
                while not self._stopped:
                    picked = self._pick_next_run_locked()
                    if picked is not None:
                        break
                    self._cond.wait(timeout=0.25)
                if self._stopped and picked is None:
                    return
                assert picked is not None
                cid, run_id, cancel_ev = picked

            try:
                self._execute_run(run_id, cancel_ev)
            finally:
                with self._cond:
                    self._active_by_customer[cid].discard(run_id)
                    self._active_runs.pop(run_id, None)
                    done_ev = self._done_events.get(run_id)
                    if done_ev is not None:
                        done_ev.set()
                    self._cond.notify_all()

    def _execute_run(self, run_id: str, cancel_ev: threading.Event) -> None:
        bundle = self.store.get_run_bundle(run_id)
        if bundle is None:
            return
        run: ProvisioningRun = bundle["run"]
        proposal: ToolProposal | None = bundle["proposal"]
        graph: dict[str, Any] | None = bundle["graph"]
        if run.state in TERMINAL_OR_PAUSED_STATES or proposal is None or graph is None:
            return

        if cancel_ev.is_set():
            run.state = "cancelled"
            run.escalation_reason = "cancelled before worker execution"
            run.completed_at = utc_now_iso()
            run.last_checkpoint_stage = "cancelled"
            self.store.save_run(run, checkpoint_stage="cancelled")
            self._record_audit(
                run=run,
                event_type="provisioning.cancelled",
                actor_id="system:worker",
                payload={"run_id": run.run_id, "reason": run.escalation_reason},
            )
            return

        def on_checkpoint(
            current_run: ProvisioningRun,
            stage: str,
            brief: str,
            finding_ids: tuple[str, ...],
        ) -> None:
            self.store.save_run(
                current_run,
                checkpoint_stage=stage,
                pending_remediation_brief=brief,
                pending_finding_ids=finding_ids,
            )

        def on_event(event_type: str, payload: dict[str, Any]) -> None:
            self._record_audit(
                run=run,
                event_type=event_type,
                actor_id=str(payload.get("agent_id", run.orchestrator_agent_id)),
                payload=payload,
            )

        try:
            runner = self._runner_factory()
            runner.resume_run(
                run,
                proposal=proposal,
                graph=graph,
                pending_remediation_brief=bundle["pending_remediation_brief"],
                pending_finding_ids=bundle["pending_finding_ids"],
                on_event=on_event,
                on_checkpoint=on_checkpoint,
                cancel_event=cancel_ev,
            )
        except Exception as exc:  # noqa: BLE001 - fail-closed worker boundary
            if cancel_ev.is_set():
                run.state = "cancelled"
                run.escalation_reason = "cancelled during execution"
                run.last_checkpoint_stage = "cancelled"
            else:
                run.state = "validation_failed"
                run.escalation_required = True
                run.escalation_reason = redact_text(f"worker execution error: {type(exc).__name__}: {exc}")
                run.last_checkpoint_stage = "validation_failed"
            run.completed_at = utc_now_iso()
            self.store.save_run(run, checkpoint_stage=run.last_checkpoint_stage)

    def _record_audit(
        self,
        *,
        run: ProvisioningRun,
        event_type: str,
        actor_id: str,
        payload: dict[str, Any],
    ) -> None:
        ts = utc_now_iso()
        self.store.append_audit_event(
            AuditEvent(
                event_id=stable_prefixed_id("evt", [run.run_id, event_type, actor_id, ts]),
                trace_id=run.trace_id,
                actor=actor_id,
                customer_id=run.customer_id,
                product_id=run.product_id,
                action=event_type,
                resource_type="provisioning_run",
                resource_id=run.run_id,
                outcome=run.state,
                metadata={"environment": run.environment, **payload},
                timestamp=ts,
                agent_id=run.orchestrator_agent_id,
                source_reference=run.source_commit,
            )
        )

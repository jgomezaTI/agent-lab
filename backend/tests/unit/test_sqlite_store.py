from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3
import tempfile
from typing import Any
import unittest

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.audit.events import AuditEvent
from backend.app.llm.models import ModelInvocationTelemetry
from backend.app.orchestration.models import ProvisioningRun, ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.storage.sqlite_store import (
    ConflictError,
    FourEyesViolationError,
    SqliteProvisioningStore,
)
from backend.tests.fixtures.provisioning_fixtures import SAMPLE_GRAPH, SAMPLE_SOURCE_COMMIT, make_valid_proposal


def _run_to_review(
    *,
    customer_id: str = "cust_alpha",
    product_id: str = "prod_lms",
    environment: str = "staging",
    trace_id: str = "trace_store_001",
    requested_by: str = "req_user_1",
) -> tuple[ProvisioningRun, Any, dict[str, Any]]:
    graph = dict(SAMPLE_GRAPH)
    proposal = make_valid_proposal(customer_id=customer_id, product_id=product_id)
    registry = ReviewerRegistry()
    registry.register(SecurityReviewerAgent(), mandatory=True)
    registry.register(OptimizationReviewerAgent(), mandatory=True)
    runner = ProvisioningRunner(
        orchestrator=OrchestratorAgent(),
        generator=ToolGeneratorAgent(),
        deterministic_reviewers=build_deterministic_reviewers(),
        reviewer_registry=registry,
    )
    run = runner.run(
        proposal=proposal,
        graph=graph,
        customer_id=customer_id,
        product_id=product_id,
        environment=environment,
        source_commit=SAMPLE_SOURCE_COMMIT,
        trace_id=trace_id,
        requested_by=requested_by,
        policy=ReviewerPolicy(),
    )
    return run, proposal, graph


class TestSqliteProvisioningStore(unittest.TestCase):
    def test_wal_mode_durable_reload_and_customer_scoped_queries(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "control_plane.db"
            store = SqliteProvisioningStore(db_path)
            self.assertEqual(store.get_journal_mode(), "wal")

            run_a, prop_a, graph_a = _run_to_review(customer_id="cust_a", product_id="prod_1", trace_id="tr_a")
            run_b, prop_b, graph_b = _run_to_review(customer_id="cust_b", product_id="prod_2", trace_id="tr_b")

            telemetry = ModelInvocationTelemetry(
                invocation_id="inv_store_001",
                run_id=run_a.run_id,
                trace_id=run_a.trace_id,
                role="orchestrator",
                model_profile_id="orch_standard",
                provider="stub",
                model_version="stub-v1",
                prompt_template_version="orch_v1.0.0",
                used_backup_failover=False,
                input_tokens=120,
                output_tokens=60,
                estimated_cost_usd=0.0003,
                latency_ms=14.2,
                format_retry_count=0,
                transient_retry_count=0,
                contract_valid=True,
                outcome="succeeded",
                reasoning_summary="Planned generation using sk-secret-should-be-redacted safely.",
            )
            run_a.telemetry.append(telemetry)
            run_a.total_tokens_used = 180
            run_a.total_estimated_cost_usd = 0.0003

            store.save_run(run_a, proposal=prop_a, graph=graph_a, checkpoint_stage="review")
            store.save_run(run_b, proposal=prop_b, graph=graph_b, checkpoint_stage="review")
            store.append_audit_event(
                AuditEvent(
                    event_id="evt_store_001",
                    trace_id=run_a.trace_id,
                    actor="orchestrator",
                    customer_id="cust_a",
                    product_id="prod_1",
                    action="provisioning.ready_for_human_review",
                    resource_type="provisioning_run",
                    resource_id=run_a.run_id,
                    outcome="review",
                    metadata={"run_id": run_a.run_id, "api_key": "sk-must-redact"},
                )
            )

            # Reopen fresh store instance against same SQLite file
            reopened = SqliteProvisioningStore(db_path)
            loaded_a = reopened.get_run(run_a.run_id)
            self.assertIsNotNone(loaded_a)
            assert loaded_a is not None
            self.assertEqual(loaded_a.state, "review")
            self.assertEqual(loaded_a.latest_revision.package_digest, run_a.latest_revision.package_digest)
            self.assertEqual(loaded_a.total_tokens_used, 180)
            self.assertEqual(loaded_a.budget_units_used, run_a.budget_units_used)
            self.assertEqual(len(reopened.get_telemetry(run_a.run_id)), 1)
            self.assertNotIn("sk-secret-should-be-redacted", reopened.get_telemetry(run_a.run_id)[0].reasoning_summary)

            # Customer/product isolation on list_runs
            only_a = reopened.list_runs(customer_ids={"cust_a"}, product_ids={"prod_1"})
            self.assertEqual([r.run_id for r in only_a], [run_a.run_id])
            only_b = reopened.list_runs(customer_ids={"cust_b"})
            self.assertEqual([r.run_id for r in only_b], [run_b.run_id])

            # Audit trail redaction check
            audit_events = reopened.list_audit_events(run_a.trace_id)
            self.assertEqual(len(audit_events), 1)
            self.assertEqual(audit_events[0]["metadata"]["api_key"], "[REDACTED]")

            # Verify SQLite schema has zero raw prompt or raw response columns
            conn = sqlite3.connect(db_path)
            try:
                cols = {row[1] for row in conn.execute("PRAGMA table_info(model_telemetry);").fetchall()}
                self.assertTrue(cols.isdisjoint({"raw_prompt", "raw_response", "system_prompt", "user_payload"}))
            finally:
                conn.close()

    def test_atomic_single_winner_concurrent_approval_and_idempotency(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "race.db"
            store = SqliteProvisioningStore(db_path)
            run, proposal, graph = _run_to_review(environment="production", requested_by="requester_alice")
            store.save_run(run, proposal=proposal, graph=graph, checkpoint_stage="review")
            digest = run.latest_revision.package_digest

            # Four-eyes rejects self-approval in production
            with self.assertRaises(FourEyesViolationError):
                store.record_human_decision_atomic(
                    run_id=run.run_id,
                    expected_digest=digest,
                    decision="approved",
                    decided_by="requester_alice",
                    rationale="Self-approve attempt",
                    enforce_four_eyes=True,
                )

            # Concurrent race: 8 distinct actors attempting approve/reject simultaneously
            def attempt(idx: int) -> tuple[str, str]:
                decision = "approved" if idx % 2 == 0 else "rejected"
                actor = f"approver_{idx}"
                try:
                    hd, idempotent = store.record_human_decision_atomic(
                        run_id=run.run_id,
                        expected_digest=digest,
                        decision=decision,
                        decided_by=actor,
                        rationale=f"Decision by {actor}",
                        enforce_four_eyes=True,
                    )
                    return ("ok", f"{hd.decision}:{hd.decided_by}:{idempotent}")
                except ConflictError:
                    return ("conflict", actor)

            with ThreadPoolExecutor(max_workers=8) as pool:
                outcomes = list(pool.map(attempt, range(8)))

            winners = [o for o in outcomes if o[0] == "ok"]
            conflicts = [o for o in outcomes if o[0] == "conflict"]
            self.assertEqual(len(winners), 1)
            self.assertEqual(len(conflicts), 7)

            # Audit trail recorded the four-eyes denial AND all 7 losing conflict race attempts
            events = store.list_audit_events(run.trace_id)
            denied_events = [e for e in events if e["action"] == "provisioning.approval_denied"]
            conflict_events = [e for e in events if e["action"] == "provisioning.decision_conflict"]
            self.assertEqual(len(denied_events), 1)
            self.assertEqual(len(conflict_events), 7)

            # Exact replay by the winning approver is idempotent
            final_run = store.get_run(run.run_id)
            assert final_run is not None and final_run.human_decision is not None
            replayed, is_idempotent = store.record_human_decision_atomic(
                run_id=run.run_id,
                expected_digest=digest,
                decision=final_run.human_decision.decision,
                decided_by=final_run.human_decision.decided_by,
                rationale="duplicate click",
                enforce_four_eyes=True,
            )
            self.assertTrue(is_idempotent)
            self.assertEqual(replayed.decision_id, final_run.human_decision.decision_id)

    def test_24h_review_expiration_transitions_to_expired_and_blocks_approval(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "expiry.db"
            store = SqliteProvisioningStore(db_path)
            run, proposal, graph = _run_to_review(requested_by="req_1")
            store.save_run(run, proposal=proposal, graph=graph, checkpoint_stage="review")

            future_25h = (datetime.now(timezone.utc) + timedelta(hours=25)).isoformat()
            with self.assertRaises(ConflictError) as ctx:
                store.record_human_decision_atomic(
                    run_id=run.run_id,
                    expected_digest=run.latest_revision.package_digest,
                    decision="approved",
                    decided_by="approver_bob",
                    rationale="Too late",
                    enforce_four_eyes=True,
                    now_iso=future_25h,
                )
            self.assertIn("expired", str(ctx.exception).lower())

            reloaded = store.get_run(run.run_id)
            assert reloaded is not None
            self.assertEqual(reloaded.state, "expired")
            expired_audits = [
                e for e in store.list_audit_events(run.trace_id) if e["action"] == "provisioning.decision_conflict"
            ]
            self.assertEqual(len(expired_audits), 1)
            self.assertEqual(expired_audits[0]["outcome"], "expired")


if __name__ == "__main__":
    unittest.main()

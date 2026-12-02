from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import threading
import unittest
from typing import Any

from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.llm.models import EscalationPayload
from backend.app.orchestration.gate import consolidate_gate_decision, execute_reviews_in_parallel
from backend.app.orchestration.models import ProvisioningRun, ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.orchestration.scheduler import AsyncProvisioningCoordinator
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.storage.sqlite_store import SqliteProvisioningStore
from backend.tests.fixtures.provisioning_fixtures import SAMPLE_GRAPH, SAMPLE_SOURCE_COMMIT, make_valid_proposal


class _CountingGenerator(ToolGeneratorAgent):
    def __init__(self, counter: dict[str, int], lock: threading.Lock) -> None:
        super().__init__()
        self._counter = counter
        self._lock = lock

    def generate(self, **kwargs: Any):
        with self._lock:
            prop = kwargs["proposal"]
            self._counter[prop.proposal_id] = self._counter.get(prop.proposal_id, 0) + 1
        return super().generate(**kwargs)


class _CountingSecurityReviewer(SecurityReviewerAgent):
    def __init__(self, counter: dict[str, int], lock: threading.Lock) -> None:
        super().__init__()
        self._counter = counter
        self._lock = lock

    def review(self, **kwargs: Any):
        with self._lock:
            run_id = kwargs["run_id"]
            self._counter[run_id] = self._counter.get(run_id, 0) + 1
        return super().review(**kwargs)


class TestCrashRecoveryAndFairScheduler(unittest.TestCase):
    def test_startup_recovery_resumes_from_checkpoints_without_repeating_stages_and_expires_overdue(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "recovery.db"
            store1 = SqliteProvisioningStore(db_path)

            graph = dict(SAMPLE_GRAPH)
            proposal = make_valid_proposal()
            policy = ReviewerPolicy()
            base_gen = ToolGeneratorAgent()
            det_reviewers = build_deterministic_reviewers()
            sec_rev = SecurityReviewerAgent()
            opt_rev = OptimizationReviewerAgent()

            # 1. Queued run (never started before crash)
            run_queued = ProvisioningRun(
                run_id="run_rec_queued_001",
                trace_id="trace_rec_queued_001",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="queued",
                last_checkpoint_stage="queued",
                requested_by="req_1",
            )
            store1.save_run(run_queued, proposal=proposal, graph=graph, checkpoint_stage="queued")

            # 2. Generating run (revision 1 already generated & checkpointed before crash!)
            rev1_gen = base_gen.generate(
                proposal=proposal,
                graph=graph,
                source_commit=SAMPLE_SOURCE_COMMIT,
                revision_number=1,
            )
            run_generating = ProvisioningRun(
                run_id="run_rec_gen_002",
                trace_id="trace_rec_gen_002",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="generating",
                current_iteration=1,
                budget_units_used=2,
                revisions=[rev1_gen],
                last_checkpoint_stage="revision_1_generated",
                requested_by="req_1",
            )
            store1.save_run(run_generating, proposal=proposal, graph=graph, checkpoint_stage="revision_1_generated")

            # 3. Validating run (revision 1 AND gate 1 already completed & checkpointed before crash!)
            reports = execute_reviews_in_parallel(
                run_id="run_rec_val_003",
                revision=rev1_gen,
                proposal=proposal,
                graph=graph,
                reviewers=[*det_reviewers, sec_rev, opt_rev],
                missing_mandatory_roles=[],
                step_timeout_seconds=15.0,
            )
            gate1 = consolidate_gate_decision(
                run_id="run_rec_val_003",
                revision=rev1_gen,
                reports=reports,
                policy=policy,
                current_iteration=1,
            )
            run_validating = ProvisioningRun(
                run_id="run_rec_val_003",
                trace_id="trace_rec_val_003",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="validating",
                current_iteration=1,
                budget_units_used=5,
                revisions=[rev1_gen],
                gate_decisions=[gate1],
                last_checkpoint_stage="revision_1_validated",
                requested_by="req_1",
            )
            store1.save_run(run_validating, proposal=proposal, graph=graph, checkpoint_stage="revision_1_validated")

            # 4. Overdue needs_clarification (>24h ago)
            expired_iso = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
            clar = EscalationPayload(
                escalation_id="esc_overdue_004",
                escalation_type="clarification_needed",
                blocking_reason="Missing scope",
                concrete_questions_for_human=("Which campus?",),
                expires_at=expired_iso,
            )
            run_overdue_clar = ProvisioningRun(
                run_id="run_rec_clar_004",
                trace_id="trace_rec_clar_004",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="needs_clarification",
                clarifications=[clar],
                clarification_expires_at=expired_iso,
                last_checkpoint_stage="needs_clarification",
                requested_by="req_1",
            )
            store1.save_run(run_overdue_clar, proposal=proposal, graph=graph, checkpoint_stage="needs_clarification")

            # 5. Overdue review (>24h ago) + fresh non-expired review
            run_overdue_rev = ProvisioningRun(
                run_id="run_rec_rev_005",
                trace_id="trace_rec_rev_005",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="review",
                current_iteration=1,
                revisions=[rev1_gen],
                gate_decisions=[gate1],
                review_expires_at=expired_iso,
                last_checkpoint_stage="review",
                requested_by="req_1",
            )
            store1.save_run(run_overdue_rev, proposal=proposal, graph=graph, checkpoint_stage="review")

            # --- Simulate fresh process startup on the same SQLite database ---
            store2 = SqliteProvisioningStore(db_path)
            lock = threading.Lock()
            gen_calls_by_run: dict[str, int] = {}
            rev_calls_by_run: dict[str, int] = {}

            def runner_factory() -> ProvisioningRunner:
                gen = _CountingGenerator(gen_calls_by_run, lock)
                sec = _CountingSecurityReviewer(rev_calls_by_run, lock)
                reg = ReviewerRegistry()
                reg.register(sec, mandatory=True)
                reg.register(OptimizationReviewerAgent(), mandatory=True)
                return ProvisioningRunner(
                    orchestrator=OrchestratorAgent(),
                    generator=gen,
                    deterministic_reviewers=build_deterministic_reviewers(),
                    reviewer_registry=reg,
                )

            coordinator = AsyncProvisioningCoordinator(
                store=store2,
                runner_factory=runner_factory,
                max_active_per_customer=2,
                max_global_workers=3,
            )
            try:
                summary = coordinator.recover_in_flight_runs()
                self.assertEqual(
                    set(summary["resumed_run_ids"]),
                    {"run_rec_queued_001", "run_rec_gen_002", "run_rec_val_003"},
                )
                self.assertEqual(
                    set(summary["expired_run_ids"]),
                    {"run_rec_clar_004", "run_rec_rev_005"},
                )

                r1 = coordinator.wait_for_run("run_rec_queued_001", timeout=10.0)
                r2 = coordinator.wait_for_run("run_rec_gen_002", timeout=10.0)
                r3 = coordinator.wait_for_run("run_rec_val_003", timeout=10.0)
                r4 = store2.get_run("run_rec_clar_004")
                r5 = store2.get_run("run_rec_rev_005")

                assert r1 and r2 and r3 and r4 and r5
                self.assertEqual(r1.state, "review")
                self.assertEqual(r2.state, "review")
                self.assertEqual(r3.state, "review")
                self.assertEqual(r4.state, "validation_failed")
                self.assertEqual(r5.state, "expired")

                # Verify completed stages were NOT repeated on crash recovery:
                # Only run_rec_queued_001 generated a revision after restart (1 total generator call!)
                self.assertEqual(gen_calls_by_run.get(proposal.proposal_id, 0), 1)
                # run_rec_val_003 already had gate1, so security reviewer ran 0 times for it!
                self.assertEqual(rev_calls_by_run.get("run_rec_val_003", 0), 0)
                # run_rec_gen_002 ran review exactly once after restart
                self.assertEqual(rev_calls_by_run.get("run_rec_gen_002", 0), 1)
                # Budget continued accumulating rather than resetting
                self.assertGreater(r3.budget_units_used, 5)
            finally:
                coordinator.shutdown(wait=True)

    def test_fair_round_robin_prevents_single_customer_starvation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SqliteProvisioningStore(Path(tmp) / "fair.db")
            graph_a = dict(SAMPLE_GRAPH)
            prop_a = make_valid_proposal(customer_id="cust_a", product_id="prod_lms")
            graph_b = dict(SAMPLE_GRAPH)
            prop_b = make_valid_proposal(customer_id="cust_b", product_id="prod_lms")

            def runner_factory() -> ProvisioningRunner:
                reg = ReviewerRegistry()
                reg.register(SecurityReviewerAgent(), mandatory=True)
                reg.register(OptimizationReviewerAgent(), mandatory=True)
                return ProvisioningRunner(
                    orchestrator=OrchestratorAgent(),
                    generator=ToolGeneratorAgent(),
                    deterministic_reviewers=build_deterministic_reviewers(),
                    reviewer_registry=reg,
                )

            # Start paused so we enqueue backlog deterministically before starting 1 worker
            coordinator = AsyncProvisioningCoordinator(
                store=store,
                runner_factory=runner_factory,
                max_active_per_customer=1,
                max_global_workers=1,
                auto_start=False,
            )
            try:
                for i in range(3):
                    coordinator.enqueue_run(
                        ProvisioningRun(
                            run_id=f"run_fair_a_{i}",
                            trace_id=f"tr_fair_a_{i}",
                            customer_id="cust_a",
                            product_id="prod_lms",
                            environment="local",
                            proposal_id=prop_a.proposal_id,
                            graph_id=str(graph_a["graph_id"]),
                            source_commit=SAMPLE_SOURCE_COMMIT,
                            policy=ReviewerPolicy(),
                            orchestrator_agent_id="orchestrator_agent_v1",
                            state="queued",
                            last_checkpoint_stage="queued",
                        ),
                        proposal=prop_a,
                        graph=graph_a,
                    )
                for i in range(2):
                    coordinator.enqueue_run(
                        ProvisioningRun(
                            run_id=f"run_fair_b_{i}",
                            trace_id=f"tr_fair_b_{i}",
                            customer_id="cust_b",
                            product_id="prod_lms",
                            environment="local",
                            proposal_id=prop_b.proposal_id,
                            graph_id=str(graph_b["graph_id"]),
                            source_commit=SAMPLE_SOURCE_COMMIT,
                            policy=ReviewerPolicy(),
                            orchestrator_agent_id="orchestrator_agent_v1",
                            state="queued",
                            last_checkpoint_stage="queued",
                        ),
                        proposal=prop_b,
                        graph=graph_b,
                    )

                coordinator.start()
                for rid in ("run_fair_a_0", "run_fair_a_1", "run_fair_a_2", "run_fair_b_0", "run_fair_b_1"):
                    res = coordinator.wait_for_run(rid, timeout=10.0)
                    assert res is not None
                    self.assertEqual(res.state, "review")

                # Round-robin order alternates customers: cust_a, cust_b, cust_a, cust_b, cust_a
                dispatched_customers = [cid for cid, _ in coordinator.dispatch_history]
                self.assertEqual(dispatched_customers, ["cust_a", "cust_b", "cust_a", "cust_b", "cust_a"])
            finally:
                coordinator.shutdown(wait=True)

    def test_crash_recovery_enforces_persisted_active_elapsed_seconds_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "timeout_recovery.db"
            store1 = SqliteProvisioningStore(db_path)
            graph = dict(SAMPLE_GRAPH)
            proposal = make_valid_proposal()
            policy = ReviewerPolicy(total_timeout_seconds=10.0)

            # Simulate a run that already consumed 10.5s of active execution before crashing
            run_near_timeout = ProvisioningRun(
                run_id="run_timeout_rec_01",
                trace_id="trace_timeout_rec_01",
                customer_id="cust_alpha",
                product_id="prod_lms",
                environment="staging",
                proposal_id=proposal.proposal_id,
                graph_id=str(graph["graph_id"]),
                source_commit=SAMPLE_SOURCE_COMMIT,
                policy=policy,
                orchestrator_agent_id="orchestrator_agent_v1",
                state="queued",
                last_checkpoint_stage="queued",
                active_elapsed_seconds=10.5,
            )
            store1.save_run(run_near_timeout, proposal=proposal, graph=graph, checkpoint_stage="queued")

            # Reopen fresh store and coordinator -> must fail closed on total timeout instead of resetting to 0
            store2 = SqliteProvisioningStore(db_path)
            reloaded = store2.get_run("run_timeout_rec_01")
            assert reloaded is not None
            self.assertAlmostEqual(reloaded.active_elapsed_seconds, 10.5, places=3)

            def runner_factory() -> ProvisioningRunner:
                reg = ReviewerRegistry()
                reg.register(SecurityReviewerAgent(), mandatory=True)
                reg.register(OptimizationReviewerAgent(), mandatory=True)
                return ProvisioningRunner(
                    orchestrator=OrchestratorAgent(),
                    generator=ToolGeneratorAgent(),
                    deterministic_reviewers=build_deterministic_reviewers(),
                    reviewer_registry=reg,
                )

            coord = AsyncProvisioningCoordinator(store=store2, runner_factory=runner_factory, max_global_workers=1)
            try:
                coord.recover_in_flight_runs()
                final = coord.wait_for_run("run_timeout_rec_01", timeout=5.0)
                assert final is not None
                self.assertEqual(final.state, "validation_failed")
                self.assertIn("timeout", final.escalation_reason.lower())
                self.assertEqual(len(final.revisions), 0)
            finally:
                coord.shutdown(wait=True)


if __name__ == "__main__":
    unittest.main()

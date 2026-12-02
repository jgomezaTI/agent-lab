from __future__ import annotations

from datetime import datetime, timedelta, timezone
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
from typing import Any

from backend.app.agents.llm_adapters import (
    create_llm_optimization_reviewer_agent,
    create_llm_orchestrator_agent,
    create_llm_security_reviewer_agent,
    create_llm_tool_generator_agent,
)
from backend.app.agents.optimization_reviewer import OptimizationReviewerAgent
from backend.app.agents.orchestrator_agent import OrchestratorAgent
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.security_reviewer import SecurityReviewerAgent
from backend.app.agents.tool_generator import ToolGeneratorAgent
from backend.app.api.auth import AuthenticatedActor, StaticTokenAuthenticator
from backend.app.api.fastapi_router import build_fastapi_router
from backend.app.api.http_app import ControlPlaneHTTPApp
from backend.app.api.service import ControlPlaneService
from backend.app.llm.models import ModelProfile, ModelProfileRegistry
from backend.app.llm.prompt_registry import PromptRegistry
from backend.app.llm.providers import StubLLMProvider
from backend.app.llm.resilient_client import ResilientLLMClient
from backend.app.orchestration.models import OrchestratorDecision, ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.orchestration.scheduler import AsyncProvisioningCoordinator
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.app.provisioning.publisher import MockPublisher, PublicationDenied
from backend.app.storage.sqlite_store import SqliteProvisioningStore
from backend.tests.fixtures.llm_control_plane_fixtures import (
    ATTENDANCE_GRAPH,
    ATTENDANCE_SOURCE_COMMIT,
    NOVEL_ATTENDANCE_TOOL_SOURCE,
    NOVEL_ATTENDANCE_TOOL_TEST,
    make_novel_attendance_proposal,
)
from backend.tests.fixtures.provisioning_fixtures import (
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    make_valid_proposal,
)


def _make_actors() -> tuple[StaticTokenAuthenticator, dict[str, dict[str, str]]]:
    actors = {
        "tok_req": AuthenticatedActor(
            actor_id="req_alice",
            roles=frozenset({"requester"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        ),
        "tok_dual": AuthenticatedActor(
            actor_id="dual_alice",
            roles=frozenset({"requester", "approver"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        ),
        "tok_app": AuthenticatedActor(
            actor_id="app_bob",
            roles=frozenset({"approver"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        ),
        "tok_aud": AuthenticatedActor(
            actor_id="aud_carol",
            roles=frozenset({"auditor"}),
            customer_ids=frozenset({"cust_alpha"}),
            product_ids=frozenset({"portal_edu"}),
        ),
        "tok_other_cust": AuthenticatedActor(
            actor_id="eve_other",
            roles=frozenset({"requester", "approver", "auditor"}),
            customer_ids=frozenset({"cust_other"}),
            product_ids=frozenset({"portal_edu"}),
        ),
    }
    headers = {name: {"Authorization": f"Bearer {tok}"} for tok, name in [
        ("tok_req", "req"),
        ("tok_dual", "dual"),
        ("tok_app", "app"),
        ("tok_aud", "aud"),
        ("tok_other_cust", "other"),
    ]}
    return StaticTokenAuthenticator(actors), headers


def _default_runner_factory() -> ProvisioningRunner:
    reg = ReviewerRegistry()
    reg.register(SecurityReviewerAgent(), mandatory=True)
    reg.register(OptimizationReviewerAgent(), mandatory=True)
    return ProvisioningRunner(
        orchestrator=OrchestratorAgent(),
        generator=ToolGeneratorAgent(),
        deterministic_reviewers=build_deterministic_reviewers(),
        reviewer_registry=reg,
    )


class TestAsyncControlPlaneAPI(unittest.TestCase):
    def test_full_async_lifecycle_four_eyes_validation_expiration_and_wsgi(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SqliteProvisioningStore(Path(tmp) / "api.db")
            coord = AsyncProvisioningCoordinator(
                store=store,
                runner_factory=_default_runner_factory,
                max_active_per_customer=2,
                max_global_workers=2,
            )
            auth, hdr = _make_actors()
            service = ControlPlaneService(store=store, coordinator=coord)
            app = ControlPlaneHTTPApp(service=service, authenticator=auth)

            try:
                proposal = make_valid_proposal(customer_id="cust_alpha", product_id="portal_edu")
                create_body = {
                    "customer_id": "cust_alpha",
                    "product_id": "portal_edu",
                    "environment": "staging",
                    "request_text": "Create a read-only tool to fetch course grades with bounded pagination.",
                    "risk_tier": "standard",
                    "max_cost_usd": 2.0,
                    "proposal": proposal.to_dict(),
                    "graph": SAMPLE_GRAPH,
                    "source_commit": SAMPLE_SOURCE_COMMIT,
                }

                # 401 without Authorization header
                code, _, _ = app.handle_request("POST", "/v1/provisioning/runs", body=create_body)
                self.assertEqual(code, 401)

                # 403 for auditor trying to create run or cross-customer requester
                code, _, _ = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["aud"], body=create_body)
                self.assertEqual(code, 403)
                code, _, _ = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["other"], body=create_body)
                self.assertEqual(code, 403)

                # 400 on requestBody validation error (unexpected field)
                bad_body = {**create_body, "unexpected_field": "nope"}
                code, _, _ = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["dual"], body=bad_body)
                self.assertEqual(code, 400)

                # 202 Accepted immediately on valid POST
                code, _, created = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["dual"], body=create_body)
                self.assertEqual(code, 202)
                run_id = created["run_id"]
                self.assertIn(created["state"], {"queued", "running"})

                # Wait for async worker completion into `review`
                completed = coord.wait_for_run(run_id, timeout=10.0)
                assert completed is not None
                self.assertEqual(completed.state, "review")

                # GET /runs (scoped) & cross-customer isolation on GET /runs/{run_id}
                code, _, listed = app.handle_request("GET", "/v1/provisioning/runs?states=review", headers=hdr["aud"])
                self.assertEqual(code, 200)
                self.assertEqual(listed["count"], 1)

                code, _, _ = app.handle_request("GET", f"/v1/provisioning/runs/{run_id}", headers=hdr["other"])
                self.assertEqual(code, 403)

                # GET /summary includes code, tests, diff, orchestrator decisions, cost/latency, and digest
                code, _, summary = app.handle_request("GET", f"/v1/provisioning/runs/{run_id}/summary", headers=hdr["app"])
                self.assertEqual(code, 200)
                digest = summary["package_digest"]
                self.assertEqual(len(digest), 64)
                self.assertIsNotNone(summary["review_expires_at"])
                self.assertIn("tool_impl.py", summary["code_diff"])
                self.assertIn("+++ rev1/tool_impl.py", summary["code_diff"]["tool_impl.py"])
                self.assertGreaterEqual(len(summary["orchestrator_decisions"]), 3)
                self.assertIn("total_latency_ms", summary)
                self.assertIn("latency_by_role_ms", summary)

                # 400 on invalid digest format
                code, _, _ = app.handle_request(
                    "POST", f"/v1/provisioning/runs/{run_id}/approve", headers=hdr["app"], body={"expected_digest": "short"}
                )
                self.assertEqual(code, 400)

                # 403 for non-approver role (requester) and cross-customer actor trying to approve/reject
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["req"],
                    body={"expected_digest": digest},
                )
                self.assertEqual(code, 403)
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/reject",
                    headers=hdr["other"],
                    body={"expected_digest": digest, "rationale": "Cross-customer attempt"},
                )
                self.assertEqual(code, 403)

                # 403 on self-approval in staging (four-eyes!) even though dual_alice has approver role
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["dual"],
                    body={"expected_digest": digest, "rationale": "Self-approve staging"},
                )
                self.assertEqual(code, 403)

                # 409 on stale digest mismatch
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["app"],
                    body={"expected_digest": "0" * 64, "rationale": "Stale digest"},
                )
                self.assertEqual(code, 409)

                # 200 on distinct approver approval + idempotent duplicate
                code, _, approved = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["app"],
                    body={"expected_digest": digest, "rationale": "Verified summary and checks."},
                )
                self.assertEqual(code, 200)
                self.assertEqual(approved["state"], "approved")
                self.assertFalse(approved["idempotent"])

                code, _, dup = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["app"],
                    body={"expected_digest": digest, "rationale": "Retry click"},
                )
                self.assertEqual(code, 200)
                self.assertTrue(dup["idempotent"])

                # 409 on competing reject after already approved
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/reject",
                    headers=hdr["app"],
                    body={"expected_digest": digest, "rationale": "Too late to reject"},
                )
                self.assertEqual(code, 409)

                # GET /audit returns redacted chronological events + denied & conflict audits + telemetry
                code, _, audit_doc = app.handle_request("GET", f"/v1/provisioning/runs/{run_id}/audit", headers=hdr["aud"])
                self.assertEqual(code, 200)
                self.assertGreaterEqual(len(audit_doc["audit_events"]), 2)
                self.assertEqual(audit_doc["trace_id"], created["trace_id"])
                actions = [e["action"] for e in audit_doc["audit_events"]]
                self.assertIn("provisioning.approve_denied", actions)
                self.assertIn("provisioning.reject_denied", actions)
                self.assertIn("provisioning.decision_conflict", actions)
                self.assertIn("provisioning.approved", actions)

                # Local environment allows self-approval by dual_alice
                local_body = {**create_body, "environment": "local"}
                code, _, local_created = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["dual"], body=local_body)
                self.assertEqual(code, 202)
                local_run = coord.wait_for_run(local_created["run_id"], timeout=10.0)
                assert local_run is not None and local_run.latest_revision is not None
                code, _, local_approved = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{local_run.run_id}/approve",
                    headers=hdr["dual"],
                    body={"expected_digest": local_run.latest_revision.package_digest},
                )
                self.assertEqual(code, 200)
                self.assertEqual(local_approved["state"], "approved")

                # Reject with missing rationale returns 400; valid reject returns 200
                sandbox_body = {**create_body, "environment": "sandbox"}
                code, _, sb_created = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["req"], body=sandbox_body)
                self.assertEqual(code, 202)
                sb_run = coord.wait_for_run(sb_created["run_id"], timeout=10.0)
                assert sb_run is not None and sb_run.latest_revision is not None
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{sb_run.run_id}/reject",
                    headers=hdr["app"],
                    body={"expected_digest": sb_run.latest_revision.package_digest, "rationale": ""},
                )
                self.assertEqual(code, 400)
                code, _, rejected = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{sb_run.run_id}/reject",
                    headers=hdr["app"],
                    body={"expected_digest": sb_run.latest_revision.package_digest, "rationale": "Scope needs refinement"},
                )
                self.assertEqual(code, 200)
                self.assertEqual(rejected["state"], "rejected")

                # 24h expiration blocks approval with 409
                exp_body = {**create_body, "environment": "sandbox"}
                code, _, exp_created = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["req"], body=exp_body)
                exp_run = coord.wait_for_run(exp_created["run_id"], timeout=10.0)
                assert exp_run is not None and exp_run.latest_revision is not None
                future_25h = (datetime.now(timezone.utc) + timedelta(hours=25)).isoformat()
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{exp_run.run_id}/approve",
                    headers=hdr["app"],
                    body={"expected_digest": exp_run.latest_revision.package_digest},
                    now_iso=future_25h,
                )
                self.assertEqual(code, 409)

                # Smoke test WSGI __call__ directly
                captured: list[str] = []

                def start_response(status: str, _headers: list[tuple[str, str]]) -> None:
                    captured.append(status)

                wsgi_body = b"".join(
                    app(
                        {
                            "REQUEST_METHOD": "GET",
                            "PATH_INFO": f"/v1/provisioning/runs/{run_id}",
                            "QUERY_STRING": "",
                            "HTTP_AUTHORIZATION": "Bearer tok_aud",
                            "wsgi.input": io.BytesIO(b""),
                            "CONTENT_LENGTH": "0",
                        },
                        start_response,
                    )
                )
                self.assertTrue(captured[0].startswith("200 "))
                self.assertEqual(json.loads(wsgi_body.decode("utf-8"))["run_id"], run_id)
            finally:
                coord.shutdown(wait=True)

    def test_clarification_pause_and_resume_preserves_run_id_and_trace_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SqliteProvisioningStore(Path(tmp) / "clarify.db")
            registry = ModelProfileRegistry()
            for role, tpl in (
                ("orchestrator", "orch_v1.0.0"),
                ("tool_generator", "gen_v1.0.0"),
                ("security_reviewer", "sec_v1.0.0"),
                ("optimization_reviewer", "opt_v1.0.0"),
            ):
                registry.register(
                    ModelProfile(
                        profile_id=f"{role}_std",
                        role=role,
                        risk_tier="standard",
                        provider="stub",
                        model_name="stub-llm",
                        prompt_template_version=tpl,
                    )
                )

            def stub_handler(req: Any, _idx: int) -> str:
                if req.role == "orchestrator":
                    if '"initialized"' in req.user_payload and '"section_scope"' not in req.user_payload:
                        return json.dumps(
                            {
                                "action": "request_clarification",
                                "rationale": "Need operator confirmation of attendance scope before generation.",
                                "clarification": {
                                    "blocking_reason": "Ambiguous attendance aggregation scope.",
                                    "missing_evidence_items": ["section_scope"],
                                    "concrete_questions_for_human": ["Should attendance be grouped by module?"],
                                },
                            }
                        )
                    if '"initialized"' in req.user_payload:
                        return json.dumps({"action": "dispatch_generation", "rationale": "Clarification answered; generate tool."})
                    if '"generating"' in req.user_payload:
                        return json.dumps({"action": "dispatch_reviews", "rationale": "Dispatch reviews."})
                    return json.dumps(
                        {
                            "action": "advance_to_human_review",
                            "rationale": "All checks passed.",
                            "executive_summary": "Ready after operator clarification.",
                        }
                    )
                if req.role == "tool_generator":
                    return json.dumps(
                        {
                            "refuse": False,
                            "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                            "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                        }
                    )
                return json.dumps({"verdict": "approved", "summary": "Clean.", "findings": []})

            def runner_factory() -> ProvisioningRunner:
                holder: dict[str, Any] = {}
                client = ResilientLLMClient(
                    profile_registry=registry,
                    prompt_registry=PromptRegistry(),
                    providers={"stub": StubLLMProvider(handler=stub_handler)},
                )
                rev_reg = ReviewerRegistry()
                rev_reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
                rev_reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)
                return ProvisioningRunner(
                    orchestrator=create_llm_orchestrator_agent(client),
                    generator=create_llm_tool_generator_agent(client, run_context_holder=holder),
                    deterministic_reviewers=build_deterministic_reviewers(),
                    reviewer_registry=rev_reg,
                    run_context_holder=holder,
                )

            coord = AsyncProvisioningCoordinator(store=store, runner_factory=runner_factory, max_global_workers=2)
            auth, hdr = _make_actors()
            service = ControlPlaneService(store=store, coordinator=coord)
            app = ControlPlaneHTTPApp(service=service, authenticator=auth)

            try:
                proposal = make_novel_attendance_proposal(customer_id="cust_alpha", product_id="portal_edu")
                code, _, created = app.handle_request(
                    "POST",
                    "/v1/provisioning/runs",
                    headers=hdr["req"],
                    body={
                        "customer_id": "cust_alpha",
                        "product_id": "portal_edu",
                        "environment": "staging",
                        "request_text": "Create a read-only attendance summary tool grouped by module.",
                        "proposal": proposal.to_dict(),
                        "graph": ATTENDANCE_GRAPH,
                        "source_commit": ATTENDANCE_SOURCE_COMMIT,
                    },
                )
                self.assertEqual(code, 202)
                run_id = created["run_id"]
                trace_id = created["trace_id"]

                paused = coord.wait_for_run(run_id, timeout=10.0)
                assert paused is not None
                self.assertEqual(paused.state, "needs_clarification", msg=paused.escalation_reason)
                self.assertEqual(len(paused.clarifications), 1)
                esc_id = paused.clarifications[0].escalation_id

                # Submit clarification answers -> 202 and resumes under EXACT SAME run_id & trace_id
                code, _, resumed = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/clarifications",
                    headers=hdr["req"],
                    body={"escalation_id": esc_id, "answers": {"section_scope": "Group by module_id"}},
                )
                self.assertEqual(code, 202)
                self.assertEqual(resumed["run_id"], run_id)
                self.assertEqual(resumed["trace_id"], trace_id)

                final_run = coord.wait_for_run(run_id, timeout=10.0)
                assert final_run is not None
                self.assertEqual(final_run.state, "review")
                self.assertEqual(final_run.run_id, run_id)
                self.assertEqual(final_run.trace_id, trace_id)
                self.assertEqual(final_run.clarifications[0].answered_by, "req_alice")
            finally:
                coord.shutdown(wait=True)

    def test_mid_flight_cancellation_halts_subsequent_stages_and_blocks_approval_and_publication(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SqliteProvisioningStore(Path(tmp) / "cancel.db")
            in_orch_event = threading.Event()
            release_orch_event = threading.Event()
            gen_calls = {"count": 0}

            class _CountingGen(ToolGeneratorAgent):
                def generate(self, **kwargs: Any):
                    gen_calls["count"] += 1
                    return super().generate(**kwargs)

            def slow_decider(ctx: Any) -> OrchestratorDecision:
                in_orch_event.set()
                release_orch_event.wait(timeout=5.0)
                return OrchestratorDecision(
                    decision_id=f"orch_slow_{ctx.step_number}",
                    run_id=ctx.run.run_id,
                    step_number=ctx.step_number,
                    orchestrator_agent_id="slow_orch",
                    action="dispatch_generation",
                    rationale="Would dispatch generation if not cancelled.",
                )

            def runner_factory() -> ProvisioningRunner:
                reg = ReviewerRegistry()
                reg.register(SecurityReviewerAgent(), mandatory=True)
                reg.register(OptimizationReviewerAgent(), mandatory=True)
                return ProvisioningRunner(
                    orchestrator=OrchestratorAgent(agent_id="slow_orch", model_decider=slow_decider),
                    generator=_CountingGen(),
                    deterministic_reviewers=build_deterministic_reviewers(),
                    reviewer_registry=reg,
                )

            coord = AsyncProvisioningCoordinator(store=store, runner_factory=runner_factory, max_global_workers=1)
            auth, hdr = _make_actors()
            service = ControlPlaneService(store=store, coordinator=coord)
            app = ControlPlaneHTTPApp(service=service, authenticator=auth)

            try:
                proposal = make_valid_proposal(customer_id="cust_alpha", product_id="portal_edu")
                code, _, created = app.handle_request(
                    "POST",
                    "/v1/provisioning/runs",
                    headers=hdr["req"],
                    body={
                        "customer_id": "cust_alpha",
                        "product_id": "portal_edu",
                        "environment": "staging",
                        "request_text": "Create a bounded course grades lookup tool.",
                        "proposal": proposal.to_dict(),
                        "graph": SAMPLE_GRAPH,
                        "source_commit": SAMPLE_SOURCE_COMMIT,
                    },
                )
                self.assertEqual(code, 202)
                run_id = created["run_id"]

                # Wait until worker is actively inside orchestrator step
                self.assertTrue(in_orch_event.wait(timeout=5.0))

                # Trigger cancel in parallel while releasing orchestrator barrier
                def release_soon() -> None:
                    release_orch_event.set()

                timer = threading.Timer(0.05, release_soon)
                timer.start()
                code, _, cancel_resp = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/cancel",
                    headers=hdr["req"],
                    body={"reason": "Operator stopped superseded run"},
                )
                timer.join()
                self.assertEqual(code, 200)
                self.assertEqual(cancel_resp["state"], "cancelled")

                # Subsequent generator/sandbox stages MUST NOT have executed!
                self.assertEqual(gen_calls["count"], 0)

                # Approval of cancelled run must be rejected with 409
                code, _, _ = app.handle_request(
                    "POST",
                    f"/v1/provisioning/runs/{run_id}/approve",
                    headers=hdr["app"],
                    body={"expected_digest": "a" * 64},
                )
                self.assertEqual(code, 409)

                # Publication of cancelled run must raise PublicationDenied
                cancelled_run = store.get_run(run_id)
                assert cancelled_run is not None
                with self.assertRaises(PublicationDenied):
                    MockPublisher().publish_run_artifact(cancelled_run, runtime_id="rt_cust_alpha")
            finally:
                release_orch_event.set()
                coord.shutdown(wait=True)

    def test_queue_overflow_returns_429_and_optional_fastapi_router_handles_missing_dep(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = SqliteProvisioningStore(Path(tmp) / "queue.db")
            coord = AsyncProvisioningCoordinator(
                store=store,
                runner_factory=_default_runner_factory,
                max_active_per_customer=1,
                max_global_workers=1,
                max_queue_depth_per_customer=2,
                auto_start=False,
            )
            auth, hdr = _make_actors()
            service = ControlPlaneService(store=store, coordinator=coord)
            app = ControlPlaneHTTPApp(service=service, authenticator=auth)

            proposal = make_valid_proposal(customer_id="cust_alpha", product_id="portal_edu")
            body = {
                "customer_id": "cust_alpha",
                "product_id": "portal_edu",
                "environment": "local",
                "request_text": "Create a bounded course grades lookup tool.",
                "proposal": proposal.to_dict(),
                "graph": SAMPLE_GRAPH,
                "source_commit": SAMPLE_SOURCE_COMMIT,
            }
            c1, _, _ = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["req"], body=body)
            c2, _, _ = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["req"], body=body)
            c3, _, err = app.handle_request("POST", "/v1/provisioning/runs", headers=hdr["req"], body=body)
            self.assertEqual(c1, 202)
            self.assertEqual(c2, 202)
            self.assertEqual(c3, 429)
            self.assertEqual(err["error"], "too_many_requests")

            # Optional FastAPI router cleanly reports missing dependency when FastAPI isn't installed
            try:
                router = build_fastapi_router(service=service, authenticator=auth)
                self.assertIsNotNone(router)
            except ImportError as exc:
                self.assertIn("FastAPI", str(exc))


if __name__ == "__main__":
    unittest.main()

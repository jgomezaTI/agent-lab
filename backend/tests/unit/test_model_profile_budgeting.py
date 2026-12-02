from __future__ import annotations

import json
import unittest
from typing import Any

from backend.app.agents.llm_adapters import (
    create_llm_optimization_reviewer_agent,
    create_llm_orchestrator_agent,
    create_llm_security_reviewer_agent,
    create_llm_tool_generator_agent,
)
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.llm.models import ModelProfile, ModelProfileRegistry
from backend.app.llm.ports import LLMRequest, LLMResponse
from backend.app.llm.prompt_registry import PromptRegistry
from backend.app.llm.providers import StubLLMProvider
from backend.app.llm.resilient_client import ResilientLLMClient
from backend.app.orchestration.models import ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.tests.fixtures.llm_control_plane_fixtures import (
    ATTENDANCE_GRAPH,
    ATTENDANCE_SOURCE_COMMIT,
    NOVEL_ATTENDANCE_TOOL_SOURCE,
    NOVEL_ATTENDANCE_TOOL_TEST,
    make_novel_attendance_proposal,
)


def _build_tiered_registry() -> ModelProfileRegistry:
    registry = ModelProfileRegistry()
    roles_and_prompts = (
        ("orchestrator", "orch_v1.0.0"),
        ("tool_generator", "gen_v1.0.0"),
        ("security_reviewer", "sec_v1.0.0"),
        ("optimization_reviewer", "opt_v1.0.0"),
    )
    for role, prompt_ver in roles_and_prompts:
        registry.register(
            ModelProfile(
                profile_id=f"{role}_low_fast",
                role=role,
                risk_tier="low",
                provider="stub",
                model_name="fast-lite-v1",
                prompt_template_version=prompt_ver,
                cost_per_1k_input_usd=0.0005,
                cost_per_1k_output_usd=0.001,
            )
        )
        registry.register(
            ModelProfile(
                profile_id=f"{role}_std_balanced",
                role=role,
                risk_tier="standard",
                provider="stub",
                model_name="balanced-v1",
                prompt_template_version=prompt_ver,
                cost_per_1k_input_usd=0.002,
                cost_per_1k_output_usd=0.006,
            )
        )
        registry.register(
            ModelProfile(
                profile_id=f"{role}_high_reasoning",
                role=role,
                risk_tier="high",
                provider="stub",
                model_name="deep-reasoner-v2",
                prompt_template_version=prompt_ver,
                cost_per_1k_input_usd=0.010,
                cost_per_1k_output_usd=0.030,
            )
        )
    return registry


def _make_clean_stub_provider() -> StubLLMProvider:
    def handler(req: LLMRequest, _idx: int) -> LLMResponse:
        if req.role == "orchestrator":
            if '"initialized"' in req.user_payload:
                content = json.dumps({"action": "dispatch_generation", "rationale": "Generate tool."})
            elif '"generating"' in req.user_payload:
                content = json.dumps({"action": "dispatch_reviews", "rationale": "Run reviews."})
            else:
                content = json.dumps(
                    {
                        "action": "advance_to_human_review",
                        "rationale": "All checks passed.",
                        "executive_summary": "Ready for approval.",
                    }
                )
        elif req.role == "tool_generator":
            content = json.dumps(
                {
                    "refuse": False,
                    "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                    "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                }
            )
        else:
            content = json.dumps({"verdict": "approved", "summary": "Clean.", "findings": []})
        return LLMResponse(
            content=content,
            model_version=req.model_name,
            input_tokens=500,
            output_tokens=200,
            latency_ms=12.5,
        )

    return StubLLMProvider(handler=handler)


class TestModelProfileBudgeting(unittest.TestCase):
    def _run_for_tier(self, *, risk_tier: str, max_cost_usd: float) -> tuple[Any, StubLLMProvider]:
        provider = _make_clean_stub_provider()
        client = ResilientLLMClient(
            providers={"stub": provider},
            profile_registry=_build_tiered_registry(),
            prompt_registry=PromptRegistry(),
        )
        holder: dict[str, Any] = {}
        rev_reg = ReviewerRegistry()
        rev_reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        rev_reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)

        runner = ProvisioningRunner(
            orchestrator=create_llm_orchestrator_agent(client),
            generator=create_llm_tool_generator_agent(client, run_context_holder=holder),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=rev_reg,
            run_context_holder=holder,
        )
        run = runner.run(
            proposal=make_novel_attendance_proposal(),
            graph=ATTENDANCE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            source_commit=ATTENDANCE_SOURCE_COMMIT,
            trace_id=f"trace_tier_{risk_tier}_{max_cost_usd}",
            policy=ReviewerPolicy(),
            risk_tier=risk_tier,
            max_cost_usd=max_cost_usd,
        )
        return run, provider

    def test_low_vs_high_risk_tier_selects_distinct_profiles_and_aggregates_telemetry(self) -> None:
        low_run, _ = self._run_for_tier(risk_tier="low", max_cost_usd=5.0)
        high_run, _ = self._run_for_tier(risk_tier="high", max_cost_usd=5.0)

        self.assertEqual(low_run.state, "review")
        self.assertEqual(high_run.state, "review")

        # 6 LLM calls: 3 orchestrator + 1 generator + 1 security + 1 optimization
        self.assertEqual(len(low_run.telemetry), 6)
        self.assertEqual(len(high_run.telemetry), 6)

        self.assertTrue(all(t.model_version == "fast-lite-v1" for t in low_run.telemetry))
        self.assertTrue(all(t.model_profile_id.endswith("_low_fast") for t in low_run.telemetry))
        self.assertTrue(all(t.model_version == "deep-reasoner-v2" for t in high_run.telemetry))
        self.assertTrue(all(t.model_profile_id.endswith("_high_reasoning") for t in high_run.telemetry))

        # Cumulative token & cost aggregation matches exact sum of per-call telemetry
        self.assertEqual(low_run.total_tokens_used, 6 * (500 + 200))
        self.assertEqual(high_run.total_tokens_used, 6 * (500 + 200))
        self.assertAlmostEqual(
            low_run.total_estimated_cost_usd,
            sum(t.estimated_cost_usd for t in low_run.telemetry),
            places=6,
        )
        self.assertAlmostEqual(
            high_run.total_estimated_cost_usd,
            sum(t.estimated_cost_usd for t in high_run.telemetry),
            places=6,
        )
        self.assertGreater(high_run.total_estimated_cost_usd, low_run.total_estimated_cost_usd * 10)

    def test_pre_invocation_cost_budget_halts_before_exceeding_max_cost_usd(self) -> None:
        # High-tier costs 0.5*0.010 + 0.2*0.030 = $0.011 per call.
        # With max_cost_usd = $0.015, call #1 succeeds ($0.011), and call #2 MUST halt BEFORE invoking provider!
        run, provider = self._run_for_tier(risk_tier="high", max_cost_usd=0.015)

        self.assertEqual(run.state, "validation_failed")
        self.assertTrue(run.escalation_required)
        self.assertIn("cost budget", run.escalation_reason.lower())
        # Provider was invoked at most once (call #1 = $0.011 <= $0.015); call #2 was blocked pre-invocation!
        self.assertEqual(len(provider.calls), 1)
        self.assertLessEqual(run.total_estimated_cost_usd, 0.015)

    def test_zero_calls_invoked_when_initial_estimated_input_already_exceeds_tiny_budget(self) -> None:
        run, provider = self._run_for_tier(risk_tier="high", max_cost_usd=0.0001)
        self.assertEqual(run.state, "validation_failed")
        self.assertTrue(run.escalation_required)
        self.assertEqual(len(provider.calls), 0)
        self.assertEqual(run.total_estimated_cost_usd, 0.0)

    def test_failed_invocation_and_retry_overhead_recorded_in_telemetry_and_budget_units(self) -> None:
        # Orchestrator returns invalid JSON across all 3 format attempts -> fails closed,
        # yet failed telemetry AND format_retry_count MUST be attached to run.telemetry & budget_units_used!
        bad_provider = StubLLMProvider(
            scripted_responses=["not json", "still bad", "still bad"]
        )
        client = ResilientLLMClient(
            providers={"stub": bad_provider},
            profile_registry=_build_tiered_registry(),
            prompt_registry=PromptRegistry(),
            backoff_base_seconds=0.0,
        )
        holder: dict[str, Any] = {}
        rev_reg = ReviewerRegistry()
        rev_reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        rev_reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        runner = ProvisioningRunner(
            orchestrator=create_llm_orchestrator_agent(client, run_context_holder=holder),
            generator=create_llm_tool_generator_agent(client, run_context_holder=holder),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=rev_reg,
            run_context_holder=holder,
        )
        run = runner.run(
            proposal=make_novel_attendance_proposal(),
            graph=ATTENDANCE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="staging",
            source_commit=ATTENDANCE_SOURCE_COMMIT,
            trace_id="trace_failed_telemetry_01",
            policy=ReviewerPolicy(),
            risk_tier="standard",
            max_cost_usd=5.0,
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertEqual(len(run.telemetry), 1)
        self.assertEqual(run.telemetry[0].outcome, "format_failed")
        self.assertEqual(run.telemetry[0].format_retry_count, 2)
        self.assertGreater(run.total_tokens_used, 0)
        self.assertGreater(run.total_estimated_cost_usd, 0.0)
        # 1 base orchestrator unit + 2 format retry units = 3
        self.assertEqual(run.budget_units_used, 3)


if __name__ == "__main__":
    unittest.main()

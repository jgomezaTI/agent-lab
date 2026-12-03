import unittest

from backend.app.llm.models import ModelInvocationTelemetry, ModelProfile, ModelProfileRegistry
from backend.app.llm.ports import ProviderPermanentError, ProviderTransientError
from backend.app.llm.providers import StubLLMProvider
from backend.app.llm.resilient_client import LLMInvocationError, ResilientLLMClient


def _validate_simple(data: dict) -> list[str]:
    return [] if "verdict" in data else ["missing required field 'verdict'"]


class TestResilientLLMClient(unittest.TestCase):
    def _registry_with_backup(self, *, backup_approved: bool = True) -> ModelProfileRegistry:
        reg = ModelProfileRegistry()
        primary = ModelProfile(
            profile_id="sec_primary",
            role="security_reviewer",
            risk_tier="standard",
            provider="stub",
            model_name="primary-v1",
            prompt_template_version="sec_v1.0.0",
            backup_profile_id="sec_backup",
        )
        backup = ModelProfile(
            profile_id="sec_backup",
            role="security_reviewer",
            risk_tier="standard",
            provider="openai_compatible",
            model_name="backup-v1",
            prompt_template_version="sec_v1.0.0",
            security_eval_passed=backup_approved,
        )
        reg.register(backup, as_primary=False)
        reg.register(primary, as_primary=True)
        return reg

    def test_format_repair_retries_succeed_within_limit_and_record_telemetry_without_raw_prompts(self) -> None:
        recorded: list[ModelInvocationTelemetry] = []
        stub = StubLLMProvider(
            scripted_responses=[
                "{broken json",
                {"missing": "verdict"},
                {"verdict": "approved", "reasoning_summary": "Clean review; token=ghp_1234567890abcdef1234567890abcdef"},
            ]
        )
        client = ResilientLLMClient(
            providers={"stub": stub},
            profile_registry=self._registry_with_backup(),
            backoff_base_seconds=0.0,
            telemetry_sink=recorded.append,
        )
        result = client.invoke_structured(
            run_id="run_fmt_01",
            trace_id="trace_fmt_01",
            role="security_reviewer",
            risk_tier="standard",
            sections={"source": "PROPRIETARY_CODE_SENTINEL"},
            validator=_validate_simple,
        )
        self.assertEqual(result.data["verdict"], "approved")
        self.assertEqual(result.telemetry.format_retry_count, 2)
        self.assertEqual(result.telemetry.prompt_template_version, "sec_v1.0.0")
        t_dict = result.telemetry.to_dict()
        self.assertNotIn("PROPRIETARY_CODE_SENTINEL", str(t_dict))
        self.assertNotIn("ghp_1234567890", t_dict["reasoning_summary"])

    def test_transient_retries_recover_on_third_attempt(self) -> None:
        stub = StubLLMProvider(
            scripted_responses=[
                ProviderTransientError("HTTP 429 rate limited"),
                ProviderTransientError("HTTP 503 temporary outage"),
                {"verdict": "approved", "reasoning_summary": "Recovered after retries."},
            ]
        )
        client = ResilientLLMClient(
            providers={"stub": stub},
            profile_registry=self._registry_with_backup(),
            backoff_base_seconds=0.0,
        )
        res = client.invoke_structured(
            run_id="run_tr_01",
            trace_id="trace_tr_01",
            role="security_reviewer",
            risk_tier="standard",
            sections={"source": "def ok(): pass"},
            validator=_validate_simple,
        )
        self.assertEqual(res.telemetry.transient_retry_count, 2)
        self.assertFalse(res.telemetry.used_backup_failover)

    def test_single_audited_backup_failover_and_fail_closed_when_backup_fails_or_unapproved(self) -> None:
        recorded: list[ModelInvocationTelemetry] = []
        primary_stub = StubLLMProvider(
            scripted_responses=[ProviderPermanentError("primary down")]
        )
        backup_stub = StubLLMProvider(
            scripted_responses=[{"verdict": "approved", "reasoning_summary": "Backup evaluated cleanly."}],
            provider_name="openai_compatible",
        )
        client = ResilientLLMClient(
            providers={"stub": primary_stub, "openai_compatible": backup_stub},
            profile_registry=self._registry_with_backup(backup_approved=True),
            backoff_base_seconds=0.0,
            telemetry_sink=recorded.append,
        )
        res = client.invoke_structured(
            run_id="run_fb_01",
            trace_id="trace_fb_01",
            role="security_reviewer",
            risk_tier="standard",
            sections={"source": "def ok(): pass"},
            validator=_validate_simple,
        )
        self.assertTrue(res.telemetry.used_backup_failover)
        self.assertEqual(res.telemetry.model_profile_id, "sec_backup")
        self.assertEqual(len(recorded), 2)
        self.assertEqual(len(res.attempt_telemetry), 2)
        self.assertEqual(res.attempt_telemetry[0].outcome, "provider_failed")
        self.assertEqual(res.attempt_telemetry[1].used_backup_failover, True)

        # Unapproved backup profile must fail closed without invoking backup provider
        bad_primary = StubLLMProvider(scripted_responses=[ProviderPermanentError("primary down")])
        bad_backup = StubLLMProvider(
            scripted_responses=[{"verdict": "approved"}],
            provider_name="openai_compatible",
        )
        unapproved_client = ResilientLLMClient(
            providers={"stub": bad_primary, "openai_compatible": bad_backup},
            profile_registry=self._registry_with_backup(backup_approved=False),
            backoff_base_seconds=0.0,
        )
        with self.assertRaises(LLMInvocationError):
            unapproved_client.invoke_structured(
                run_id="run_fb_02",
                trace_id="trace_fb_02",
                role="security_reviewer",
                risk_tier="standard",
                sections={"source": "def ok(): pass"},
                validator=_validate_simple,
            )
        self.assertEqual(len(bad_backup.calls), 0)

    def test_remaining_run_timeout_caps_request_timeout_and_aborts_retries_when_exhausted(self) -> None:
        stub = StubLLMProvider(scripted_responses=[{"verdict": "approved"}])
        client = ResilientLLMClient(
            providers={"stub": stub},
            profile_registry=self._registry_with_backup(backup_approved=False),
            backoff_base_seconds=0.0,
        )
        res = client.invoke_structured(
            run_id="run_to_01",
            trace_id="trace_to_01",
            role="security_reviewer",
            risk_tier="standard",
            sections={"source": "def ok(): pass"},
            validator=_validate_simple,
            remaining_timeout_seconds=1.5,
        )
        self.assertEqual(res.data["verdict"], "approved")
        self.assertLessEqual(stub.calls[0].timeout_seconds, 1.5)

        # Already exhausted remaining timeout aborts fail-closed without calling provider
        stub2 = StubLLMProvider(scripted_responses=[{"verdict": "approved"}])
        client2 = ResilientLLMClient(
            providers={"stub": stub2},
            profile_registry=self._registry_with_backup(backup_approved=False),
        )
        with self.assertRaises(LLMInvocationError) as ctx:
            client2.invoke_structured(
                run_id="run_to_02",
                trace_id="trace_to_02",
                role="security_reviewer",
                risk_tier="standard",
                sections={"source": "def ok(): pass"},
                validator=_validate_simple,
                remaining_timeout_seconds=0.0,
            )
        self.assertEqual(ctx.exception.telemetry.outcome, "timed_out")
        self.assertEqual(len(stub2.calls), 0)

    def test_build_provider_from_env_and_gemini_api_key_fallback(self) -> None:
        import os
        from unittest.mock import patch

        from backend.app.llm.providers import GeminiProvider, OpenAICompatibleProvider, build_provider_from_env

        with patch.dict(
            os.environ,
            {
                "AGENTLAB_LLM_PROVIDER": "openai_compatible",
                "AGENTLAB_LLM_BASE_URL": "https://llm.local/v1",
                "AGENTLAB_LLM_API_KEY": "test_env_key",
            },
            clear=False,
        ):
            p_oai = build_provider_from_env()
            self.assertIsInstance(p_oai, OpenAICompatibleProvider)
            self.assertEqual(p_oai.base_url, "https://llm.local/v1")

        with patch.dict(
            os.environ,
            {
                "AGENTLAB_LLM_PROVIDER": "gemini",
                "AGENTLAB_GEMINI_API_KEY": "",
                "AGENTLAB_LLM_API_KEY": "fallback_gemini_key",
            },
            clear=False,
        ):
            p_gem = build_provider_from_env()
            self.assertIsInstance(p_gem, GeminiProvider)
            self.assertEqual(p_gem.resolve_api_key(), "fallback_gemini_key")

        with patch.dict(os.environ, {"AGENTLAB_LLM_PROVIDER": "unknown_vendor"}, clear=False):
            with self.assertRaises(ValueError):
                build_provider_from_env()

        with patch.dict(
            os.environ,
            {
                "AGENTLAB_LLM_PROVIDER": "bedrock",
                "AGENTLAB_BEDROCK_REGION": "us-east-1",
                "AGENTLAB_LLM_BASE_URL": "",
                "AGENTLAB_LLM_API_KEY": "",
                "AWS_BEARER_TOKEN_BEDROCK": "bedrock_bearer_test",
            },
            clear=False,
        ):
            p_bed = build_provider_from_env()
            self.assertIsInstance(p_bed, OpenAICompatibleProvider)
            self.assertEqual(p_bed.base_url, "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1")
            self.assertEqual(p_bed.resolve_api_key(), "bedrock_bearer_test")

    def test_strips_deepseek_think_block_before_json_validation(self) -> None:
        stub = StubLLMProvider(
            scripted_responses=['<think>reasoning internally about security</think>\n{"verdict": "approved"}']
        )
        client = ResilientLLMClient(
            providers={"stub": stub},
            profile_registry=self._registry_with_backup(backup_approved=False),
        )
        res = client.invoke_structured(
            run_id="run_think_01",
            trace_id="trace_think_01",
            role="security_reviewer",
            risk_tier="standard",
            sections={"source": "def ok(): pass"},
            validator=_validate_simple,
        )
        self.assertEqual(res.data["verdict"], "approved")
        self.assertEqual(res.telemetry.format_retry_count, 0)


if __name__ == "__main__":
    unittest.main()

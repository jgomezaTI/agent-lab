import json
from pathlib import Path
import unittest

from backend.app.llm.models import (
    EscalationPayload,
    ModelInvocationTelemetry,
    ModelProfile,
    ModelProfileRegistry,
)
from backend.app.orchestration.models import ProvisioningRun, ReviewerPolicy

CONTRACTS_DIR = Path(__file__).resolve().parents[3] / "contracts"
SPEC_CONTRACTS_DIR = (
    Path(__file__).resolve().parents[3]
    / "specs"
    / "003-llm-and-api-control-plane"
    / "contracts"
)


class TestControlPlaneContracts(unittest.TestCase):
    def test_runtime_contracts_match_spec_contracts(self) -> None:
        for name in (
            "model-profile.schema.json",
            "model-telemetry.schema.json",
            "persisted-provisioning-record.schema.json",
            "evaluation-report.schema.json",
            "control-plane-api.openapi.json",
        ):
            spec_data = json.loads((SPEC_CONTRACTS_DIR / name).read_text(encoding="utf-8"))
            runtime_data = json.loads((CONTRACTS_DIR / name).read_text(encoding="utf-8"))
            self.assertEqual(spec_data, runtime_data)

    def test_openapi_post_endpoints_declare_request_bodies(self) -> None:
        openapi = json.loads((CONTRACTS_DIR / "control-plane-api.openapi.json").read_text(encoding="utf-8"))
        for path in (
            "/v1/provisioning/runs",
            "/v1/provisioning/runs/{run_id}/clarifications",
            "/v1/provisioning/runs/{run_id}/approve",
            "/v1/provisioning/runs/{run_id}/reject",
        ):
            self.assertIn("requestBody", openapi["paths"][path]["post"], msg=f"Missing requestBody for {path}")

    def test_model_profile_and_telemetry_satisfy_schemas_and_forbid_raw_prompts(self) -> None:
        profile = ModelProfile(
            profile_id="sec_primary_v1",
            role="security_reviewer",
            risk_tier="high",
            provider="stub",
            model_name="stub-sec-v1",
            prompt_template_version="sec_v1.0.0",
            backup_profile_id="sec_backup_v1",
        )
        profile_schema = json.loads((CONTRACTS_DIR / "model-profile.schema.json").read_text(encoding="utf-8"))
        p_dict = profile.to_dict()
        for req in profile_schema["required"]:
            self.assertIn(req, p_dict)

        telemetry = ModelInvocationTelemetry(
            invocation_id="inv_0001",
            run_id="run_0001",
            trace_id="trace_0001",
            role="security_reviewer",
            model_profile_id=profile.profile_id,
            provider="stub",
            model_version="stub-sec-v1",
            prompt_template_version="sec_v1.0.0",
            used_backup_failover=False,
            input_tokens=400,
            output_tokens=120,
            estimated_cost_usd=0.0008,
            latency_ms=12.5,
            format_retry_count=0,
            transient_retry_count=0,
            contract_valid=True,
            outcome="succeeded",
            reasoning_summary="Checked isolation; no ghp_1234567890abcdef1234567890abcdef1234 exposed.",
        )
        t_schema = json.loads((CONTRACTS_DIR / "model-telemetry.schema.json").read_text(encoding="utf-8"))
        t_dict = telemetry.to_dict()
        for req in t_schema["required"]:
            self.assertIn(req, t_dict)
        self.assertEqual(set(t_dict.keys()), set(t_schema["properties"].keys()))
        self.assertNotIn("raw_prompt", t_dict)
        self.assertNotIn("raw_response", t_dict)
        self.assertNotIn("ghp_1234567890", t_dict["reasoning_summary"])

    def test_model_profile_registry_rejects_cycles_and_unapproved_backups(self) -> None:
        reg = ModelProfileRegistry()
        p1 = ModelProfile("orch_a", "orchestrator", "standard", "stub", "m1", "orch_v1.0.0", backup_profile_id="orch_b")
        p2 = ModelProfile("orch_b", "orchestrator", "standard", "stub", "m2", "orch_v1.0.0", backup_profile_id="orch_a")
        reg.register(p1)
        with self.assertRaises(ValueError):
            reg.register(p2, as_primary=False)

        unapproved_backup = ModelProfile(
            "orch_bad", "orchestrator", "standard", "stub", "m3", "orch_v1.0.0", security_eval_passed=False
        )
        p3 = ModelProfile("orch_c", "orchestrator", "high", "stub", "m1", "orch_v1.0.0", backup_profile_id="orch_bad")
        reg.register(unapproved_backup, as_primary=False)
        reg.register(p3)
        with self.assertRaises(PermissionError):
            reg.resolve_backup(p3)

    def test_persisted_provisioning_record_conforms_while_keeping_002_to_dict_compatible(self) -> None:
        esc = EscalationPayload.create_clarification(
            run_id="run_pers_01",
            step_number=1,
            blocking_reason="Missing target interface",
            missing_evidence_items=["attendance_api"],
            questions=["Which approved read API serves attendance?"],
        )
        run = ProvisioningRun(
            run_id="run_pers_01",
            trace_id="trace_pers_01",
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            proposal_id="proposal_attend_001",
            graph_id="graph_att_1122334455",
            source_commit="def9876543210abc",
            policy=ReviewerPolicy(),
            orchestrator_agent_id="orchestrator_agent_v1",
            state="needs_clarification",
            requested_by="operator_1",
            risk_tier="standard",
            request_text="Summarize module attendance",
            clarifications=[esc],
        )
        persisted = run.to_persisted_dict()
        p_schema = json.loads((CONTRACTS_DIR / "persisted-provisioning-record.schema.json").read_text(encoding="utf-8"))
        for req in p_schema["required"]:
            self.assertIn(req, persisted)
        self.assertIn(persisted["state"], p_schema["properties"]["state"]["enum"])
        # Ensure 002 to_dict() does not leak 003-only keys
        v2_dict = run.to_dict()
        self.assertNotIn("telemetry", v2_dict)
        self.assertNotIn("version_lock", v2_dict)


if __name__ == "__main__":
    unittest.main()

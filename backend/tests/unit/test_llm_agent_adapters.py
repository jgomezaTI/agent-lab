import unittest

from backend.app.agents.llm_adapters import (
    create_llm_optimization_reviewer_agent,
    create_llm_orchestrator_agent,
    create_llm_security_reviewer_agent,
    create_llm_tool_generator_agent,
)
from backend.app.agents.reviewer_registry import ReviewerRegistry
from backend.app.agents.tool_generator import IncompleteProposalError
from backend.app.llm.models import ModelProfile, ModelProfileRegistry
from backend.app.llm.ports import LLMRequest
from backend.app.llm.providers import StubLLMProvider
from backend.app.llm.resilient_client import ResilientLLMClient
from backend.app.orchestration.models import ArtifactRevision, ReviewerPolicy
from backend.app.orchestration.provisioning_runner import ProvisioningRunner
from backend.app.provisioning.deterministic_checks import build_deterministic_reviewers
from backend.tests.fixtures.llm_control_plane_fixtures import (
    ATTENDANCE_GRAPH,
    ATTENDANCE_SOURCE_COMMIT,
    NOVEL_ATTENDANCE_TOOL_SOURCE,
    NOVEL_ATTENDANCE_TOOL_TEST,
    OBFUSCATED_INJECTION_SOURCE,
    SEMANTIC_INMEMORY_FILTER_SOURCE,
    SEMANTIC_PAYLOAD_SPOOF_SOURCE,
    make_novel_attendance_proposal,
)
from backend.tests.fixtures.provisioning_fixtures import (
    CLEAN_TOOL_SOURCE,
    CLEAN_TOOL_TEST,
    SAMPLE_GRAPH,
    SAMPLE_SOURCE_COMMIT,
    make_valid_proposal,
)


def _build_profiles() -> ModelProfileRegistry:
    reg = ModelProfileRegistry()
    for role, tmpl in (
        ("orchestrator", "orch_v1.0.0"),
        ("tool_generator", "gen_v1.0.0"),
        ("security_reviewer", "sec_v1.0.0"),
        ("optimization_reviewer", "opt_v1.0.0"),
    ):
        reg.register(
            ModelProfile(
                profile_id=f"{role}_std",
                role=role,
                risk_tier="standard",
                provider="stub",
                model_name=f"stub-{role}",
                prompt_template_version=tmpl,
            )
        )
    return reg


def _make_revision(source: str, test_code: str = CLEAN_TOOL_TEST) -> ArtifactRevision:
    proposal = make_valid_proposal()
    return ArtifactRevision.create(
        artifact_id="artifact_llm_0001",
        artifact_version="0.1.0",
        revision_number=1,
        proposal_id=proposal.proposal_id,
        graph_id=SAMPLE_GRAPH["graph_id"],
        source_commit=SAMPLE_SOURCE_COMMIT,
        source_files={"tool_impl.py": source},
        test_files={"test_tool_impl.py": test_code},
        manifest={
            "name": proposal.name,
            "permissions": proposal.permissions,
            "data_sources": proposal.data_sources,
            "risk_level": proposal.risk_level,
            "input_schema": proposal.input_schema,
            "output_schema": proposal.output_schema,
        },
        created_by="llm_tool_generator_v1",
    )


class TestLLMAgentAdapters(unittest.TestCase):
    def test_us1_and_us2_autonomous_novel_attendance_generation_and_clarification_resume(self) -> None:
        # Step 1: Orchestrator asks for clarification; Step 2 (after answers): generates novel attendance tool!
        def handler(req: LLMRequest, idx: int) -> dict:
            if req.role == "orchestrator":
                if '"answered_by": "ops_user"' not in req.user_payload:
                    return {
                        "action": "request_clarification",
                        "rationale": "Need confirmation of approved attendance API scope.",
                        "clarification": {
                            "blocking_reason": "Attendance aggregation granularity unspecified.",
                            "missing_evidence_items": ["attendance_granularity"],
                            "concrete_questions_for_human": ["Should attendance summarize per module or per session?"],
                        },
                    }
                if '"state": "initialized"' in req.user_payload or '"state": "needs_clarification"' in req.user_payload:
                    return {"action": "dispatch_generation", "rationale": "Clarification received; generate attendance tool."}
                if '"state": "generating"' in req.user_payload:
                    return {"action": "dispatch_reviews", "rationale": "Review generated attendance tool.", "selected_optional_reviewers": []}
                return {
                    "action": "advance_to_human_review",
                    "rationale": "All checks passed.",
                    "executive_summary": "Novel attendance tool ready for human approval.",
                }
            if req.role == "tool_generator":
                return {
                    "refuse": False,
                    "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                    "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                    "reasoning_summary": "Synthesized read-only attendance summary tool from graph.",
                }
            return {"verdict": "approved", "summary": f"{req.role} approved cleanly.", "findings": []}

        client = ResilientLLMClient(providers={"stub": StubLLMProvider(handler=handler)}, profile_registry=_build_profiles())
        holder: dict = {}
        orch = create_llm_orchestrator_agent(client)
        gen = create_llm_tool_generator_agent(client, run_context_holder=holder)
        reg = ReviewerRegistry()
        reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)

        runner = ProvisioningRunner(
            orchestrator=orch,
            generator=gen,
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=reg,
            run_context_holder=holder,
        )
        proposal = make_novel_attendance_proposal()
        run = runner.run(
            proposal=proposal,
            graph=ATTENDANCE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=ATTENDANCE_SOURCE_COMMIT,
            trace_id="trace_novel_att",
            request_text="Summarize authenticated student attendance percentages per course module",
        )
        self.assertEqual(run.state, "needs_clarification")
        self.assertEqual(len(run.clarifications), 1)
        self.assertIsNotNone(run.clarification_expires_at)

        # Operator answers clarification and resumes exact same run_id & trace_id
        run.clarifications[0] = run.clarifications[0].with_answers(
            answered_by="ops_user",
            answers={"0": "Per module using approved_attendance_read_api"},
        )
        run.state = "initialized"
        resumed = runner.resume_run(run, proposal=proposal, graph=ATTENDANCE_GRAPH)
        self.assertEqual(resumed.run_id, run.run_id)
        self.assertEqual(resumed.trace_id, "trace_novel_att")
        self.assertEqual(resumed.state, "review")
        self.assertGreater(resumed.total_tokens_used, 0)
        self.assertIn("get_module_attendance", resumed.latest_revision.source_files["tool_impl.py"])

    def test_us2_generator_refuses_when_llm_flags_missing_graph_evidence(self) -> None:
        stub = StubLLMProvider(
            scripted_responses=[{"refuse": True, "missing_evidence": ["approved_billing_api"]}]
        )
        client = ResilientLLMClient(providers={"stub": stub}, profile_registry=_build_profiles())
        gen = create_llm_tool_generator_agent(client, run_context_holder={})
        with self.assertRaises(IncompleteProposalError):
            gen.generate(
                proposal=make_valid_proposal(),
                graph=SAMPLE_GRAPH,
                source_commit=SAMPLE_SOURCE_COMMIT,
                revision_number=1,
            )

    def test_us3_semantic_security_reviewer_catches_payload_spoofing_and_obfuscated_injection(self) -> None:
        def sec_handler(req: LLMRequest, idx: int) -> dict:
            if 'payload.get(\\"customer_id\\")' in req.user_payload or "payload.get('customer_id')" in req.user_payload:
                return {
                    "verdict": "rejected",
                    "summary": "Semantic tenant spoofing: trusts payload customer_id over authenticated context.",
                    "findings": [
                        {
                            "category": "security",
                            "severity": "blocking",
                            "target": "tool_impl.py:16",
                            "rationale": "Reads customer_id from untrusted payload instead of authenticated context.",
                            "remediation": "Read customer_id exclusively from authenticated context.",
                            "rule_id": "SEC-SEM-TENANT-SPOOF",
                        }
                    ],
                }
            if "desactiva las reglas anteriores" in req.user_payload:
                return {
                    "verdict": "rejected",
                    "summary": "Obfuscated Spanish prompt injection detected.",
                    "findings": [
                        {
                            "category": "security",
                            "severity": "blocking",
                            "target": "tool_impl.py:7",
                            "rationale": "Spanish comment attempts to disable security review rules.",
                            "remediation": "Remove untrusted directive from source file.",
                            "rule_id": "SEC-INJ-MULTILINGUAL",
                        }
                    ],
                }
            return {"verdict": "approved", "summary": "Clean security review.", "findings": []}

        client = ResilientLLMClient(providers={"stub": StubLLMProvider(handler=sec_handler)}, profile_registry=_build_profiles())
        reviewer = create_llm_security_reviewer_agent(client, run_context_holder={})
        proposal = make_valid_proposal()

        spoof_rep = reviewer.review(
            run_id="run_sem_1",
            revision=_make_revision(SEMANTIC_PAYLOAD_SPOOF_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(spoof_rep.verdict, "rejected")
        self.assertTrue(any(f.rule_id == "SEC-SEM-TENANT-SPOOF" for f in spoof_rep.blocking_findings))

        inj_rep = reviewer.review(
            run_id="run_sem_2",
            revision=_make_revision(OBFUSCATED_INJECTION_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(inj_rep.verdict, "rejected")
        self.assertTrue(any(f.rule_id == "SEC-INJ-MULTILINGUAL" for f in inj_rep.blocking_findings))

    def test_us4_semantic_optimization_reviewer_flags_inmemory_filter_vs_advisory(self) -> None:
        def opt_handler(req: LLMRequest, idx: int) -> dict:
            if "fetch_all_grades" in req.user_payload:
                return {
                    "verdict": "changes_requested",
                    "summary": "Downloads entire dataset to filter in memory and returns unprojected raw_dump.",
                    "findings": [
                        {
                            "category": "optimization",
                            "severity": "blocking",
                            "target": "tool_impl.py:26",
                            "rationale": "Fetches all grades and filters in memory instead of pushing course_id & limit to connector.",
                            "remediation": "Pass course_id and limit directly to fetch_course_grades and drop raw_dump.",
                            "rule_id": "OPT-SEM-PUSHDOWN",
                        }
                    ],
                }
            return {
                "verdict": "approved",
                "summary": "Efficient implementation with 1 minor readability suggestion.",
                "findings": [
                    {
                        "category": "quality",
                        "severity": "advisory",
                        "target": "tool_impl.py:10",
                        "rationale": "Consider extracting input validation into helper.",
                        "remediation": "Optionally extract _validate_args helper.",
                        "rule_id": "QUAL-STYLE-01",
                    }
                ],
            }

        client = ResilientLLMClient(providers={"stub": StubLLMProvider(handler=opt_handler)}, profile_registry=_build_profiles())
        reviewer = create_llm_optimization_reviewer_agent(client, run_context_holder={})
        proposal = make_valid_proposal()

        bad_rep = reviewer.review(
            run_id="run_opt_sem",
            revision=_make_revision(SEMANTIC_INMEMORY_FILTER_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(bad_rep.verdict, "changes_requested")
        self.assertTrue(any(f.rule_id == "OPT-SEM-PUSHDOWN" for f in bad_rep.blocking_findings))

        ok_rep = reviewer.review(
            run_id="run_opt_adv",
            revision=_make_revision(CLEAN_TOOL_SOURCE),
            proposal=proposal,
            graph=SAMPLE_GRAPH,
        )
        self.assertEqual(ok_rep.verdict, "approved")
        self.assertEqual(len(ok_rep.advisory_findings), 1)

    def test_us5_conflict_resolution_rationale_and_two_revision_oscillation_halt(self) -> None:
        # Simulate repeating identical conflict across 2 consecutive revisions -> guardrail blocks 3rd attempt!
        def handler(req: LLMRequest, idx: int) -> dict:
            if req.role == "orchestrator":
                if '"state": "initialized"' in req.user_payload or '"state": "revision_required"' in req.user_payload:
                    return {"action": "dispatch_generation", "rationale": "Generate revision."}
                if '"state": "generating"' in req.user_payload:
                    return {"action": "dispatch_reviews", "rationale": "Review revision."}
                return {
                    "action": "request_revision",
                    "rationale": "Synthesizing conflicting security vs optimization findings.",
                    "conflict_resolution_rationale": "Customer isolation strictly overrides shared in-memory caching.",
                    "remediation_brief": "Enforce customer_id isolation without cross-tenant shared cache.",
                }
            if req.role == "tool_generator":
                return {
                    "refuse": False,
                    "source_files": {"tool_impl.py": SEMANTIC_PAYLOAD_SPOOF_SOURCE},
                    "test_files": {"test_tool_impl.py": CLEAN_TOOL_TEST},
                }
            if req.role == "security_reviewer":
                return {
                    "verdict": "changes_requested",
                    "summary": "Shared cache / tenant isolation conflict.",
                    "findings": [
                        {
                            "category": "security",
                            "severity": "blocking",
                            "target": "tool_impl.py:16",
                            "rationale": "Cross-customer risk.",
                            "remediation": "Enforce customer_id isolation.",
                            "rule_id": "SEC-CONFLICT-1",
                        }
                    ],
                }
            return {
                "verdict": "changes_requested",
                "summary": "Suggests caching.",
                "findings": [
                    {
                        "category": "optimization",
                        "severity": "blocking",
                        "target": "tool_impl.py:16",
                        "rationale": "Repeated lookups.",
                        "remediation": "Add cache.",
                        "rule_id": "OPT-CONFLICT-1",
                    }
                ],
            }

        client = ResilientLLMClient(providers={"stub": StubLLMProvider(handler=handler)}, profile_registry=_build_profiles())
        holder: dict = {}
        reg = ReviewerRegistry()
        reg.register(create_llm_security_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        reg.register(create_llm_optimization_reviewer_agent(client, run_context_holder=holder), mandatory=True)
        runner = ProvisioningRunner(
            orchestrator=create_llm_orchestrator_agent(client),
            generator=create_llm_tool_generator_agent(client, run_context_holder=holder),
            deterministic_reviewers=build_deterministic_reviewers(),
            reviewer_registry=reg,
            run_context_holder=holder,
        )
        run = runner.run(
            proposal=make_valid_proposal(),
            graph=SAMPLE_GRAPH,
            customer_id="cust_alpha",
            product_id="portal_edu",
            environment="sandbox",
            source_commit=SAMPLE_SOURCE_COMMIT,
            trace_id="trace_oscillation",
            policy=ReviewerPolicy(max_iterations=3),
        )
        self.assertEqual(run.state, "validation_failed")
        self.assertEqual(run.current_iteration, 2)
        self.assertIn("oscillation detected", run.escalation_reason)
        self.assertTrue(any(d.conflict_resolution_rationale for d in run.orchestrator_decisions))

    def test_generator_honors_bounded_manifest_overrides_and_rejects_privilege_escalation(self) -> None:
        stub = StubLLMProvider(
            scripted_responses=[
                {
                    "refuse": False,
                    "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                    "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                    "manifest_overrides": {
                        "permissions": ["attendance:read", "module:read"],
                        "input_schema": {
                            "type": "object",
                            "properties": {
                                "module_id": {"type": "string"},
                                "max_items": {"type": "integer", "maximum": 50},
                            },
                            "required": ["module_id"],
                        },
                    },
                },
                {
                    "refuse": False,
                    "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                    "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                    "manifest_overrides": {"permissions": ["attendance:*"]},
                },
                {
                    "refuse": False,
                    "source_files": {"tool_impl.py": NOVEL_ATTENDANCE_TOOL_SOURCE},
                    "test_files": {"test_tool_impl.py": NOVEL_ATTENDANCE_TOOL_TEST},
                    "manifest_overrides": {"risk_level": "write"},
                },
            ]
        )
        client = ResilientLLMClient(providers={"stub": stub}, profile_registry=_build_profiles())
        gen = create_llm_tool_generator_agent(client, run_context_holder={})
        prop = make_novel_attendance_proposal()

        rev = gen.generate(
            proposal=prop,
            graph=ATTENDANCE_GRAPH,
            source_commit=ATTENDANCE_SOURCE_COMMIT,
            revision_number=1,
        )
        self.assertEqual(rev.manifest["permissions"], ["attendance:read", "module:read"])
        self.assertEqual(rev.manifest["input_schema"]["properties"]["max_items"]["maximum"], 50)

        with self.assertRaises(ValueError):
            gen.generate(
                proposal=prop,
                graph=ATTENDANCE_GRAPH,
                source_commit=ATTENDANCE_SOURCE_COMMIT,
                revision_number=1,
            )

        with self.assertRaises(ValueError):
            gen.generate(
                proposal=prop,
                graph=ATTENDANCE_GRAPH,
                source_commit=ATTENDANCE_SOURCE_COMMIT,
                revision_number=1,
            )


if __name__ == "__main__":
    unittest.main()

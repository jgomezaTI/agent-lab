from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import unittest

from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.errors import RuntimeErrorException
from backend.app.support.agent import AutonomousSupportAgent
from backend.app.support.assisted_ops import AssistedOperationService, InMemoryAssistedProductAdapter
from backend.app.support.citation_verifier import CitationVerifier, TraceEvidenceLedger
from backend.app.support.config import SupportPolicyConfig
from backend.app.support.store import SqliteSupportStore


def _auth(
    *,
    actor_id: str = "admin_alice",
    roles: tuple[str, ...] = ("customer_admin",),
    customer_id: str = "cust_alpha",
    trace_id: str = "trc_sup_unit",
) -> RuntimeAuthContext:
    return RuntimeAuthContext(
        actor_id=actor_id,
        issuer="https://auth.agentlab.local",
        audience="agentlab-support-api",
        customer_id=customer_id,
        product_id="portal_edu",
        environment="local",
        permissions=frozenset({"grades:read", "courses:read"}),
        roles=frozenset(roles),
        trace_id=trace_id,
    )


class _StubKnowledgeClient:
    def __init__(self, *, results=None, raise_outage: bool = False) -> None:
        self.results = results if results is not None else []
        self.raise_outage = raise_outage
        self.calls: list[str] = []

    def search(self, **kwargs):
        self.calls.append(kwargs["query"])
        if self.raise_outage:
            raise ConnectionError("Knowledge MCP unreachable")
        return {"results": list(self.results)}


class _StubOperationalClient:
    def __init__(self, *, raise_outage: bool = False) -> None:
        self.raise_outage = raise_outage
        self.called: list[tuple[str, dict]] = []

    def list_tools(self, *, bearer_token: str, trace_id: str):
        if self.raise_outage:
            raise ConnectionError("004 runtime unreachable")
        return [
            {
                "name": "get_student_grades",
                "description": "Retrieve student grades for a course_id.",
                "inputSchema": {
                    "type": "object",
                    "required": ["course_id"],
                    "properties": {"course_id": {"type": "string"}},
                },
                "outputSchema": {"type": "object", "properties": {"grades": {"type": "array"}}},
            }
        ]

    def call_tool(self, *, tool_name: str, arguments: dict, bearer_token: str, trace_id: str):
        if self.raise_outage:
            raise ConnectionError("004 runtime unreachable")
        self.called.append((tool_name, arguments))
        return {
            "tool_name": tool_name,
            "tool_version": "0.1.0",
            "data": {"course_id": arguments["course_id"], "grades": [{"score": 65}]},
        }


class TestSupportAgentAndAssistedOps(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.store = SqliteSupportStore(Path(self._tmp.name) / "support_unit.db")

    def tearDown(self) -> None:
        self.store.close()
        self._tmp.cleanup()

    def test_citation_verifier_strips_fabricated_and_falls_back_to_abstention_sc002(self) -> None:
        verifier = CitationVerifier()
        ledger = TraceEvidenceLedger(trace_id="trc_cit")
        valid_hash = "a" * 64
        valid_cit = {
            "source_type": "document",
            "document_id": "manual_1",
            "document_version": "2.0.0",
            "section_id": "sec_01",
            "page_or_anchor": "reprobacion",
            "retrieved_chunk_hash": valid_hash,
        }
        ledger.record_document_hit({"citation": valid_cit})

        fabricated_cit = {
            "source_type": "document",
            "document_id": "manual_fake",
            "document_version": "9.9.9",
            "section_id": "sec_fake",
            "page_or_anchor": "fake",
            "retrieved_chunk_hash": "b" * 64,
        }

        # Mix of 1 valid + 1 fabricated -> keeps valid, strips fabricated
        res_mixed = verifier.verify(
            trace_id="trc_cit",
            proposed_status="grounded",
            proposed_answer="Nota minima es 70.",
            proposed_citations=[valid_cit, fabricated_cit],
            ledger=ledger,
            plan={},
        )
        self.assertEqual(res_mixed.status, "grounded")
        self.assertEqual(len(res_mixed.citations), 1)
        self.assertEqual(res_mixed.unverified_citations_stripped, 1)

        # ONLY fabricated citation -> forces insufficient_evidence abstention (0 fabricated delivered!)
        res_fake_only = verifier.verify(
            trace_id="trc_cit",
            proposed_status="grounded",
            proposed_answer="Regla inventada.",
            proposed_citations=[fabricated_cit],
            ledger=ledger,
            plan={},
        )
        self.assertEqual(res_fake_only.status, "insufficient_evidence")
        self.assertEqual(res_fake_only.citations, [])
        self.assertEqual(res_fake_only.unverified_citations_stripped, 1)

    def test_support_agent_planning_refinement_clarification_escalation_and_outage_sc012(self) -> None:
        # 1. Refinement cap (max_knowledge_refinements=2 -> 3 total queries when empty) + abstention
        empty_k = _StubKnowledgeClient(results=[])
        agent = AutonomousSupportAgent(
            store=self.store,
            knowledge_client=empty_k,
            operational_client=_StubOperationalClient(),
            config=SupportPolicyConfig(max_knowledge_refinements=2),
        )
        abstain = agent.answer_message(
            auth=_auth(roles=("end_user",), actor_id="stu_01", trace_id="trc_abstain"),
            message="Cual es la politica de estacionamiento de helicopteros?",
            product_version="2.0.0",
            locale="es",
        )
        self.assertEqual(abstain.status, "insufficient_evidence")
        self.assertEqual(len(empty_k.calls), 3)  # initial + 2 refinements
        self.assertEqual(abstain.plan["refinements_used"], 2)

        # 2. Clarification when live state requested without required course_id
        clarify = agent.answer_message(
            auth=_auth(roles=("end_user",), actor_id="stu_01", trace_id="trc_clarify"),
            message="Cuales son mis notas actuales?",
            product_version="2.0.0",
            locale="es",
        )
        self.assertEqual(clarify.status, "clarification_needed")
        self.assertIn("course_id", clarify.answer)

        # 3. Excluded MVP convalidation -> escalated with redacted handoff
        escalated = agent.answer_message(
            auth=_auth(roles=("end_user",), actor_id="stu_01", trace_id="trc_conval"),
            message="Quiero aplicar convalidacion automatica de ramos",
            product_version="2.0.0",
            locale="es",
        )
        self.assertEqual(escalated.status, "escalated")
        self.assertIsNotNone(escalated.escalation)

        # 4. Knowledge MCP outage -> degraded_source_unavailable (0 parametric policy answers, SC-012)
        outage_agent = AutonomousSupportAgent(
            store=self.store,
            knowledge_client=_StubKnowledgeClient(raise_outage=True),
            operational_client=_StubOperationalClient(raise_outage=True),
        )
        degraded = outage_agent.answer_message(
            auth=_auth(roles=("end_user",), actor_id="stu_01", trace_id="trc_outage"),
            message="Cuales son las reglas de reprobacion?",
            product_version="2.0.0",
            locale="es",
        )
        self.assertEqual(degraded.status, "degraded_source_unavailable")
        self.assertIn("knowledge_mcp", degraded.answer)
        self.assertEqual(degraded.citations, [])

    def test_assisted_ops_caps_dry_run_same_actor_expiry_cancel_stale_conflict_and_idempotency_sc005_sc010(self) -> None:
        now = [datetime(2026, 12, 8, 12, 0, 0, tzinfo=timezone.utc)]
        adapter = InMemoryAssistedProductAdapter()
        ops = AssistedOperationService(
            store=self.store,
            adapter=adapter,
            config=SupportPolicyConfig(max_batch_rows=3, max_upload_bytes=1024, preview_ttl_seconds=300),
            clock=lambda: now[0],
        )

        # end_user rejected (403)
        with self.assertRaises(RuntimeErrorException) as cm_role:
            ops.create_preview(
                _auth(actor_id="stu_01", roles=("end_user",)),
                workflow_name="batch_course_enrollment_update",
                input_format="json",
                payload=[{"student_id": "stu_01", "course_id": "MATH-101", "status": "enrolled"}],
            )
        self.assertEqual(cm_role.exception.error.category, "permission_denied")

        # Excluded convalidation workflow rejected
        with self.assertRaises(RuntimeErrorException) as cm_ex:
            ops.create_preview(
                _auth(),
                workflow_name="auto_convalidation_batch",
                input_format="json",
                payload=[{"student_id": "stu_01", "course_id": "MATH-101", "status": "enrolled"}],
            )
        self.assertEqual(cm_ex.exception.error.category, "permission_denied")

        # Row-count cap enforced upfront (> max_batch_rows=3)
        with self.assertRaises(RuntimeErrorException) as cm_rows:
            ops.create_preview(
                _auth(),
                workflow_name="batch_course_enrollment_update",
                input_format="json",
                payload=[{"student_id": f"stu_{i}", "course_id": "MATH-101", "status": "enrolled"} for i in range(4)],
            )
        self.assertEqual(cm_rows.exception.error.category, "validation_error")

        # Dry-run CSV with 1 valid + 1 invalid row -> 0 mutations applied
        csv_batch = "student_id,course_id,status,section\nstu_02,MATH-101,enrolled,B\n,MATH-101,bad_state,A\n"
        preview = ops.create_preview(
            _auth(actor_id="admin_alice"),
            workflow_name="batch_course_enrollment_update",
            input_format="csv",
            payload=csv_batch,
        )
        self.assertEqual(len(preview["valid_rows"]), 1)
        self.assertEqual(len(preview["invalid_rows"]), 1)
        self.assertEqual(adapter.apply_call_count, 0)
        self.assertEqual(adapter.enrollments[("cust_alpha", "portal_edu", "stu_02", "MATH-101")]["status"], "pending")

        # Different actor cannot confirm
        with self.assertRaises(RuntimeErrorException) as cm_actor:
            ops.confirm_preview(
                _auth(actor_id="admin_bob"),
                preview_id=preview["preview_id"],
                preview_digest=preview["preview_digest"],
            )
        self.assertEqual(cm_actor.exception.error.category, "permission_denied")
        self.assertEqual(adapter.apply_call_count, 0)

        # Valid same-actor confirm executes ONCE; duplicate confirm returns idempotent receipt (SC-010)
        rcpt1 = ops.confirm_preview(
            _auth(actor_id="admin_alice"),
            preview_id=preview["preview_id"],
            preview_digest=preview["preview_digest"],
        )
        rcpt2 = ops.confirm_preview(
            _auth(actor_id="admin_alice"),
            preview_id=preview["preview_id"],
            preview_digest=preview["preview_digest"],
        )
        self.assertEqual(adapter.apply_call_count, 1)
        self.assertEqual(rcpt1["receipt_id"], rcpt2["receipt_id"])
        self.assertEqual(len(rcpt1["succeeded"]), 1)
        self.assertEqual(adapter.enrollments[("cust_alpha", "portal_edu", "stu_02", "MATH-101")]["status"], "enrolled")

        # Stale-state conflict: underlying state changes between preview and confirm -> aborted (0 mutations, SC-010)
        p_stale = ops.create_preview(
            _auth(actor_id="admin_alice"),
            workflow_name="batch_course_enrollment_update",
            input_format="json",
            payload=[{"student_id": "stu_02", "course_id": "MATH-101", "status": "withdrawn", "section": "B"}],
        )
        adapter.enrollments[("cust_alpha", "portal_edu", "stu_02", "MATH-101")] = {"status": "enrolled", "section": "Z"}
        with self.assertRaises(RuntimeErrorException) as cm_stale:
            ops.confirm_preview(
                _auth(actor_id="admin_alice"),
                preview_id=p_stale["preview_id"],
                preview_digest=p_stale["preview_digest"],
            )
        self.assertEqual(cm_stale.exception.internal_reason, "stale_state_conflict")
        self.assertEqual(adapter.apply_call_count, 1)

        # Cancel & Expiration checks
        p_cancel = ops.create_preview(
            _auth(actor_id="admin_alice"),
            workflow_name="batch_course_enrollment_update",
            input_format="json",
            payload=[{"student_id": "stu_01", "course_id": "MATH-101", "status": "withdrawn"}],
        )
        ops.cancel_preview(_auth(actor_id="admin_alice"), preview_id=p_cancel["preview_id"])
        with self.assertRaises(RuntimeErrorException):
            ops.confirm_preview(
                _auth(actor_id="admin_alice"),
                preview_id=p_cancel["preview_id"],
                preview_digest=p_cancel["preview_digest"],
            )

        p_exp = ops.create_preview(
            _auth(actor_id="admin_alice"),
            workflow_name="batch_course_enrollment_update",
            input_format="json",
            payload=[{"student_id": "stu_01", "course_id": "MATH-101", "status": "withdrawn"}],
        )
        now[0] = now[0] + timedelta(seconds=305)
        with self.assertRaises(RuntimeErrorException) as cm_exp:
            ops.confirm_preview(
                _auth(actor_id="admin_alice"),
                preview_id=p_exp["preview_id"],
                preview_digest=p_exp["preview_digest"],
            )
        self.assertEqual(cm_exp.exception.internal_reason, "preview_expired")
        self.assertEqual(adapter.apply_call_count, 1)


if __name__ == "__main__":
    unittest.main()

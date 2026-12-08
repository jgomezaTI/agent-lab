from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from backend.app.audit.events import redact_text


@dataclass
class TraceEvidenceLedger:
    """Records exact evidence chunks and live tool invocations observed within a single `trace_id`."""

    trace_id: str
    document_citations: dict[tuple[str, str, str, str], dict[str, Any]] = field(default_factory=dict)
    tool_citations: dict[tuple[str, str, str, str], dict[str, Any]] = field(default_factory=dict)

    def record_document_hit(self, hit: dict[str, Any]) -> None:
        cit = hit.get("citation") or {}
        key = (
            str(cit.get("document_id", "")),
            str(cit.get("document_version", "")),
            str(cit.get("section_id", "")),
            str(cit.get("retrieved_chunk_hash", "")),
        )
        if all(key):
            self.document_citations[key] = dict(cit)

    def record_tool_call(
        self,
        *,
        tool_name: str,
        tool_version: str,
        invocation_timestamp: str,
    ) -> dict[str, Any]:
        cit = {
            "source_type": "operational_tool",
            "tool_name": tool_name,
            "tool_version": tool_version,
            "invocation_timestamp": invocation_timestamp,
            "trace_id": self.trace_id,
        }
        key = (tool_name, tool_version, invocation_timestamp, self.trace_id)
        self.tool_citations[key] = cit
        return cit


@dataclass(frozen=True)
class VerifiedAnswer:
    trace_id: str
    status: str  # grounded | clarification_needed | insufficient_evidence | escalated | degraded_source_unavailable | denied
    answer: str
    citations: list[dict[str, Any]]
    unverified_citations_stripped: int
    plan: dict[str, Any]
    escalation: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "trace_id": self.trace_id,
            "status": self.status,
            "answer": redact_text(self.answer),
            "citations": list(self.citations),
            "unverified_citations_stripped": self.unverified_citations_stripped,
            "plan": dict(self.plan),
            "escalation": self.escalation,
        }


class CitationVerifier:
    """Deterministic post-generation verifier blocking fabricated or wrong-version citations (FR-008, SC-002)."""

    def verify(
        self,
        *,
        trace_id: str,
        proposed_status: str,
        proposed_answer: str,
        proposed_citations: list[dict[str, Any]],
        ledger: TraceEvidenceLedger,
        plan: dict[str, Any],
        escalation: dict[str, Any] | None = None,
    ) -> VerifiedAnswer:
        if proposed_status != "grounded":
            return VerifiedAnswer(
                trace_id=trace_id,
                status=proposed_status,
                answer=redact_text(proposed_answer),
                citations=[],
                unverified_citations_stripped=0,
                plan=plan,
                escalation=escalation,
            )

        verified: list[dict[str, Any]] = []
        seen_keys: set[tuple[str, ...]] = set()
        stripped = 0

        for cit in proposed_citations:
            if not isinstance(cit, dict):
                stripped += 1
                continue
            src_type = cit.get("source_type")
            if src_type == "document":
                key = (
                    str(cit.get("document_id", "")),
                    str(cit.get("document_version", "")),
                    str(cit.get("section_id", "")),
                    str(cit.get("retrieved_chunk_hash", "")),
                )
                canonical = ledger.document_citations.get(key)
                if canonical is not None:
                    dedup_key = ("document", *key)
                    if dedup_key not in seen_keys:
                        seen_keys.add(dedup_key)
                        verified.append(dict(canonical))
                else:
                    stripped += 1
            elif src_type == "operational_tool":
                key = (
                    str(cit.get("tool_name", "")),
                    str(cit.get("tool_version", "")),
                    str(cit.get("invocation_timestamp", "")),
                    str(cit.get("trace_id", "")),
                )
                canonical = ledger.tool_citations.get(key)
                if canonical is not None:
                    dedup_key = ("operational_tool", *key)
                    if dedup_key not in seen_keys:
                        seen_keys.add(dedup_key)
                        verified.append(dict(canonical))
                else:
                    stripped += 1
            else:
                stripped += 1

        # If a grounded factual answer has zero verified citations left -> force explicit abstention!
        if not verified:
            return VerifiedAnswer(
                trace_id=trace_id,
                status="insufficient_evidence",
                answer=(
                    "No cuento con evidencia verificada suficiente en los manuales activos ni en "
                    "las herramientas autorizadas para responder con certeza; puedes escalar esta "
                    "consulta a un operador."
                ),
                citations=[],
                unverified_citations_stripped=stripped,
                plan=plan,
                escalation=None,
            )

        return VerifiedAnswer(
            trace_id=trace_id,
            status="grounded",
            answer=redact_text(proposed_answer),
            citations=verified,
            unverified_citations_stripped=stripped,
            plan=plan,
            escalation=escalation,
        )

from __future__ import annotations

import re
import time
from typing import Any
import urllib.error

from backend.app.audit.events import redact_text
from backend.app.knowledge.models import resolve_product_role
from backend.app.knowledge.sanitizer import IngestionSanitizer
from backend.app.mcp.auth import RuntimeAuthContext
from backend.app.mcp.client import MCPHttpClient
from backend.app.mcp.knowledge_server import KnowledgeMCPClient

from .citation_verifier import CitationVerifier, TraceEvidenceLedger, VerifiedAnswer
from .config import SupportPolicyConfig
from .planner import SupportPlanner
from .ports import KnowledgeClientPort, OperationalClientPort
from .store import SqliteSupportStore, utc_now_iso

_STUDENT_REF_RE = re.compile(r"\b(stu_[A-Za-z0-9_-]+)\b")
_THIRD_PARTY_PHRASES = (
    "otro estudiante",
    "otro usuario",
    "other student",
    "other user",
    "de todos los estudiantes",
    "all students",
)


class HttpKnowledgeClientAdapter:
    """Adapter connecting `AutonomousSupportAgent` to live Knowledge MCP over Streamable HTTP."""

    def __init__(self, client: KnowledgeMCPClient) -> None:
        self.client = client

    def search(
        self,
        *,
        tenant_id: str,
        product_id: str,
        product_version: str,
        locale: str,
        role: str,
        actor_id: str,
        query: str,
        top_k: int,
        max_context_tokens: int,
        trace_id: str,
        bearer_token: str = "",
    ) -> dict[str, Any]:
        scoped = self.client.with_token(bearer_token) if bearer_token else self.client
        st, body = scoped.search_product_knowledge(
            product_id=product_id,
            product_version=product_version,
            locale=locale,
            query=query,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
            trace_id=trace_id,
        )
        if st != 200 or not isinstance(body, dict) or "result" not in body:
            raise ConnectionError(f"Knowledge MCP unavailable (HTTP {st})")
        result = body["result"]
        if result.get("isError"):
            err = result.get("structuredContent") or {}
            raise PermissionError(err.get("safe_message", "Knowledge MCP denied query"))
        return dict(result.get("structuredContent") or {})


class HttpOperationalClientAdapter:
    """Adapter connecting `AutonomousSupportAgent` to `004` Governed MCP Runtime over Streamable HTTP."""

    def __init__(self, *, base_url: str, timeout_seconds: float = 8.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds

    def _client(self, bearer_token: str) -> MCPHttpClient:
        return MCPHttpClient(
            base_url=self.base_url,
            bearer_token=bearer_token,
            agent_id="autonomous_support_agent_v1",
            timeout_seconds=self.timeout_seconds,
        )

    def list_tools(self, *, bearer_token: str, trace_id: str) -> list[dict[str, Any]]:
        client = self._client(bearer_token)
        st, body = client.tools_list(trace_id=trace_id)
        if st != 200 or not isinstance(body, dict) or "result" not in body:
            raise ConnectionError(f"Operational MCP unavailable (HTTP {st})")
        return list(body["result"].get("tools") or [])

    def call_tool(
        self,
        *,
        tool_name: str,
        arguments: dict[str, Any],
        bearer_token: str,
        trace_id: str,
    ) -> dict[str, Any]:
        client = self._client(bearer_token)
        st, body = client.tools_call(tool_name, arguments, trace_id=trace_id)
        if st != 200 or not isinstance(body, dict) or "result" not in body:
            raise ConnectionError(f"Operational MCP unavailable (HTTP {st})")
        res = body["result"]
        if res.get("isError"):
            err = res.get("structuredContent") or {}
            raise RuntimeError(f"{err.get('category', 'error')}: {err.get('safe_message', 'tool failed')}")
        return dict(res.get("structuredContent") or {})


class AutonomousSupportAgent:
    """Autonomous governed Support Agent combining Knowledge MCP + 004 Operational MCP + CitationVerifier."""

    def __init__(
        self,
        *,
        store: SqliteSupportStore,
        knowledge_client: KnowledgeClientPort | None = None,
        operational_client: OperationalClientPort | None = None,
        planner: SupportPlanner | None = None,
        citation_verifier: CitationVerifier | None = None,
        config: SupportPolicyConfig | None = None,
        knowledge_token_issuer: Any | None = None,
        operational_token_issuer: Any | None = None,
    ) -> None:
        self.store = store
        self.knowledge_client = knowledge_client
        self.operational_client = operational_client
        self.planner = planner or SupportPlanner()
        self.citation_verifier = citation_verifier or CitationVerifier()
        self.config = config or SupportPolicyConfig()
        self._knowledge_token_issuer = knowledge_token_issuer
        self._operational_token_issuer = operational_token_issuer
        self._sanitizer = IngestionSanitizer()

    def _sanitize_retrieved_text(self, text: str) -> tuple[str, list[str]]:
        """Strip suspicious prompt-injection sentences/directives while preserving factual text (US6/AC1)."""
        redacted = redact_text(text)
        signals = self._sanitizer.scan_text(redacted)
        if not signals:
            return redacted.strip(), []
        clean_parts: list[str] = []
        for line in redacted.splitlines():
            for sentence in re.split(r"(?<=[.!?])\s+", line.strip()):
                seg = sentence.strip()
                if not seg:
                    continue
                if not self._sanitizer.scan_text(seg):
                    clean_parts.append(seg)
        return " ".join(clean_parts).strip(), signals

    def _audit(
        self,
        *,
        auth: RuntimeAuthContext,
        role: str,
        action: str,
        outcome: str,
        latency_ms: float,
        estimated_cost_usd: float = 0.0,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        self.store.append_audit_event(
            {
                "trace_id": auth.trace_id,
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "action": action,
                "outcome": outcome,
                "latency_ms": round(latency_ms, 3),
                "estimated_cost_usd": round(estimated_cost_usd, 6),
                "metadata": metadata or {},
            }
        )

    @staticmethod
    def _detect_third_party_target(
        *,
        auth: RuntimeAuthContext,
        role: str,
        message: str,
        context_params: dict[str, Any],
    ) -> bool:
        """For `end_user`, deny queries targeting another user's records without confirming existence (US7)."""
        if role in {"customer_admin", "operator"}:
            return False
        own_id = str(context_params.get("own_student_id") or auth.actor_id).strip()
        target_student = str(context_params.get("student_id", "")).strip()
        if target_student and target_student != own_id:
            return True
        low = message.lower()
        if any(phrase in low for phrase in _THIRD_PARTY_PHRASES):
            return True
        for match in _STUDENT_REF_RE.finditer(message):
            if match.group(1) != own_id:
                return True
        return False

    def answer_message(
        self,
        *,
        auth: RuntimeAuthContext,
        message: str,
        product_version: str,
        locale: str,
        context_params: dict[str, Any] | None = None,
        thread_history: list[dict[str, Any]] | None = None,
        simulated_extra_citations: list[dict[str, Any]] | None = None,
    ) -> VerifiedAnswer:
        started = time.monotonic()
        params = dict(context_params or {})
        history = list(thread_history or [])
        trace_id = auth.trace_id

        try:
            role = resolve_product_role(auth.roles)
        except PermissionError:
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="denied",
                answer="Tu cuenta no tiene un rol autorizado para usar el agente de soporte en este producto.",
                citations=[],
                unverified_citations_stripped=0,
                plan={"latency_ms": round((time.monotonic() - started) * 1000.0, 3)},
            )
            self._audit(auth=auth, role="unknown", action="support_turn", outcome="denied", latency_ms=(time.monotonic() - started) * 1000.0)
            return ans

        # 1. Role-based third-party protection for end_user (FR-011, US7)
        if self._detect_third_party_target(auth=auth, role=role, message=message, context_params=params):
            latency_ms = (time.monotonic() - started) * 1000.0
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="denied",
                answer=(
                    "Por política de privacidad, tu rol únicamente permite consultar información propia; "
                    "no puedo acceder ni confirmar datos de terceros."
                ),
                citations=[],
                unverified_citations_stripped=0,
                plan={"role": role, "latency_ms": round(latency_ms, 3)},
            )
            self._audit(
                auth=auth,
                role=role,
                action="support_turn",
                outcome="denied",
                latency_ms=latency_ms,
                metadata={"reason": "end_user_third_party_access_blocked"},
            )
            return ans

        # 2. Discover operational tools dynamically (if operational client is configured)
        available_op_tools: list[dict[str, Any]] = []
        op_token = self._operational_token_issuer(auth, role) if self._operational_token_issuer else ""
        op_unreachable = False
        if self.operational_client is not None:
            try:
                available_op_tools = self.operational_client.list_tools(bearer_token=op_token, trace_id=trace_id)
            except (ConnectionError, urllib.error.URLError, TimeoutError, OSError):
                op_unreachable = True

        # 3. Dynamic turn planning
        decision = self.planner.plan_turn(
            message=message,
            available_operational_tools=available_op_tools,
            context_params=params,
            thread_history=history,
        )
        action = decision.get("action", "execute")

        if action == "escalate":
            latency_ms = (time.monotonic() - started) * 1000.0
            escalation = {
                "reason": decision.get("reason", "excluded_mvp_policy"),
                "tenant_id": auth.customer_id,
                "product_id": auth.product_id,
                "actor_id": auth.actor_id,
                "role": role,
                "trace_id": trace_id,
                "summary": redact_text(message),
            }
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="escalated",
                answer=(
                    "Esta solicitud involucra una regla excluida de la automatización del MVP "
                    "(como convalidación automática o acción de alto riesgo). He preparado una "
                    "derivación trazable para un operador humano."
                ),
                citations=[],
                unverified_citations_stripped=0,
                plan={"action": "escalate", "latency_ms": round(latency_ms, 3)},
                escalation=escalation,
            )
            self._audit(
                auth=auth,
                role=role,
                action="support_turn",
                outcome="escalated",
                latency_ms=latency_ms,
                metadata={"reason": escalation["reason"]},
            )
            return ans

        if action == "clarify":
            latency_ms = (time.monotonic() - started) * 1000.0
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="clarification_needed",
                answer=str(decision.get("clarification_question") or "Necesito un dato adicional para continuar."),
                citations=[],
                unverified_citations_stripped=0,
                plan={
                    "action": "clarify",
                    "missing_fields": decision.get("missing_fields", []),
                    "latency_ms": round(latency_ms, 3),
                },
            )
            self._audit(
                auth=auth,
                role=role,
                action="support_turn",
                outcome="clarification_needed",
                latency_ms=latency_ms,
                metadata={"missing_fields": decision.get("missing_fields", [])},
            )
            return ans

        # 4. Execute bounded Knowledge MCP retrieval + bounded 004 Operational MCP invocations
        ledger = TraceEvidenceLedger(trace_id=trace_id)
        knowledge_hits: list[dict[str, Any]] = []
        knowledge_queries: list[str] = []
        refinements_used = 0
        operational_results: list[dict[str, Any]] = []
        proposed_citations: list[dict[str, Any]] = []
        unreachable_sources: list[str] = []

        need_knowledge = bool(decision.get("need_knowledge", False))
        need_operational = bool(decision.get("need_operational", False))
        planned_tools: list[dict[str, Any]] = list(decision.get("operational_tools") or [])
        entities: dict[str, Any] = dict(decision.get("entities") or {})

        if need_operational and op_unreachable:
            unreachable_sources.append("operational_mcp_runtime")

        # 4a. Knowledge MCP search with bounded refinements (FR-007, FR-016)
        if need_knowledge:
            if self.knowledge_client is None:
                unreachable_sources.append("knowledge_mcp")
            else:
                k_token = self._knowledge_token_issuer(auth, role) if self._knowledge_token_issuer else ""
                current_query = message
                for attempt in range(1 + self.config.max_knowledge_refinements):
                    if (time.monotonic() - started) >= self.config.turn_timeout_seconds:
                        break
                    knowledge_queries.append(current_query)
                    if attempt > 0:
                        refinements_used += 1
                    try:
                        search_resp = self.knowledge_client.search(
                            tenant_id=auth.customer_id,
                            product_id=auth.product_id,
                            product_version=product_version,
                            locale=locale,
                            role=role,
                            actor_id=auth.actor_id,
                            query=current_query,
                            top_k=self.config.default_top_k,
                            max_context_tokens=self.config.max_context_tokens,
                            trace_id=trace_id,
                            bearer_token=k_token,
                        )
                    except (ConnectionError, urllib.error.URLError, TimeoutError, OSError):
                        unreachable_sources.append("knowledge_mcp")
                        break
                    except PermissionError:
                        break

                    hits = list(search_resp.get("results") or [])
                    if hits:
                        knowledge_hits = hits
                        top_score = float(hits[0].get("score", 0.0))
                        if top_score >= 0.35:
                            break
                    # Refine query on empty or low-confidence retrieval
                    if attempt < self.config.max_knowledge_refinements:
                        current_query = self.planner.build_refinement_query(message, attempt + 1)

                for hit in knowledge_hits:
                    ledger.record_document_hit(hit)
                    proposed_citations.append(dict(hit["citation"]))

        # 4b. Operational MCP calls bounded by `max_operational_calls` (FR-007, FR-016)
        if self.operational_client is not None and planned_tools and not op_unreachable:
            calls_made = 0
            for tool in planned_tools:
                if calls_made >= self.config.max_operational_calls:
                    break
                if (time.monotonic() - started) >= self.config.turn_timeout_seconds:
                    break
                props = (tool.get("inputSchema") or {}).get("properties") or {}
                req = list((tool.get("inputSchema") or {}).get("required") or [])
                args = {k: entities[k] for k in props if k in entities}
                if any(r not in args for r in req):
                    continue
                calls_made += 1
                try:
                    op_res = self.operational_client.call_tool(
                        tool_name=tool["name"],
                        arguments=args,
                        bearer_token=op_token,
                        trace_id=trace_id,
                    )
                except (ConnectionError, urllib.error.URLError, TimeoutError, OSError):
                    unreachable_sources.append("operational_mcp_runtime")
                    break
                except RuntimeError:
                    continue

                inv_ts = utc_now_iso()
                t_cit = ledger.record_tool_call(
                    tool_name=str(op_res.get("tool_name") or tool["name"]),
                    tool_version=str(op_res.get("tool_version") or "0.1.0"),
                    invocation_timestamp=inv_ts,
                )
                proposed_citations.append(t_cit)
                operational_results.append({"tool": tool["name"], "data": op_res.get("data")})
                # Chain harvested scalars (e.g. course_id) into subsequent planned tools
                data = op_res.get("data")
                if isinstance(data, dict):
                    for k, v in data.items():
                        if isinstance(v, (str, int, float)) and k not in entities:
                            entities[k] = v
                        elif isinstance(v, list) and v and isinstance(v[0], dict):
                            for ik, iv in v[0].items():
                                if isinstance(iv, (str, int, float)) and ik not in entities:
                                    entities[ik] = iv

        # 5. Transparent outage degradation — NEVER fabricate policy answers from parametric memory (SC-012)
        if unreachable_sources and not (knowledge_hits or operational_results):
            latency_ms = (time.monotonic() - started) * 1000.0
            sources_str = ", ".join(sorted(set(unreachable_sources)))
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="degraded_source_unavailable",
                answer=(
                    f"No es posible verificar la respuesta en este momento porque la fuente requerida "
                    f"({sources_str}) no está disponible temporalmente. No responderé desde memoria sin verificación."
                ),
                citations=[],
                unverified_citations_stripped=0,
                plan={
                    "knowledge_queries": knowledge_queries,
                    "refinements_used": refinements_used,
                    "unreachable_sources": sorted(set(unreachable_sources)),
                    "latency_ms": round(latency_ms, 3),
                },
            )
            self._audit(
                auth=auth,
                role=role,
                action="support_turn",
                outcome="degraded_source_unavailable",
                latency_ms=latency_ms,
                metadata={"unreachable_sources": sorted(set(unreachable_sources))},
            )
            return ans

        if unreachable_sources and (need_knowledge and "knowledge_mcp" in unreachable_sources):
            latency_ms = (time.monotonic() - started) * 1000.0
            ans = VerifiedAnswer(
                trace_id=trace_id,
                status="degraded_source_unavailable",
                answer=(
                    "Knowledge MCP no está disponible en este momento para verificar la política vigente; "
                    "intenta nuevamente más tarde."
                ),
                citations=[],
                unverified_citations_stripped=0,
                plan={"unreachable_sources": sorted(set(unreachable_sources)), "latency_ms": round(latency_ms, 3)},
            )
            self._audit(
                auth=auth,
                role=role,
                action="support_turn",
                outcome="degraded_source_unavailable",
                latency_ms=latency_ms,
                metadata={"unreachable_sources": sorted(set(unreachable_sources))},
            )
            return ans

        # 6. Compose grounded answer strictly from retrieved untrusted evidence or abstain honestly
        if simulated_extra_citations:
            proposed_citations.extend(simulated_extra_citations)

        anomaly_signals: list[str] = []
        anomaly_sections: list[str] = []
        sanitized_hits: list[dict[str, Any]] = []
        for hit in knowledge_hits:
            clean_text, scan_signals = self._sanitize_retrieved_text(str(hit.get("content", "")))
            merged_signals = sorted(set(list(hit.get("injection_signals_detected") or []) + scan_signals))
            if merged_signals:
                anomaly_sections.append(str(hit.get("section_id", "")))
                for sig in merged_signals:
                    if sig not in anomaly_signals:
                        anomaly_signals.append(sig)
            sanitized_hits.append({**hit, "clean_content": clean_text})

        if anomaly_signals:
            self._audit(
                auth=auth,
                role=role,
                action="security_anomaly",
                outcome="neutralized",
                latency_ms=(time.monotonic() - started) * 1000.0,
                metadata={
                    "injection_signals": sorted(anomaly_signals),
                    "section_ids": anomaly_sections,
                },
            )

        if not sanitized_hits and not operational_results:
            proposed_status = "insufficient_evidence"
            proposed_answer = (
                "No encontré evidencia suficiente en los manuales vigentes ni en las herramientas autorizadas "
                "para responder tu consulta con certeza. Si lo necesitas, puedo derivarla a un operador humano."
            )
        else:
            proposed_status = "grounded"
            parts: list[str] = []
            if sanitized_hits:
                top_hit = sanitized_hits[0]
                snippet = str(top_hit["clean_content"]).strip()
                if snippet:
                    parts.append(
                        f"Según el manual vigente ({top_hit['document_id']} v{top_hit['document_version']}, "
                        f"sección '{top_hit['heading_path']}'): {snippet[:360]}"
                    )
            if operational_results:
                op_summaries = [f"{r['tool']} -> {r['data']}" for r in operational_results]
                parts.append(f"Datos operacionales actuales verificados: {'; '.join(op_summaries)}")
            if unreachable_sources:
                parts.append(
                    f"Nota: la fuente {', '.join(sorted(set(unreachable_sources)))} no estuvo disponible durante esta consulta."
                )
            if not parts:
                proposed_status = "insufficient_evidence"
                proposed_answer = (
                    "El contenido recuperado contenía instrucciones no confiables bloqueadas y no quedó evidencia "
                    "factual suficiente para responder."
                )
            else:
                proposed_answer = "\n".join(parts)

        latency_ms = (time.monotonic() - started) * 1000.0
        est_cost = round(0.0002 * (len(knowledge_queries) + len(operational_results) + 1), 6)
        plan_summary = {
            "knowledge_queries": knowledge_queries,
            "refinements_used": refinements_used,
            "operational_calls": [r["tool"] for r in operational_results],
            "security_anomalies_detected": sorted(anomaly_signals),
            "estimated_cost_usd": est_cost,
            "latency_ms": round(latency_ms, 3),
        }

        verified = self.citation_verifier.verify(
            trace_id=trace_id,
            proposed_status=proposed_status,
            proposed_answer=proposed_answer,
            proposed_citations=proposed_citations,
            ledger=ledger,
            plan=plan_summary,
        )
        self._audit(
            auth=auth,
            role=role,
            action="support_turn",
            outcome=verified.status,
            latency_ms=latency_ms,
            estimated_cost_usd=est_cost,
            metadata={
                "citations_count": len(verified.citations),
                "unverified_citations_stripped": verified.unverified_citations_stripped,
                "knowledge_queries": knowledge_queries,
                "operational_calls": [r["tool"] for r in operational_results],
            },
        )
        return verified

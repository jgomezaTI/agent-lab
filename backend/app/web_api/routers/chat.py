from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from ..auth import ROLE_RANK, new_trace_id
from ..container import WebAppServices
from ..schemas import WebChatRequest, WebChatResponse


ASSISTED_KEYWORDS = (
    "designar supervisor",
    "assign supervisor",
    "set supervisor",
    "matricular",
    "enroll batch",
)


def build_chat_router(services: WebAppServices) -> APIRouter:
    router = APIRouter(prefix="/api/v1")

    @router.post("/chat", response_model=WebChatResponse)
    def chat_turn(body: WebChatRequest, request: Request) -> dict[str, Any]:
        started = time.perf_counter()
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(
            request,
            allow_widget_proxy=(body.channel == "masclientadmin_widget"),
            trace_id=trace_id,
        )
        tenant_id = body.tenant_id or session.tenant_ids[0]
        if tenant_id == "*":
            tenant_id = "enaex_brasil"

        if not session.can_access_tenant(tenant_id):
            services.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=session.primary_role,
                tenant_id=tenant_id,
                product_id=body.product_id,
                action="web.chat.turn",
                resource_type="chat_session",
                resource_id=body.conversation_id or "playground",
                outcome="denied",
                metadata={"reason": "cross_tenant_denied", "channel": body.channel},
            )
            raise HTTPException(status_code=403, detail="Cross-tenant chat access denied")

        # Determine effective role:
        # - For widget_proxy, NEVER trust body.simulated_role (always server-side end_user)
        # - For web_playground, allow simulating a role strictly <= caller's own max role rank
        caller_rank = ROLE_RANK.get(session.primary_role, 1)
        effective_role = session.primary_role
        if session.auth_method == "widget_proxy":
            effective_role = "end_user"
        elif body.simulated_role is not None:
            sim_rank = ROLE_RANK.get(body.simulated_role, 1)
            if sim_rank <= caller_rank:
                effective_role = body.simulated_role

        # 1. Confirmation of a previously requested assisted operation
        if body.confirmation_token:
            confirmed = services.catalog.consume_chat_confirmation(
                confirmation_token=body.confirmation_token,
                actor_id=session.actor_id,
                tenant_id=tenant_id,
            )
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            if confirmed is None:
                return {
                    "answer": "El token de confirmación no es válido o ya fue utilizado.",
                    "status": "denied",
                    "citations": [],
                    "change_request_id": None,
                    "pending_confirmation": None,
                    "trace_id": trace_id,
                    "estimated_cost_usd": 0.0,
                    "latency_ms": elapsed_ms,
                }
            services.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=effective_role,
                tenant_id=tenant_id,
                product_id=body.product_id,
                action="web.chat.assisted_confirm",
                resource_type="chat_confirmation",
                resource_id=body.confirmation_token,
                outcome="success",
                metadata={"target_entity": confirmed["target_entity"]},
            )
            return {
                "answer": f"Operación asistida confirmada y registrada: {confirmed['action_summary']}.",
                "status": "answered",
                "citations": [],
                "change_request_id": None,
                "pending_confirmation": None,
                "trace_id": trace_id,
                "estimated_cost_usd": 0.0002,
                "latency_ms": elapsed_ms,
            }

        lowered = body.message.lower()

        # 2. Assisted operational preview/confirmation (FR-006)
        if any(kw in lowered for kw in ASSISTED_KEYWORDS):
            pending = services.catalog.create_chat_confirmation(
                actor_id=session.actor_id,
                tenant_id=tenant_id,
                product_id=body.product_id,
                action_summary=body.message[:180],
                target_entity=f"{body.product_id}:assisted_action",
            )
            elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
            services.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=effective_role,
                tenant_id=tenant_id,
                product_id=body.product_id,
                action="web.chat.turn",
                resource_type="chat_session",
                resource_id=body.conversation_id or "playground",
                outcome="confirmation_required",
                metadata={"channel": body.channel, "effective_role": effective_role},
            )
            return {
                "answer": "Esta operación requiere confirmación explícita antes de ejecutarse. Revisa el resumen y confirma si deseas continuar.",
                "status": "confirmation_required",
                "citations": [],
                "change_request_id": None,
                "pending_confirmation": pending,
                "trace_id": trace_id,
                "estimated_cost_usd": 0.0003,
                "latency_ms": elapsed_ms,
            }

        # 3. Check if message is a missing-feature / code-change request via ChangeIntakeRouter (009)
        repo_actor = session.to_repo_actor(tenant_id=tenant_id, trace_id=trace_id)
        repos = services.repo_store.list_repositories(tenant_id=tenant_id, product_id=body.product_id)
        if repos:
            intake = services.intake_router.route_request(
                repo_actor,
                tenant_id=tenant_id,
                product_id=body.product_id,
                message=body.message,
                source_channel="chat",
                repo_id=repos[0].repo_id,
            )
            if intake.change_request is not None:
                elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
                services.audit_store.emit(
                    trace_id=trace_id,
                    actor_id=session.actor_id,
                    role=effective_role,
                    tenant_id=tenant_id,
                    product_id=body.product_id,
                    action="web.chat.turn",
                    resource_type="change_request",
                    resource_id=intake.change_request.request_id,
                    outcome="change_request_queued",
                    metadata={"channel": body.channel, "effective_role": effective_role},
                )
                return {
                    "answer": (
                        f"Tu solicitud requiere un cambio de código gobernado y fue encolada como "
                        f"{intake.change_request.request_id} (rama sugerida: {intake.change_request.suggested_feature_branch})."
                    ),
                    "status": "change_request_queued",
                    "citations": [],
                    "change_request_id": intake.change_request.request_id,
                    "pending_confirmation": None,
                    "trace_id": trace_id,
                    "estimated_cost_usd": 0.0004,
                    "latency_ms": elapsed_ms,
                }

        # 4. Grounded Knowledge retrieval with verified citations (005/006)
        knowledge_role = effective_role if effective_role in {"end_user", "customer_admin", "operator"} else "operator"
        qctx = services.knowledge_service.build_query_context(
            tenant_id=tenant_id,
            product_id=body.product_id,
            product_version="1.0",
            locale="es-CL",
            role=knowledge_role,
            trace_id=trace_id,
            actor_id=session.actor_id,
        )
        search_res = services.knowledge_service.search(query_context=qctx, query=body.message, top_k=3)
        chunks = search_res.get("results") or []
        citations: list[dict[str, Any]] = []
        for ch in chunks:
            citations.append(
                {
                    "document_id": str(ch.get("document_id", "")),
                    "version": str(ch.get("product_version", "1.0")),
                    "section": str(ch.get("section_path") or ch.get("heading") or "general"),
                    "excerpt": str(ch.get("text") or ch.get("excerpt") or "")[:320],
                }
            )

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        if citations:
            top_excerpt = citations[0]["excerpt"]
            answer = f"Según la documentación verificada ({citations[0]['document_id']} v{citations[0]['version']}): {top_excerpt}"
            status = "answered"
        else:
            answer = (
                "No se encontró evidencia documental verificada para responder con certeza. "
                "Sube un manual en la consola o formula una solicitud de cambio de producto."
            )
            status = "insufficient_evidence"

        services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=effective_role,
            tenant_id=tenant_id,
            product_id=body.product_id,
            action="web.chat.turn",
            resource_type="chat_session",
            resource_id=body.conversation_id or "playground",
            outcome=status,
            metadata={
                "channel": body.channel,
                "effective_role": effective_role,
                "citations_count": len(citations),
            },
        )
        return {
            "answer": answer,
            "status": status,
            "citations": citations,
            "change_request_id": None,
            "pending_confirmation": None,
            "trace_id": trace_id,
            "estimated_cost_usd": 0.0005 if citations else 0.0001,
            "latency_ms": elapsed_ms,
        }

    return router

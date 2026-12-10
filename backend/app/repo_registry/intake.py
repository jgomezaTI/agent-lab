from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import hashlib
import json
import re
import secrets
from typing import Iterable, Protocol

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore

from .models import (
    ALLOWED_CHANGE_REQUEST_STATUSES,
    ALLOWED_CLASSIFICATIONS,
    ALLOWED_SOURCE_CHANNELS,
    ChangeRequestTransitionError,
    IntakeDecision,
    ProductChangeRequest,
    RepoActorContext,
    RepoConflictError,
    RepoPermissionError,
    RepoValidationError,
    VALID_CHANGE_REQUEST_TRANSITIONS,
)
from .path_policy import validate_feature_branch_name
from .store import SqliteRepoRegistryStore

TRANSITION_ROLES = frozenset({"operator", "customer_admin", "platform_admin", "approver"})
READ_CHANGE_ROLES = frozenset({"operator", "customer_admin", "platform_admin", "approver", "auditor", "end_user"})


class IntakeClassifierPort(Protocol):
    """Pluggable classifier distinguishing knowledge_query, mcp_operation, and product_code_change."""

    def classify(
        self,
        *,
        message: str,
        available_capabilities: Iterable[str],
        external_ticket_ref: str | None = None,
    ) -> tuple[str, float, str, str | None, str]:
        """Return `(classification, confidence, rationale, matched_capability, affected_area_hint)`."""
        ...


_CODE_CHANGE_PATTERNS: tuple[tuple[re.Pattern[str], float, str], ...] = (
    (re.compile(r"\b(agregar|añadir|incluir|incorporar|crear)\s+(una?\s+)?(nueva?\s+)?(columna|campo|filtro|bot[oó]n|vista|pantalla|endpoint|m[oó]dulo|badge|etiqueta|pesta[ñn]a)\b", re.I), 0.92, "new_feature_or_column"),
    (re.compile(r"\b(add|implement|create|build)\s+(a\s+)?(new\s+)?(column|field|filter|button|view|screen|endpoint|module|badge|tab)\b", re.I), 0.92, "new_feature_or_column_en"),
    (re.compile(r"\b(modificar|cambiar|editar|actualizar|corregir|arreglar|fix)\s+(el\s+|la\s+)?(c[oó]digo|reporte\s+en\s+php|consulta\s+sql|controlador|vista|componente|tabla|plantilla|css|estilos|bug|error\s+500|excepci[oó]n)\b", re.I), 0.90, "source_code_modification"),
    (re.compile(r"\b(no\s+existe\s+(en|la)\s+(api|funci[oó]n|herramienta|reporte)|falta\s+implementar|requiere\s+desarrollo|cambio\s+de\s+c[oó]digo|pull\s+request|rama\s+de\s+feature)\b", re.I), 0.93, "explicit_missing_capability"),
    (re.compile(r"\b(exportar\s+a\s+(pdf|excel|xlsx)|nueva?\s+regla\s+de\s+negocio|integrar\s+con\s+(webhook|jira|api\s+externa))\b", re.I), 0.85, "product_enhancement"),
    (re.compile(r"\b(error\s+de\s+dise[ñn]o|se\s+descuadra|se\s+solapa|responsive|layout\s+roto|arreglar\s+el\s+front)\b", re.I), 0.91, "frontend_ui_fix"),
)

_MCP_OPERATION_PATTERNS: tuple[tuple[re.Pattern[str], str, float], ...] = (
    (re.compile(r"\b(fechas?\s+(l[ií]mite|hito|cierre|vencimiento)|calendario\s+del\s+curso|get_milestone_dates)\b", re.I), "get_milestone_dates", 0.91),
    (re.compile(r"\b(elementos?\s+pendientes|tareas?\s+pendientes|inscripciones?\s+pendientes|lotes?\s+de\s+matr[ií]cula|list_pending_items)\b", re.I), "list_pending_items", 0.90),
    (re.compile(r"\b(guardar|crear|configurar)\s+(un\s+)?reporte\s+personalizado\s+con\s+(las\s+)?columnas?\s+(existentes?|disponibles?|est[aá]ndar)|save_custom_report\b", re.I), "save_custom_report", 0.90),
    (re.compile(r"\b(designar|asignar|quitar)\s+supervisor|set_supervisor_designation\b", re.I), "set_supervisor_designation", 0.91),
    (re.compile(r"\b(reversar|anular)\s+(el\s+)?registro\s+de\s+horas|reverse_hour_work_record\b", re.I), "reverse_hour_work_record", 0.91),
    (re.compile(r"\b(actualizar|procesar)\s+(el\s+)?lote\s+(de\s+matr[ií]culas?|masivo)|apply_confirmed_batch_update\b", re.I), "apply_confirmed_batch_update", 0.89),
    (re.compile(r"\b(estado\s+de\s+(avance|progreso)|progreso\s+del\s+curso|cu[aá]ntos\s+participantes|course:\d+|get_progress_state|get_entity_state)\b", re.I), "get_entity_state", 0.91),
)

_KNOWLEDGE_QUERY_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b(c[oó]mo\s+(funciona|se\s+configura|puedo|hago|usar)|qu[eé]\s+(es|significa|dice\s+el\s+manual)|seg[uú]n\s+el\s+manual|pol[ií]tica\s+de|reglamento|requisitos?\s+para|procedimiento\s+de|documentaci[oó]n\s+de|explica|manual\s+de)\b", re.I),
    re.compile(r"\b(how\s+(do\s+i|does|to)|what\s+is\s+the\s+policy|according\s+to\s+the\s+manual|documentation\s+for)\b", re.I),
)

_FRONTEND_CUE_RE = re.compile(
    r"\b(front|frontend|ui|interfaz|bot[oó]n|vista|pantalla|tabla|columna|css|estilo|dise[ñn]o|responsive|layout|pesta[ñn]a|badge|etiqueta|react|tsx|mustache|modal|formulario|filtro\s+visual)\b",
    re.I,
)
_BACKEND_CUE_RE = re.compile(
    r"\b(backend|api|endpoint|wsfunction|php|sql|consulta|servicio|controlador|modelo|cron|job|webhook|base\s+de\s+datos|migraci[oó]n|excel|pdf|reporte|l[oó]gica|clases?)\b",
    re.I,
)


def _detect_affected_area(message: str) -> str:
    has_front = _FRONTEND_CUE_RE.search(message) is not None
    has_back = _BACKEND_CUE_RE.search(message) is not None
    if has_front and has_back:
        return "fullstack"
    if has_front:
        return "frontend"
    if has_back:
        return "backend"
    return "unknown"


def _suggest_feature_branch(summary: str, *, protected_branches: Iterable[str]) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", summary.lower()).strip("-")
    slug = slug[:42].strip("-") or "change"
    candidate = f"feat/{slug}-{secrets.token_hex(2)}"
    return validate_feature_branch_name(candidate, protected_branches=protected_branches)


class DeterministicIntakeClassifier:
    """Capability-aware deterministic classifier (offline CI reproducible, >= 95% accuracy on SC-004)."""

    def classify(
        self,
        *,
        message: str,
        available_capabilities: Iterable[str],
        external_ticket_ref: str | None = None,
    ) -> tuple[str, float, str, str | None, str]:
        text = str(message).strip()
        caps = {str(c).strip().lower() for c in available_capabilities if str(c).strip()}
        area = _detect_affected_area(text)

        # 1. Explicit code-change cues take priority when requesting missing columns/features/code edits
        for pattern, conf, cue_name in _CODE_CHANGE_PATTERNS:
            if pattern.search(text):
                # Exception: if explicitly asking to use save_custom_report with ALREADY existing columns
                if re.search(r"\bcolumnas?\s+(existentes?|disponibles?|est[aá]ndar)\b", text, re.I) and "save_custom_report" in caps:
                    return (
                        "mcp_operation",
                        0.91,
                        "Requested report uses existing columns supported by registered MCP tool 'save_custom_report'",
                        "save_custom_report",
                        "unknown",
                    )
                return (
                    "product_code_change",
                    conf,
                    f"Detected product code-change intent ({cue_name}); no existing MCP tool implements this change",
                    None,
                    area,
                )

        # 2. Direct mention of any registered capability name takes precedence over generic capability regexes
        lowered = text.lower()
        for cap in sorted(caps):
            if len(cap) >= 5 and cap in lowered:
                return (
                    "mcp_operation",
                    0.92,
                    f"Direct reference to registered MCP capability '{cap}'",
                    cap,
                    "unknown",
                )

        # 3. Match existing registered MCP operational capabilities by intent patterns
        for pattern, cap_name, conf in _MCP_OPERATION_PATTERNS:
            if pattern.search(text):
                if not caps or cap_name in caps:
                    return (
                        "mcp_operation",
                        conf,
                        f"Matched existing registered MCP capability '{cap_name}'",
                        cap_name,
                        "unknown",
                    )
                # Capability pattern matched, but this product doesn't have that tool yet
                return (
                    "product_code_change",
                    0.82,
                    f"Capability '{cap_name}' is not registered for this product; queuing code change",
                    None,
                    area,
                )

        # 3. Knowledge / documentation queries
        for pattern in _KNOWLEDGE_QUERY_PATTERNS:
            if pattern.search(text):
                return (
                    "knowledge_query",
                    0.91,
                    "Matched product documentation/how-to inquiry; routing to Knowledge MCP",
                    None,
                    "unknown",
                )

        # 4. External ticket intake defaults to product_code_change when ambiguous
        if external_ticket_ref:
            return (
                "product_code_change",
                0.80,
                f"External ticket '{external_ticket_ref}' without matching MCP tool queued as product_code_change",
                None,
                area,
            )

        # Default safe fallback: documentation query (never queue spurious code changes on ordinary questions)
        return (
            "knowledge_query",
            0.70,
            "No code-change or operational MCP cues detected; defaulting to Knowledge MCP documentation query",
            None,
            "unknown",
        )


def _pcr_version_token(payload: dict) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()[:24]


class ProductChangeRequestService:
    """Governed lifecycle management for ProductChangeRequest queues (FR-005, FR-006, FR-007)."""

    def __init__(
        self,
        *,
        store: SqliteRepoRegistryStore,
        audit_store: SqliteStructuredAuditStore,
    ) -> None:
        self.store = store
        self.audit_store = audit_store

    def create_change_request(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
        source_channel: str,
        summary: str,
        description: str,
        routing_rationale: str,
        affected_area_hint: str = "unknown",
        external_ticket_ref: str | None = None,
        suggested_feature_branch: str | None = None,
    ) -> ProductChangeRequest:
        if actor.tenant_id != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action="change_request.create",
                resource_type="change_request",
                resource_id=repo_id,
                outcome="denied",
                metadata={"reason": "cross_tenant_denied"},
            )
            raise RepoPermissionError("cross-tenant change request creation denied")

        if source_channel not in ALLOWED_SOURCE_CHANNELS:
            raise RepoValidationError(f"invalid source_channel: {source_channel!r}")

        reg = self.store.get_repository(tenant_id=tenant_id, product_id=product_id, repo_id=repo_id)
        if reg is None or reg.status != "active":
            raise RepoValidationError(f"active repository '{repo_id}' not found for ({tenant_id}, {product_id})")

        clean_summary = redact_text(str(summary).strip())[:300]
        clean_desc = redact_text(str(description).strip())[:8000]
        if len(clean_summary) < 5 or len(clean_desc) < 5:
            raise RepoValidationError("summary and description must be at least 5 characters")

        branch = (
            validate_feature_branch_name(suggested_feature_branch, protected_branches=reg.protected_branches)
            if suggested_feature_branch
            else _suggest_feature_branch(clean_summary, protected_branches=reg.protected_branches)
        )
        now = datetime.now(timezone.utc).isoformat()
        request_id = f"pcr_{secrets.token_hex(8)}"
        draft = ProductChangeRequest(
            request_id=request_id,
            trace_id=actor.trace_id,
            tenant_id=tenant_id,
            product_id=product_id,
            repo_id=repo_id,
            requested_by=actor.actor_id,
            source_channel=source_channel,
            external_ticket_ref=external_ticket_ref.strip() if external_ticket_ref else None,
            summary=clean_summary,
            description=clean_desc,
            target_branch_base=reg.testing_branch,
            suggested_feature_branch=branch,
            affected_area_hint=affected_area_hint,
            routing_rationale=redact_text(routing_rationale.strip())[:1000],
            status="intake_queued",
            version_token="pending",
            created_at=now,
            updated_at=now,
        )
        req = replace(draft, version_token=_pcr_version_token(draft.to_dict()))
        self.store.insert_change_request(req)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=product_id,
            action="change_request.create",
            resource_type="change_request",
            resource_id=request_id,
            outcome="allowed",
            before_state=None,
            after_state=req.to_dict(),
            metadata={
                "repo_id": repo_id,
                "source_channel": source_channel,
                "external_ticket_ref": req.external_ticket_ref,
                "affected_area_hint": req.affected_area_hint,
            },
        )
        return req

    def transition_status(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        request_id: str,
        new_status: str,
        expected_version_token: str,
        reason: str = "",
    ) -> ProductChangeRequest:
        if actor.role not in TRANSITION_ROLES or actor.tenant_id != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=actor.product_id,
                action="change_request.transition",
                resource_type="change_request",
                resource_id=request_id,
                outcome="denied",
                metadata={"target_status": new_status},
            )
            raise RepoPermissionError("change request transition denied by RBAC or tenant isolation")

        if new_status not in ALLOWED_CHANGE_REQUEST_STATUSES:
            raise RepoValidationError(f"unknown status: {new_status!r}")

        existing = self.store.get_change_request(request_id=request_id, tenant_id=tenant_id)
        if existing is None:
            raise RepoValidationError(f"change request '{request_id}' not found")
        if existing.version_token != expected_version_token:
            raise RepoConflictError(f"stale version_token for change request '{request_id}'")

        allowed_next = VALID_CHANGE_REQUEST_TRANSITIONS.get(existing.status, frozenset())
        if new_status not in allowed_next:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=tenant_id,
                product_id=existing.product_id,
                action="change_request.transition",
                resource_type="change_request",
                resource_id=request_id,
                outcome="denied",
                metadata={"from_status": existing.status, "to_status": new_status, "reason": "invalid_transition"},
            )
            raise ChangeRequestTransitionError(
                f"invalid state transition from '{existing.status}' to '{new_status}'"
            )

        now = datetime.now(timezone.utc).isoformat()
        draft = replace(existing, status=new_status, updated_at=now)
        updated = replace(draft, version_token=_pcr_version_token(draft.to_dict()))
        self.store.update_change_request(updated, expected_version_token=expected_version_token)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=existing.product_id,
            action="change_request.transition",
            resource_type="change_request",
            resource_id=request_id,
            outcome="allowed",
            before_state=existing.to_dict(),
            after_state=updated.to_dict(),
            metadata={"from_status": existing.status, "to_status": new_status, "reason": redact_text(reason)},
        )
        return updated

    def get_change_request(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        request_id: str,
    ) -> ProductChangeRequest | None:
        if actor.role not in READ_CHANGE_ROLES or actor.tenant_id != tenant_id:
            raise RepoPermissionError("cross-tenant change request read denied")
        return self.store.get_change_request(request_id=request_id, tenant_id=tenant_id)

    def list_change_requests(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str | None = None,
        status: str | None = None,
    ) -> list[ProductChangeRequest]:
        if actor.role not in READ_CHANGE_ROLES or actor.tenant_id != tenant_id:
            raise RepoPermissionError("cross-tenant change request list denied")
        return self.store.list_change_requests(tenant_id=tenant_id, product_id=product_id, status=status)


class ChangeIntakeRouter:
    """Routes inbound chat / ticket / API requests without executing inline code changes (FR-005)."""

    def __init__(
        self,
        *,
        store: SqliteRepoRegistryStore,
        change_request_service: ProductChangeRequestService,
        audit_store: SqliteStructuredAuditStore,
        classifier: IntakeClassifierPort | None = None,
    ) -> None:
        self.store = store
        self.change_request_service = change_request_service
        self.audit_store = audit_store
        self.classifier = classifier or DeterministicIntakeClassifier()

    def route_request(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        message: str,
        source_channel: str = "chat",
        repo_id: str | None = None,
        available_capabilities: Iterable[str] = (),
        external_ticket_ref: str | None = None,
    ) -> IntakeDecision:
        if actor.tenant_id != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action="intake.classify",
                resource_type="change_request",
                resource_id=product_id,
                outcome="denied",
                metadata={"reason": "cross_tenant_denied"},
            )
            raise RepoPermissionError("cross-tenant intake routing denied")

        classification, confidence, rationale, matched_cap, area = self.classifier.classify(
            message=message,
            available_capabilities=available_capabilities,
            external_ticket_ref=external_ticket_ref,
        )
        if classification not in ALLOWED_CLASSIFICATIONS:
            raise RepoValidationError(f"classifier returned invalid classification: {classification!r}")

        change_request: ProductChangeRequest | None = None
        if classification == "product_code_change":
            chosen_repo_id = repo_id
            if not chosen_repo_id:
                repos = self.store.list_repositories(tenant_id=tenant_id, product_id=product_id)
                if not repos:
                    raise RepoValidationError(
                        f"no active repository registered for ({tenant_id}, {product_id}) to queue code change"
                    )
                chosen_repo_id = repos[0].repo_id

            summary = redact_text(message.strip().splitlines()[0])[:160]
            if len(summary) < 5:
                summary = f"Code change for {product_id}"
            change_request = self.change_request_service.create_change_request(
                actor,
                tenant_id=tenant_id,
                product_id=product_id,
                repo_id=chosen_repo_id,
                source_channel=source_channel,
                summary=summary,
                description=message,
                routing_rationale=rationale,
                affected_area_hint=area,
                external_ticket_ref=external_ticket_ref,
            )

        decision = IntakeDecision(
            classification=classification,
            confidence=confidence,
            rationale=rationale,
            matched_capability=matched_cap,
            change_request=change_request,
            trace_id=actor.trace_id,
        )
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=product_id,
            action="intake.classify",
            resource_type="change_request",
            resource_id=change_request.request_id if change_request is not None else product_id,
            outcome="allowed",
            after_state=decision.to_dict(),
            metadata={
                "classification": classification,
                "confidence": confidence,
                "matched_capability": matched_cap,
                "source_channel": source_channel,
            },
        )
        return decision

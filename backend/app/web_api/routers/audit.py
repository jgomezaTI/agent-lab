from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Query, Request, Response

from ..auth import new_trace_id
from ..container import WebAppServices


AUDIT_READ_ROLES = frozenset({"auditor", "operator", "customer_admin", "approver", "platform_admin"})


def build_audit_router(services: WebAppServices) -> APIRouter:
    """Strictly read-only (GET-only) append-only Structured Audit Explorer & Exporter (Constitution v1.1.0)."""
    router = APIRouter(prefix="/api/v1/audit")

    def _resolve_tenant_filter(request: Request, tenant_id: str | None, trace_id: str) -> tuple[Any, list[str]]:
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=AUDIT_READ_ROLES,
            tenant_id=tenant_id,
            action="web.audit.read",
            resource_type="audit_log",
            resource_id=tenant_id or "*",
            trace_id=trace_id,
        )
        if tenant_id:
            return session, [tenant_id]
        if "*" in session.tenant_ids:
            return session, []
        return session, list(session.tenant_ids)

    @router.get("/events")
    def query_audit_events(
        request: Request,
        trace_id: str | None = Query(default=None),
        actor_id: str | None = Query(default=None),
        tenant_id: str | None = Query(default=None),
        product_id: str | None = Query(default=None),
        action: str | None = Query(default=None),
        outcome: str | None = Query(default=None),
        from_ts: str | None = Query(default=None),
        to_ts: str | None = Query(default=None),
        limit: int = Query(default=200, ge=1, le=2000),
    ) -> dict[str, Any]:
        req_trace = new_trace_id(request)
        _session, allowed_tenants = _resolve_tenant_filter(request, tenant_id, req_trace)
        if len(allowed_tenants) == 1:
            records = services.audit_store.query_events(
                trace_id=trace_id,
                actor_id=actor_id,
                tenant_id=allowed_tenants[0],
                product_id=product_id,
                action=action,
                outcome=outcome,
                from_ts=from_ts,
                to_ts=to_ts,
                limit=limit,
            )
        else:
            all_records = services.audit_store.query_events(
                trace_id=trace_id,
                actor_id=actor_id,
                product_id=product_id,
                action=action,
                outcome=outcome,
                from_ts=from_ts,
                to_ts=to_ts,
                limit=limit,
            )
            if allowed_tenants:
                allowed_set = set(allowed_tenants)
                records = [r for r in all_records if r.tenant_id in allowed_set]
            else:
                records = all_records
        return {
            "items": [r.to_dict() for r in records],
            "count": len(records),
            "trace_id": req_trace,
        }

    @router.get("/export")
    def export_audit_events(
        request: Request,
        format: Literal["jsonl", "csv"] = Query(default="jsonl"),
        trace_id: str | None = Query(default=None),
        actor_id: str | None = Query(default=None),
        tenant_id: str | None = Query(default=None),
        product_id: str | None = Query(default=None),
        action: str | None = Query(default=None),
        outcome: str | None = Query(default=None),
        from_ts: str | None = Query(default=None),
        to_ts: str | None = Query(default=None),
        limit: int = Query(default=1000, ge=1, le=5000),
    ) -> Response:
        req_trace = new_trace_id(request)
        session, allowed_tenants = _resolve_tenant_filter(request, tenant_id, req_trace)
        resolved_tenant = allowed_tenants[0] if len(allowed_tenants) == 1 else None
        filters = dict(
            trace_id=trace_id,
            actor_id=actor_id,
            tenant_id=resolved_tenant,
            product_id=product_id,
            action=action,
            outcome=outcome,
            from_ts=from_ts,
            to_ts=to_ts,
            limit=limit,
        )
        if format == "csv":
            payload = services.audit_store.export_csv(**filters)
            media_type = "text/csv; charset=utf-8"
            filename = "agentlab-audit-export.csv"
        else:
            payload = services.audit_store.export_jsonl(**filters)
            media_type = "application/x-ndjson; charset=utf-8"
            filename = "agentlab-audit-export.jsonl"

        services.audit_store.emit(
            trace_id=req_trace,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=resolved_tenant or session.tenant_ids[0],
            product_id=product_id or "web_console",
            action="web.audit.export",
            resource_type="audit_log",
            resource_id=filename,
            outcome="success",
            metadata={"format": format, "filter_trace_id": trace_id},
        )
        return Response(
            content=payload,
            media_type=media_type,
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    return router

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi.responses import JSONResponse

from ..auth import new_trace_id
from ..container import WebAppServices
from ..schemas import EmptyRequest, LoginRequest, WebSessionProjection


def build_auth_router(services: WebAppServices) -> APIRouter:
    router = APIRouter()

    @router.get("/healthz")
    def healthz() -> dict[str, Any]:
        return {
            "status": "ok",
            "service": "agentlab-web-console",
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    @router.get("/readyz")
    def readyz() -> Response:
        ok, checks = services.health_check()
        payload = {
            "status": "ready" if ok else "degraded",
            "adapter_mode": services.adapter_mode,
            "checks": checks,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        return JSONResponse(status_code=200 if ok else 503, content=payload)

    @router.post("/api/v1/auth/login", response_model=WebSessionProjection)
    def login(body: LoginRequest, request: Request, response: Response) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.authenticate_local(
            email=body.email,
            password=body.password,
            trace_id=trace_id,
        )
        services.sessions.set_session_cookie(response, session)
        return session.to_projection()

    @router.post("/api/v1/auth/logout")
    def logout(
        request: Request,
        response: Response,
        _body: EmptyRequest | None = None,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.clear_session_cookie(response)
        rec = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=session.tenant_ids[0],
            product_id="web_console",
            action="web.auth.logout",
            resource_type="web_session",
            resource_id=session.actor_id,
            outcome="success",
        )
        return {"logged_out": True, "audit_event_id": rec.event_id, "trace_id": trace_id}

    @router.get("/api/v1/auth/me", response_model=WebSessionProjection)
    def get_me(request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        return session.to_projection()

    @router.get("/api/v1/connectors/health")
    def connectors_health(request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        ok, checks = services.health_check()
        # Check vault-recorded connector health statuses for caller's tenants
        connector_statuses: list[dict[str, Any]] = [
            {"connector": k, "status": v, "detail": f"Core {k} health"} for k, v in checks.items()
        ]
        degraded = not ok
        for tenant_id in session.tenant_ids:
            if tenant_id == "*":
                continue
            for ref, hc in services.catalog.get_vault_health_map(tenant_id=tenant_id).items():
                status = "ok" if hc["ok"] else "degraded"
                if not hc["ok"]:
                    degraded = True
                connector_statuses.append(
                    {
                        "connector": ref,
                        "status": status,
                        "detail": hc["detail"],
                        "checked_at": hc["checked_at"],
                    }
                )
        return {
            "overall_status": "degraded" if degraded else "ok",
            "adapter_mode": services.adapter_mode,
            "connectors": connector_statuses,
            "trace_id": trace_id,
        }

    return router

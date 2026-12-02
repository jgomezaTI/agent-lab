from __future__ import annotations

from typing import Any

from backend.app.api.auth import (
    AuthenticationError,
    AuthorizationError,
    StaticTokenAuthenticator,
)
from backend.app.api.service import ControlPlaneService, ValidationError
from backend.app.orchestration.scheduler import QueueFullError
from backend.app.storage.sqlite_store import ConflictError, FourEyesViolationError, NotFoundError


def build_fastapi_router(
    *,
    service: ControlPlaneService,
    authenticator: StaticTokenAuthenticator,
) -> Any:
    """Build an optional FastAPI `APIRouter` wrapping `ControlPlaneService`.

    FastAPI is intentionally an optional runtime extra so the control plane remains
    100% runnable on Python 3.12+ stdlib via `ControlPlaneHTTPApp`.
    """
    try:
        from fastapi import APIRouter, Header, HTTPException, Request  # type: ignore[import-not-found]
        from fastapi.responses import JSONResponse  # type: ignore[import-not-found]
    except ImportError as exc:
        raise ImportError(
            "FastAPI is not installed; install fastapi to mount build_fastapi_router() "
            "or use stdlib ControlPlaneHTTPApp."
        ) from exc

    router = APIRouter(prefix="/v1/provisioning", tags=["provisioning"])

    def _run_mapped(fn: Any, *, status_code: int = 200) -> Any:
        try:
            return JSONResponse(content=fn(), status_code=status_code)
        except AuthenticationError as exc:
            raise HTTPException(status_code=401, detail=str(exc)) from exc
        except (AuthorizationError, FourEyesViolationError) as exc:
            raise HTTPException(status_code=403, detail=str(exc)) from exc
        except NotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except (ValidationError, ValueError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except QueueFullError as exc:
            raise HTTPException(status_code=429, detail=str(exc)) from exc

    @router.post("/runs")
    async def create_run(request: Request, authorization: str = Header(default="")) -> Any:
        body = await request.json()
        return _run_mapped(
            lambda: service.create_run(authenticator.authenticate_headers({"Authorization": authorization}), body),
            status_code=202,
        )

    @router.get("/runs")
    async def list_runs(states: str = "", authorization: str = Header(default="")) -> Any:
        parsed_states = {s.strip() for s in states.split(",") if s.strip()} if states else None
        return _run_mapped(
            lambda: service.list_runs(
                authenticator.authenticate_headers({"Authorization": authorization}), states=parsed_states
            )
        )

    @router.get("/runs/{run_id}")
    async def get_run(run_id: str, authorization: str = Header(default="")) -> Any:
        return _run_mapped(
            lambda: service.get_run(authenticator.authenticate_headers({"Authorization": authorization}), run_id)
        )

    @router.get("/runs/{run_id}/summary")
    async def get_summary(run_id: str, authorization: str = Header(default="")) -> Any:
        return _run_mapped(
            lambda: service.get_summary(authenticator.authenticate_headers({"Authorization": authorization}), run_id)
        )

    @router.post("/runs/{run_id}/clarifications")
    async def submit_clarifications(
        run_id: str, request: Request, authorization: str = Header(default="")
    ) -> Any:
        body = await request.json()
        return _run_mapped(
            lambda: service.submit_clarifications(
                authenticator.authenticate_headers({"Authorization": authorization}), run_id, body
            ),
            status_code=202,
        )

    @router.post("/runs/{run_id}/cancel")
    async def cancel_run(run_id: str, request: Request, authorization: str = Header(default="")) -> Any:
        raw = await request.body()
        body = await request.json() if raw.strip() else None
        return _run_mapped(
            lambda: service.cancel_run(authenticator.authenticate_headers({"Authorization": authorization}), run_id, body)
        )

    @router.post("/runs/{run_id}/approve")
    async def approve_run(run_id: str, request: Request, authorization: str = Header(default="")) -> Any:
        body = await request.json()
        return _run_mapped(
            lambda: service.approve_run(authenticator.authenticate_headers({"Authorization": authorization}), run_id, body)
        )

    @router.post("/runs/{run_id}/reject")
    async def reject_run(run_id: str, request: Request, authorization: str = Header(default="")) -> Any:
        body = await request.json()
        return _run_mapped(
            lambda: service.reject_run(authenticator.authenticate_headers({"Authorization": authorization}), run_id, body)
        )

    @router.get("/runs/{run_id}/audit")
    async def get_audit(run_id: str, authorization: str = Header(default="")) -> Any:
        return _run_mapped(
            lambda: service.get_audit(authenticator.authenticate_headers({"Authorization": authorization}), run_id)
        )

    return router

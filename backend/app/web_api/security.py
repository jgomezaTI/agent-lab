from __future__ import annotations

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from backend.app.audit.events import redact_text, redact_value
from backend.app.code_change.models import CodeChangeError, CodeChangePermissionError
from backend.app.pr_governance.models import (
    DevServerEgressError,
    MergeConflictError,
    PrGovernanceError,
    PrPermissionError,
    PromotionGateError,
    ProtectedBranchPushError,
    ToctouConflictError,
)
from backend.app.repo_registry.models import (
    RepoConflictError,
    RepoPermissionError,
    RepoValidationError,
)
from backend.app.vault.models import VaultPermissionError, VaultValidationError


STRICT_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'"
)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next) -> Response:  # type: ignore[override]
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = STRICT_CSP
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(HTTPException)
    async def _http_exc(_request: Request, exc: HTTPException) -> JSONResponse:
        detail = redact_text(str(exc.detail)) if isinstance(exc.detail, str) else redact_value(exc.detail)
        return JSONResponse(status_code=exc.status_code, content={"detail": detail})

    @app.exception_handler(RequestValidationError)
    async def _validation_exc(_request: Request, exc: RequestValidationError) -> JSONResponse:
        safe_errors = [
            {"loc": list(err.get("loc", ())), "msg": redact_text(str(err.get("msg", "invalid")))}
            for err in exc.errors()
        ]
        return JSONResponse(status_code=422, content={"detail": "Validation error", "errors": safe_errors})

    @app.exception_handler(RepoConflictError)
    async def _repo_conflict(_request: Request, exc: RepoConflictError) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": redact_text(str(exc))})

    @app.exception_handler(ToctouConflictError)
    async def _toctou_conflict(_request: Request, exc: ToctouConflictError) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": redact_text(str(exc))})

    @app.exception_handler(MergeConflictError)
    async def _merge_conflict(_request: Request, exc: MergeConflictError) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": redact_text(str(exc))})

    @app.exception_handler(PromotionGateError)
    async def _precondition(_request: Request, exc: PromotionGateError) -> JSONResponse:
        return JSONResponse(status_code=412, content={"detail": redact_text(str(exc))})

    @app.exception_handler(PrPermissionError)
    async def _pr_perm(_request: Request, exc: PrPermissionError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(ProtectedBranchPushError)
    async def _protected_push(_request: Request, exc: ProtectedBranchPushError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(DevServerEgressError)
    async def _egress(_request: Request, exc: DevServerEgressError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(CodeChangePermissionError)
    async def _code_change_perm(_request: Request, exc: CodeChangePermissionError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(RepoPermissionError)
    async def _repo_authz(_request: Request, exc: RepoPermissionError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(VaultPermissionError)
    async def _vault_authz(_request: Request, exc: VaultPermissionError) -> JSONResponse:
        return JSONResponse(status_code=403, content={"detail": redact_text(str(exc))})

    @app.exception_handler(RepoValidationError)
    async def _repo_val(_request: Request, exc: RepoValidationError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": redact_text(str(exc))})

    @app.exception_handler(VaultValidationError)
    async def _vault_val(_request: Request, exc: VaultValidationError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": redact_text(str(exc))})

    @app.exception_handler(CodeChangeError)
    async def _code_change_err(_request: Request, exc: CodeChangeError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": redact_text(str(exc))})

    @app.exception_handler(PrGovernanceError)
    async def _pr_gov_err(_request: Request, exc: PrGovernanceError) -> JSONResponse:
        return JSONResponse(status_code=400, content={"detail": redact_text(str(exc))})

    @app.exception_handler(Exception)
    async def _unhandled(_request: Request, _exc: Exception) -> JSONResponse:
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

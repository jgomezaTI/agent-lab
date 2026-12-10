from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from .config import WebApiConfig
from .container import WebAppServices
from .routers.audit import build_audit_router
from .routers.auth import build_auth_router
from .routers.changes import build_changes_router
from .routers.chat import build_chat_router
from .routers.config_admin import build_config_admin_router
from .security import SecurityHeadersMiddleware, register_exception_handlers


def create_web_app(
    config: WebApiConfig | None = None,
    *,
    services: WebAppServices | None = None,
) -> FastAPI:
    resolved_config = config or WebApiConfig.from_env()
    container = services or WebAppServices(resolved_config)

    app = FastAPI(
        title="AgentLab Unified Web Application & Configuration Console",
        version="1.0.0",
        docs_url=None if resolved_config.production_mode else "/api/docs",
        redoc_url=None,
    )
    app.state.web_services = container
    app.add_middleware(SecurityHeadersMiddleware)
    register_exception_handlers(app)

    app.include_router(build_auth_router(container))
    app.include_router(build_config_admin_router(container))
    app.include_router(build_changes_router(container))
    app.include_router(build_audit_router(container))
    app.include_router(build_chat_router(container))

    dist_dir = resolved_config.frontend_dist_dir
    if dist_dir is not None and (Path(dist_dir) / "index.html").exists():
        dist_path = Path(dist_dir).resolve()
        assets_dir = dist_path / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="spa-assets")

        @app.get("/", include_in_schema=False)
        def serve_spa_root() -> FileResponse:
            return FileResponse(dist_path / "index.html")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa_fallback(full_path: str) -> FileResponse:
            if full_path.startswith("api/") or full_path in {"healthz", "readyz"}:
                raise HTTPException(status_code=404, detail="Not found")
            candidate = (dist_path / full_path).resolve()
            if candidate.is_file() and str(candidate).startswith(str(dist_path)):
                return FileResponse(candidate)
            return FileResponse(dist_path / "index.html")
    else:

        @app.get("/", include_in_schema=False)
        def serve_fallback_html() -> HTMLResponse:
            return HTMLResponse(
                "<!doctype html><html><head><title>AgentLab Console</title></head>"
                "<body><h1>AgentLab Unified Web Console</h1>"
                "<p>API active at <code>/api/v1/*</code>. Build <code>frontend/</code> to serve SPA.</p>"
                "</body></html>"
            )

    return app

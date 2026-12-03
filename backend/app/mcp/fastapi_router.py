from __future__ import annotations

from typing import Any

from .http_app import RuntimeHTTPApp


def create_mcp_runtime_router(*, app: RuntimeHTTPApp) -> Any:
    """Optional thin FastAPI router delegating MCP Streamable HTTP and REST calls to `RuntimeHTTPApp`."""
    try:
        from fastapi import APIRouter, Request  # type: ignore[import-not-found]
        from fastapi.responses import JSONResponse, Response  # type: ignore[import-not-found]
    except ImportError as exc:
        raise ImportError(
            "FastAPI is not installed; install fastapi to mount create_mcp_runtime_router() "
            "or use stdlib RuntimeHTTPApp / RuntimeServer."
        ) from exc

    router = APIRouter(tags=["mcp-runtime"])

    async def _delegate(request: Request) -> Any:
        raw_body = await request.body()
        raw_path = request.url.path
        if request.url.query:
            raw_path = f"{raw_path}?{request.url.query}"
        status, resp_headers, resp_body = app.handle_request(
            request.method,
            raw_path,
            headers=dict(request.headers),
            body=raw_body,
        )
        if resp_body is None:
            return Response(status_code=status, headers=resp_headers)
        return JSONResponse(content=resp_body, status_code=status, headers=resp_headers)

    @router.post("/mcp")
    async def mcp_post(request: Request) -> Any:
        return await _delegate(request)

    @router.delete("/mcp")
    async def mcp_delete(request: Request) -> Any:
        return await _delegate(request)

    @router.get("/v1/runtime/health")
    async def runtime_health(request: Request) -> Any:
        return await _delegate(request)

    @router.get("/v1/runtime/tools")
    async def rest_list_tools(request: Request) -> Any:
        return await _delegate(request)

    @router.post("/v1/runtime/tools/{name}/invoke")
    async def rest_invoke_tool(name: str, request: Request) -> Any:  # noqa: ARG001
        return await _delegate(request)

    @router.post("/v1/runtime/capabilities/requests")
    async def enqueue_capability_request(request: Request) -> Any:
        return await _delegate(request)

    @router.post("/v1/runtime/deployments/activate")
    async def activate_deployment(request: Request) -> Any:
        return await _delegate(request)

    @router.post("/v1/runtime/deployments/{name}/revoke")
    async def revoke_deployment(name: str, request: Request) -> Any:  # noqa: ARG001
        return await _delegate(request)

    @router.post("/v1/runtime/deployments/{name}/rollback")
    async def rollback_deployment(name: str, request: Request) -> Any:  # noqa: ARG001
        return await _delegate(request)

    @router.post("/v1/runtime/deployments/{name}/deprecate")
    async def deprecate_deployment(name: str, request: Request) -> Any:  # noqa: ARG001
        return await _delegate(request)

    @router.get("/v1/runtime/audit/{trace_id}")
    async def get_audit(trace_id: str, request: Request) -> Any:  # noqa: ARG001
        return await _delegate(request)

    return router

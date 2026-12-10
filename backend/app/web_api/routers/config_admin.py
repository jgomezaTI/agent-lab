from __future__ import annotations

from datetime import datetime, timezone
import secrets
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from backend.app.repo_registry.models import FrontendReviewConfig

from ..auth import new_trace_id
from ..container import WebAppServices
from ..schemas import (
    CreateMcpServerRequest,
    CreateProductRequest,
    ManualLifecycleRequest,
    McpKillSwitchRequest,
    UpdateMcpServerRequest,
    UploadManualRequest,
    WebConfigMutationReceipt,
    WebRepoCreateRequest,
    WebRepoScanRequest,
    WebRepoUpdateRequest,
    WebVaultRefActionRequest,
    WebVaultWriteRequest,
)


READ_CONFIG_ROLES = frozenset({"auditor", "operator", "customer_admin", "approver", "platform_admin"})
WRITE_CONFIG_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _vault_projection(meta: Any, health: dict[str, Any] | None = None) -> dict[str, Any]:
    """Strict write-only projection of VaultSecretMetadata; NEVER includes secret_value."""
    raw = meta.to_dict() if hasattr(meta, "to_dict") else dict(meta)
    return {
        "secret_ref": raw["secret_ref"],
        "tenant_id": raw["tenant_id"],
        "product_id": raw["product_id"],
        "provider": raw["provider"],
        "configured": raw.get("status") == "active",
        "version": raw["version"],
        "value_digest": raw["value_digest"],
        "status": raw["status"],
        "last_rotated_by": raw.get("rotated_by", ""),
        "last_rotated_at": raw.get("updated_at") or raw.get("rotated_at") or raw.get("created_at", ""),
        "last_health_check": health,
    }


def _repo_projection(reg: Any) -> dict[str, Any]:
    d = reg.to_dict()
    return d


def build_config_admin_router(services: WebAppServices) -> APIRouter:
    router = APIRouter(prefix="/api/v1")

    # ---- Products ----
    @router.get("/products")
    def list_products(request: Request, tenant_id: str | None = Query(default=None)) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.products.list",
            resource_type="product",
            resource_id=tenant_id or "*",
            trace_id=trace_id,
        )
        scopes = (tenant_id,) if tenant_id else session.tenant_ids
        return {"items": services.catalog.list_products(tenant_ids=scopes), "trace_id": trace_id}

    @router.post("/products", status_code=201, response_model=WebConfigMutationReceipt)
    def create_product(body: CreateProductRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.products.create",
            resource_type="product",
            resource_id=body.product_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        created = services.catalog.create_product(
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            display_name=body.display_name,
            description=body.description,
        )
        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            action="web.products.create",
            resource_type="product",
            resource_id=body.product_id,
            outcome="success",
            after_state=created,
        )
        return {
            "resource_id": body.product_id,
            "version_token": created["version_token"],
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": created["updated_at"],
            "data": created,
        }

    # ---- Git Repositories (009) ----
    @router.get("/repositories")
    def list_repositories(
        request: Request,
        tenant_id: str | None = Query(default=None),
        product_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.repositories.list",
            resource_type="repository",
            resource_id=product_id or "*",
            product_id=product_id or "web_console",
            trace_id=trace_id,
        )
        tenants = [tenant_id] if tenant_id else [t for t in session.tenant_ids if t != "*"]
        items: list[dict[str, Any]] = []
        for tid in tenants:
            actor = session.to_repo_actor(tenant_id=tid, trace_id=trace_id)
            for reg in services.repo_registry.list_repositories(actor, tenant_id=tid, product_id=product_id):
                items.append(_repo_projection(reg))
        return {"items": items, "trace_id": trace_id}

    @router.post("/repositories", status_code=201, response_model=WebConfigMutationReceipt)
    def create_repository(body: WebRepoCreateRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.repositories.create",
            resource_type="repository",
            resource_id=body.repo_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        front_cfg = (
            FrontendReviewConfig(review_routes=tuple(body.review_routes))
            if body.review_routes
            else None
        )
        reg = services.repo_registry.register_repository(
            actor,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            repo_id=body.repo_id,
            repo_url=body.repo_url,
            allowed_paths=body.allowed_paths,
            forbidden_paths=body.forbidden_paths,
            vault_token_ref=body.vault_token_ref,
            languages=body.languages,
            verification_profile=body.verification_profile,
            production_branch=body.production_branch,
            testing_branch=body.testing_branch,
            dev_server_base_url=body.dev_server_base_url,
            dev_git_pull_path=body.dev_git_pull_path,
            dev_git_pull_mode=body.dev_git_pull_mode,
            dev_auth_secret_ref=body.dev_auth_secret_ref,
            frontend_review_config=front_cfg,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        return {
            "resource_id": reg.repo_id,
            "version_token": reg.version_token,
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": reg.updated_at,
            "data": _repo_projection(reg),
        }

    @router.patch("/repositories/{repo_id}", response_model=WebConfigMutationReceipt)
    def update_repository(repo_id: str, body: WebRepoUpdateRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.repositories.update",
            resource_type="repository",
            resource_id=repo_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        kwargs: dict[str, Any] = {}
        if body.allowed_paths is not None:
            kwargs["allowed_paths"] = body.allowed_paths
        if body.forbidden_paths is not None:
            kwargs["forbidden_paths"] = body.forbidden_paths
        if body.dev_server_base_url is not None:
            kwargs["dev_server_base_url"] = body.dev_server_base_url
        if body.dev_git_pull_path is not None:
            kwargs["dev_git_pull_path"] = body.dev_git_pull_path
        if body.dev_git_pull_mode is not None:
            kwargs["dev_git_pull_mode"] = body.dev_git_pull_mode
        if body.dev_auth_secret_ref is not None:
            kwargs["dev_auth_secret_ref"] = body.dev_auth_secret_ref
        if body.review_routes is not None:
            kwargs["frontend_review_config"] = FrontendReviewConfig(review_routes=tuple(body.review_routes))

        reg = services.repo_registry.update_repository(
            actor,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            repo_id=repo_id,
            expected_version_token=body.expected_version_token,
            **kwargs,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        return {
            "resource_id": reg.repo_id,
            "version_token": reg.version_token,
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": reg.updated_at,
            "data": _repo_projection(reg),
        }

    @router.delete("/repositories/{repo_id}", response_model=WebConfigMutationReceipt)
    def disable_repository(
        repo_id: str,
        request: Request,
        tenant_id: str = Query(..., min_length=1),
        expected_version_token: str = Query(..., min_length=1),
        product_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.repositories.disable",
            resource_type="repository",
            resource_id=repo_id,
            product_id=product_id or "web_console",
            trace_id=trace_id,
        )
        actor = session.to_repo_actor(tenant_id=tenant_id, trace_id=trace_id)
        resolved_product = product_id
        if not resolved_product:
            for reg in services.repo_registry.list_repositories(actor, tenant_id=tenant_id, include_disabled=True):
                if reg.repo_id == repo_id:
                    resolved_product = reg.product_id
                    break
        if not resolved_product:
            raise HTTPException(status_code=404, detail="Repository not found")
        reg = services.repo_registry.disable_repository(
            actor,
            tenant_id=tenant_id,
            product_id=resolved_product,
            repo_id=repo_id,
            expected_version_token=expected_version_token,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        return {
            "resource_id": reg.repo_id,
            "version_token": reg.version_token,
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": reg.updated_at,
            "data": _repo_projection(reg),
        }

    @router.post("/repositories/{repo_id}/scan")
    def scan_repository(repo_id: str, body: WebRepoScanRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.repositories.scan",
            resource_type="repository",
            resource_id=repo_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        reg = services.repo_registry.get_repository(
            actor,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            repo_id=repo_id,
        )
        if reg is None:
            raise HTTPException(status_code=404, detail="Repository not found")
        branch = body.branch or reg.testing_branch
        # Run static AST checkout + scan if reachable, otherwise report connectivity result safely
        try:
            with services.workspace_manager.checkout(
                actor,
                registration=reg,
                feature_branch=f"scan-{secrets.token_hex(4)}",
                base_branch=branch,
            ) as ws:
                summary = {
                    "ok": True,
                    "repo_id": repo_id,
                    "branch": branch,
                    "base_commit_sha": ws.base_commit_sha,
                    "scanned_file_count": ws.scanned_file_count,
                    "graph_summary": {
                        "graph_id": ws.graph_id,
                        "scanned_file_count": ws.scanned_file_count,
                        "base_branch": ws.base_branch,
                    },
                    "trace_id": trace_id,
                }
        except Exception as exc:
            summary = {
                "ok": False,
                "repo_id": repo_id,
                "branch": branch,
                "detail": f"Static scan could not connect to repository: {type(exc).__name__}",
                "trace_id": trace_id,
            }
        services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            action="web.repositories.scan",
            resource_type="repository",
            resource_id=repo_id,
            outcome="success" if summary["ok"] else "failed",
            metadata={"branch": branch},
        )
        return summary

    # ---- Write-Only Secret Vault (009) ----
    @router.get("/vault/secrets")
    def list_vault_secrets(
        request: Request,
        tenant_id: str | None = Query(default=None),
        product_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.vault.list",
            resource_type="vault_secret",
            resource_id=tenant_id or "*",
            product_id=product_id or "web_console",
            trace_id=trace_id,
        )
        tenants = [tenant_id] if tenant_id else [t for t in session.tenant_ids if t != "*"]
        items: list[dict[str, Any]] = []
        for tid in tenants:
            actor = session.to_vault_actor(tenant_id=tid, trace_id=trace_id)
            health_map = services.catalog.get_vault_health_map(tenant_id=tid)
            for meta in services.vault_service.list_metadata(actor, tenant_id=tid, product_id=product_id):
                items.append(_vault_projection(meta, health_map.get(meta.secret_ref)))
        return {"items": items, "trace_id": trace_id}

    @router.post("/vault/secrets", status_code=201, response_model=WebConfigMutationReceipt)
    def write_vault_secret(body: WebVaultWriteRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.vault.write",
            resource_type="vault_secret",
            resource_id=body.secret_ref,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        actor = session.to_vault_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        meta = services.vault_service.put_secret(
            actor,
            secret_ref=body.secret_ref,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            provider=body.provider,
            secret_value=body.secret_value,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        proj = _vault_projection(meta)
        return {
            "resource_id": meta.secret_ref,
            "version_token": f"v{meta.version}",
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": meta.updated_at,
            "data": proj,
        }

    @router.put("/vault/secrets/rotate", response_model=WebConfigMutationReceipt)
    def rotate_vault_secret(body: WebVaultWriteRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.vault.rotate",
            resource_type="vault_secret",
            resource_id=body.secret_ref,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        actor = session.to_vault_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        meta = services.vault_service.rotate_secret(
            actor,
            secret_ref=body.secret_ref,
            tenant_id=body.tenant_id,
            secret_value=body.secret_value,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        proj = _vault_projection(meta)
        return {
            "resource_id": meta.secret_ref,
            "version_token": f"v{meta.version}",
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": meta.updated_at,
            "data": proj,
        }

    @router.post("/vault/secrets/revoke", response_model=WebConfigMutationReceipt)
    def revoke_vault_secret(body: WebVaultRefActionRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.vault.revoke",
            resource_type="vault_secret",
            resource_id=body.secret_ref,
            trace_id=trace_id,
        )
        actor = session.to_vault_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        meta = services.vault_service.revoke_secret(
            actor,
            secret_ref=body.secret_ref,
            tenant_id=body.tenant_id,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        return {
            "resource_id": meta.secret_ref,
            "version_token": f"v{meta.version}",
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": meta.updated_at,
            "data": _vault_projection(meta),
        }

    @router.post("/vault/secrets/test-connection")
    def test_vault_connection(body: WebVaultRefActionRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.vault.test_connection",
            resource_type="vault_secret",
            resource_id=body.secret_ref,
            trace_id=trace_id,
        )
        actor = session.to_vault_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        meta = services.vault_service.get_metadata(
            actor,
            secret_ref=body.secret_ref,
            tenant_id=body.tenant_id,
        )
        if meta is None:
            raise HTTPException(status_code=404, detail="Vault secret not found")
        # Resolve in memory only to verify decryptability/non-empty status; NEVER return secret
        try:
            raw_val = services.vault_service.resolve(body.secret_ref, tenant_id=body.tenant_id)
            ok = meta.status == "active" and len(raw_val) >= 4
            detail = (
                f"Vault credential verified for provider '{meta.provider}' (v{meta.version})"
                if ok
                else f"Credential is {meta.status} or malformed"
            )
            del raw_val
        except Exception:
            ok = False
            detail = "Credential failed decryption or is revoked"

        health = services.catalog.record_vault_health(
            tenant_id=body.tenant_id,
            secret_ref=body.secret_ref,
            ok=ok,
            detail=detail,
        )
        services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=meta.product_id,
            action="web.vault.test_connection",
            resource_type="vault_secret",
            resource_id=body.secret_ref,
            outcome="success" if ok else "failed",
            metadata={"provider": meta.provider, "ok": ok},
        )
        return {
            "secret_ref": body.secret_ref,
            "provider": meta.provider,
            "health": health,
            "trace_id": trace_id,
        }

    # ---- Knowledge Manuals (005/006/007) ----
    @router.get("/manuals")
    def list_manuals(request: Request, tenant_id: str | None = Query(default=None)) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.manuals.list",
            resource_type="manual",
            resource_id=tenant_id or "*",
            trace_id=trace_id,
        )
        scopes = (tenant_id,) if tenant_id else session.tenant_ids
        return {"items": services.catalog.list_manuals_index(tenant_ids=scopes), "trace_id": trace_id}

    @router.post("/manuals", status_code=201, response_model=WebConfigMutationReceipt)
    def upload_manual(body: UploadManualRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.manuals.upload",
            resource_type="manual",
            resource_id=body.title,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        doc_id = f"doc_{secrets.token_hex(6)}"
        source_format = body.format
        knowledge_role = session.primary_role if session.primary_role in {"end_user", "customer_admin", "operator"} else "operator"
        result = services.knowledge_service.ingest_document(
            document_id=doc_id,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            product_version=body.version,
            locale="es-CL",
            title=body.title,
            classification=body.classification,
            source_format=source_format,
            source_uri=f"web://manuals/{doc_id}.{source_format}",
            raw_bytes=body.content.encode("utf-8"),
            owner=session.actor_id,
            actor_role=knowledge_role,
            trace_id=trace_id,
            publish=True,
        )
        status = str(result.get("status", "published"))
        updated_at = str(result.get("updated_at") or _now())
        indexed = services.catalog.upsert_manual_index(
            tenant_id=body.tenant_id,
            document_id=doc_id,
            product_id=body.product_id,
            product_version=body.version,
            locale="es-CL",
            title=body.title,
            classification=body.classification,
            source_format=body.format,
            status=status,
            updated_at=updated_at,
        )
        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            action="web.manuals.upload",
            resource_type="manual",
            resource_id=doc_id,
            outcome="success",
            after_state=indexed,
            metadata={"status": status, "format": body.format},
        )
        return {
            "resource_id": doc_id,
            "version_token": updated_at,
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": updated_at,
            "data": indexed,
        }

    @router.post("/manuals/{document_id}/remediate", response_model=WebConfigMutationReceipt)
    def remediate_manual(
        document_id: str,
        body: ManualLifecycleRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.manuals.remediate",
            resource_type="manual",
            resource_id=document_id,
            trace_id=trace_id,
        )
        entry = services.catalog.get_manual_index(tenant_id=body.tenant_id, document_id=document_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="Manual not found")
        before = dict(entry)
        knowledge_role = session.primary_role if session.primary_role in {"end_user", "customer_admin", "operator"} else "operator"
        res = services.knowledge_service.release_quarantined_version(
            tenant_id=body.tenant_id,
            product_id=entry["product_id"],
            document_id=document_id,
            product_version=entry["product_version"],
            locale=entry["locale"],
            expected_updated_at=entry["updated_at"],
            actor_id=session.actor_id,
            actor_role=knowledge_role,
            trace_id=trace_id,
            reason=body.reason,
            remediated_bytes=body.sanitized_content.encode("utf-8") if body.sanitized_content else None,
        )
        new_status = str(res.get("status", "published"))
        new_updated = str(res.get("updated_at") or _now())
        after = services.catalog.upsert_manual_index(
            tenant_id=body.tenant_id,
            document_id=document_id,
            product_id=entry["product_id"],
            product_version=entry["product_version"],
            locale=entry["locale"],
            title=entry["title"],
            classification=entry["classification"],
            source_format=entry["source_format"],
            status=new_status,
            updated_at=new_updated,
        )
        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=entry["product_id"],
            action="web.manuals.remediate",
            resource_type="manual",
            resource_id=document_id,
            outcome="success",
            before_state=before,
            after_state=after,
            metadata={"reason": body.reason},
        )
        return {
            "resource_id": document_id,
            "version_token": new_updated,
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": new_updated,
            "data": after,
        }

    @router.post("/manuals/{document_id}/retire", response_model=WebConfigMutationReceipt)
    def retire_manual(
        document_id: str,
        body: ManualLifecycleRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.manuals.retire",
            resource_type="manual",
            resource_id=document_id,
            trace_id=trace_id,
        )
        entry = services.catalog.get_manual_index(tenant_id=body.tenant_id, document_id=document_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="Manual not found")
        before = dict(entry)
        knowledge_role = session.primary_role if session.primary_role in {"end_user", "customer_admin", "operator"} else "operator"
        services.knowledge_service.retire_version(
            tenant_id=body.tenant_id,
            product_id=entry["product_id"],
            document_id=document_id,
            product_version=entry["product_version"],
            locale=entry["locale"],
            actor_id=session.actor_id,
            actor_role=knowledge_role,
            trace_id=trace_id,
            reason=body.reason,
        )
        new_updated = _now()
        after = services.catalog.upsert_manual_index(
            tenant_id=body.tenant_id,
            document_id=document_id,
            product_id=entry["product_id"],
            product_version=entry["product_version"],
            locale=entry["locale"],
            title=entry["title"],
            classification=entry["classification"],
            source_format=entry["source_format"],
            status="retired",
            updated_at=new_updated,
        )
        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=entry["product_id"],
            action="web.manuals.retire",
            resource_type="manual",
            resource_id=document_id,
            outcome="success",
            before_state=before,
            after_state=after,
            metadata={"reason": body.reason},
        )
        return {
            "resource_id": document_id,
            "version_token": new_updated,
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": new_updated,
            "data": after,
        }

    # ---- MCP Gateway Servers, Quotas & Emergency Kill-Switch (007) ----
    @router.get("/mcp/servers")
    def list_mcp_servers(request: Request, tenant_id: str | None = Query(default=None)) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CONFIG_ROLES,
            tenant_id=tenant_id,
            action="web.mcp.list",
            resource_type="mcp_server",
            resource_id=tenant_id or "*",
            trace_id=trace_id,
        )
        scopes = (tenant_id,) if tenant_id else session.tenant_ids
        return {"items": services.catalog.list_mcp_servers(tenant_ids=scopes), "trace_id": trace_id}

    @router.post("/mcp/servers", status_code=201, response_model=WebConfigMutationReceipt)
    def create_mcp_server(body: CreateMcpServerRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.mcp.create",
            resource_type="mcp_server",
            resource_id=body.server_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        created = services.catalog.create_mcp_server(
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            server_id=body.server_id,
            display_name=body.display_name,
            transport_url=body.transport_url,
            rate_limit_rpm=body.rate_limit_rpm,
            enabled=body.enabled,
        )
        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            action="web.mcp.create",
            resource_type="mcp_server",
            resource_id=body.server_id,
            outcome="success",
            after_state=created,
        )
        return {
            "resource_id": body.server_id,
            "version_token": created["version_token"],
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": created["updated_at"],
            "data": created,
        }

    @router.patch("/mcp/servers/{server_id}", response_model=WebConfigMutationReceipt)
    def update_mcp_server(
        server_id: str,
        body: UpdateMcpServerRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.mcp.update",
            resource_type="mcp_server",
            resource_id=server_id,
            trace_id=trace_id,
        )
        try:
            before, after = services.catalog.update_mcp_server(
                tenant_id=body.tenant_id,
                server_id=server_id,
                expected_version_token=body.expected_version_token,
                enabled=body.enabled,
                rate_limit_rpm=body.rate_limit_rpm,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="MCP server not found") from exc

        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=after["product_id"],
            action="web.mcp.update",
            resource_type="mcp_server",
            resource_id=server_id,
            outcome="success",
            before_state=before,
            after_state=after,
        )
        return {
            "resource_id": server_id,
            "version_token": after["version_token"],
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": after["updated_at"],
            "data": after,
        }

    @router.post("/mcp/servers/{server_id}/kill-switch", response_model=WebConfigMutationReceipt)
    def toggle_mcp_kill_switch(
        server_id: str,
        body: McpKillSwitchRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=WRITE_CONFIG_ROLES,
            tenant_id=body.tenant_id,
            action="web.mcp.kill_switch",
            resource_type="mcp_server",
            resource_id=server_id,
            trace_id=trace_id,
        )
        try:
            before, after = services.catalog.update_mcp_server(
                tenant_id=body.tenant_id,
                server_id=server_id,
                expected_version_token=body.expected_version_token,
                kill_switch_active=body.enabled,
                kill_switch_reason=body.reason,
                enabled=(False if body.enabled else True),
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="MCP server not found") from exc

        ev = services.audit_store.emit(
            trace_id=trace_id,
            actor_id=session.actor_id,
            role=session.primary_role,
            tenant_id=body.tenant_id,
            product_id=after["product_id"],
            action="web.mcp.kill_switch",
            resource_type="mcp_server",
            resource_id=server_id,
            outcome="success",
            before_state=before,
            after_state=after,
            metadata={"kill_switch_active": body.enabled, "reason": body.reason},
        )
        return {
            "resource_id": server_id,
            "version_token": after["version_token"],
            "audit_event_id": ev.event_id,
            "trace_id": trace_id,
            "updated_at": after["updated_at"],
            "data": after,
        }

    return router

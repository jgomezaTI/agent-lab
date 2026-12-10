from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
import secrets
import shutil
import subprocess
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, Response

from backend.app.pr_governance.models import (
    DevServerDeploymentRecord,
    DevServerVerificationReport,
    FunctionalProbeCheck,
)
from backend.app.repo_registry.models import EphemeralGitWorkspace, ProductRepositoryRegistration

from ..auth import new_trace_id
from ..container import WebAppServices
from ..schemas import (
    CreateWebChangeRequest,
    WebChangeActionRequest,
    WebConfigMutationReceipt,
    WebDecisionRequest,
    WebPromoteRequest,
)


READ_CHANGE_ROLES = frozenset({"end_user", "auditor", "operator", "customer_admin", "approver", "platform_admin"})
RUN_CHANGE_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})
MERGE_TESTING_ROLES = frozenset({"operator", "customer_admin", "approver", "platform_admin"})
MASTER_APPROVER_ROLES = frozenset({"approver", "platform_admin"})


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _create_sandbox_workspace(
    services: WebAppServices,
    *,
    registration: ProductRepositoryRegistration,
    feature_branch: str,
) -> EphemeralGitWorkspace:
    """Create a local isolated git workspace for offline demo/test execution when remote git isn't reachable."""
    ws_id = f"ws_{secrets.token_hex(6)}"
    ws_dir = services.data_dir / "sandbox_workspaces" / ws_id
    ws_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-b", registration.testing_branch], cwd=ws_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.email", "agentlab@local"], cwd=ws_dir, check=True, capture_output=True)
    subprocess.run(["git", "config", "user.name", "AgentLab"], cwd=ws_dir, check=True, capture_output=True)
    (ws_dir / "README.md").write_text(f"# {registration.product_id}\n", encoding="utf-8")
    subprocess.run(["git", "add", "README.md"], cwd=ws_dir, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", "init"], cwd=ws_dir, check=True, capture_output=True)
    base_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ws_dir, text=True).strip()
    subprocess.run(["git", "checkout", "-b", feature_branch], cwd=ws_dir, check=True, capture_output=True)
    return EphemeralGitWorkspace(
        workspace_id=ws_id,
        tenant_id=registration.tenant_id,
        product_id=registration.product_id,
        repo_id=registration.repo_id,
        workspace_path=str(ws_dir),
        base_branch=registration.testing_branch,
        base_commit_sha=base_sha,
        feature_branch=feature_branch,
        graph_id=f"grp_{ws_id}",
        graph_path=str(ws_dir / "graph.json"),
        scanned_file_count=1,
        status="ready",
        created_at=_now(),
    )


def build_changes_router(services: WebAppServices) -> APIRouter:
    router = APIRouter(prefix="/api/v1")

    def _load_change_and_repo(tenant_id: str, request_id: str) -> tuple[Any, ProductRepositoryRegistration]:
        req = services.repo_store.get_change_request(request_id=request_id, tenant_id=tenant_id)
        if req is None:
            raise HTTPException(status_code=404, detail="Change request not found")
        reg = services.repo_store.get_repository(
            tenant_id=tenant_id,
            product_id=req.product_id,
            repo_id=req.repo_id,
        )
        if reg is None:
            raise HTTPException(status_code=404, detail="Registered repository not found for change request")
        return req, reg

    def _latest_revision(tenant_id: str, request_id: str) -> Any:
        revs = services.code_change_store.list_revisions(request_id=request_id, tenant_id=tenant_id)
        if not revs:
            raise HTTPException(status_code=409, detail="No code change revision exists yet; run the engine first")
        return revs[-1]

    def _latest_deployment(tenant_id: str, revision_id: str) -> DevServerDeploymentRecord | None:
        # Query sqlite directly or via store lookup; SqlitePrGovernanceStore stores deployments by revision_id
        with services.pr_store._connect() as conn:  # noqa: SLF001
            row = conn.execute(
                """
                SELECT deployment_id FROM dev_deployments
                WHERE tenant_id = ? AND revision_id = ?
                ORDER BY executed_at DESC LIMIT 1
                """,
                (tenant_id, revision_id),
            ).fetchone()
        if row is None:
            return None
        return services.pr_store.get_deployment(deployment_id=str(row["deployment_id"]), tenant_id=tenant_id)

    def _enrich_change(req: Any) -> dict[str, Any]:
        revs = services.code_change_store.list_revisions(request_id=req.request_id, tenant_id=req.tenant_id)
        prs = services.pr_store.list_pull_requests(tenant_id=req.tenant_id, request_id=req.request_id)
        latest_rev = revs[-1] if revs else None
        latest_dep = _latest_deployment(req.tenant_id, latest_rev.revision_id) if latest_rev else None
        latest_ver = (
            services.pr_store.get_latest_verification(revision_id=latest_rev.revision_id, tenant_id=req.tenant_id)
            if latest_rev
            else None
        )
        latest_front = (
            services.pr_store.get_latest_front_review(revision_id=latest_rev.revision_id, tenant_id=req.tenant_id)
            if latest_rev
            else None
        )
        decisions: list[dict[str, Any]] = []
        for pr in prs:
            for dec in services.pr_store.list_promotion_decisions(pr_record_id=pr.pr_record_id, tenant_id=req.tenant_id):
                decisions.append(dec.to_dict())

        return {
            "change_request": req.to_dict(),
            "revisions": [r.to_dict() for r in revs],
            "latest_deployment": latest_dep.to_dict() if latest_dep else None,
            "latest_verification": latest_ver.to_dict() if latest_ver else None,
            "latest_front_review": latest_front.to_dict() if latest_front else None,
            "pull_requests": [p.to_dict() for p in prs],
            "promotion_decisions": decisions,
        }

    # ---- List & Create Change Requests ----
    @router.get("/changes")
    def list_changes(
        request: Request,
        tenant_id: str | None = Query(default=None),
        product_id: str | None = Query(default=None),
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CHANGE_ROLES,
            tenant_id=tenant_id,
            action="web.changes.list",
            resource_type="change_request",
            resource_id=product_id or "*",
            product_id=product_id or "web_console",
            trace_id=trace_id,
        )
        tenants = [tenant_id] if tenant_id else [t for t in session.tenant_ids if t != "*"]
        items: list[dict[str, Any]] = []
        for tid in tenants:
            for req in services.repo_store.list_change_requests(tenant_id=tid, product_id=product_id):
                if session.primary_role == "end_user" and req.requested_by != session.actor_id:
                    continue
                items.append(_enrich_change(req))
        return {"items": items, "trace_id": trace_id}

    @router.post("/changes", status_code=201, response_model=WebConfigMutationReceipt)
    def create_change(body: CreateWebChangeRequest, request: Request) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.create",
            resource_type="change_request",
            resource_id=body.product_id,
            product_id=body.product_id,
            trace_id=trace_id,
        )
        repo_id = body.repo_id
        if not repo_id:
            repos = services.repo_store.list_repositories(tenant_id=body.tenant_id, product_id=body.product_id)
            if not repos:
                raise HTTPException(status_code=400, detail="No registered repository found for product")
            repo_id = repos[0].repo_id
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        req = services.change_requests.create_change_request(
            actor,
            tenant_id=body.tenant_id,
            product_id=body.product_id,
            repo_id=repo_id,
            source_channel="web_console",
            summary=body.message[:140],
            description=body.message,
            routing_rationale="Created directly from AgentLab Web Console",
            external_ticket_ref=body.external_ticket_ref,
        )
        events = services.audit_store.query_events(trace_id=trace_id, limit=50)
        audit_id = events[-1].event_id if events else f"aud_{secrets.token_hex(8)}"
        return {
            "resource_id": req.request_id,
            "version_token": req.version_token,
            "audit_event_id": audit_id,
            "trace_id": trace_id,
            "updated_at": req.updated_at,
            "data": _enrich_change(req),
        }

    @router.get("/changes/{request_id}")
    def get_change_detail(
        request_id: str,
        request: Request,
        tenant_id: str = Query(..., min_length=1),
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CHANGE_ROLES,
            tenant_id=tenant_id,
            action="web.changes.get",
            resource_type="change_request",
            resource_id=request_id,
            trace_id=trace_id,
        )
        req = services.repo_store.get_change_request(request_id=request_id, tenant_id=tenant_id)
        if req is None:
            raise HTTPException(status_code=404, detail="Change request not found")
        if session.primary_role == "end_user" and req.requested_by != session.actor_id:
            raise HTTPException(status_code=403, detail="Access denied to another user's change request")
        return {"detail": _enrich_change(req), "trace_id": trace_id}

    # ---- Run CodeChangeEngine (010) ----
    @router.post("/changes/{request_id}/run")
    def run_change_engine(
        request_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.run",
            resource_type="change_request",
            resource_id=request_id,
            trace_id=trace_id,
        )
        req, reg = _load_change_and_repo(body.tenant_id, request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        profile = services.verification_profile_for(reg)
        ws: EphemeralGitWorkspace | None = None
        sandbox_created = False
        try:
            try:
                ws = services.workspace_manager.prepare_workspace(
                    actor,
                    registration=reg,
                    feature_branch=req.suggested_feature_branch,
                    base_branch=reg.testing_branch,
                )
            except Exception:
                if services.config.production_mode or services.config.live_adapters:
                    raise
                ws = _create_sandbox_workspace(
                    services,
                    registration=reg,
                    feature_branch=req.suggested_feature_branch,
                )
                sandbox_created = True
            revision = services.code_change_engine.run(
                actor,
                change_request=req,
                registration=reg,
                workspace=ws,
                profile=profile,
            )
            return {"revision": revision.to_dict(), "trace_id": trace_id}
        finally:
            if ws is not None:
                if sandbox_created:
                    shutil.rmtree(ws.workspace_path, ignore_errors=True)
                else:
                    services.workspace_manager.cleanup_workspace(actor, ws)

    # ---- Dev Server /gitPull Deployment & Verification (011) ----
    @router.post("/changes/{request_id}/dev-deploy")
    def deploy_to_dev(
        request_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.dev_deploy",
            resource_type="dev_deployment",
            resource_id=request_id,
            trace_id=trace_id,
        )
        _req, reg = _load_change_and_repo(body.tenant_id, request_id)
        rev = _latest_revision(body.tenant_id, request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        dep = services.dev_deploy_service.deploy_feature_branch(
            actor,
            registration=reg,
            revision=rev,
        )
        return {"deployment": dep.to_dict(), "trace_id": trace_id}

    @router.post("/changes/{request_id}/dev-deploy/{deployment_id}/confirm")
    def confirm_manual_dev_deploy(
        request_id: str,
        deployment_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.dev_deploy_confirm",
            resource_type="dev_deployment",
            resource_id=deployment_id,
            trace_id=trace_id,
        )
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        dep = services.dev_deploy_service.confirm_manual_deployment(
            actor,
            deployment_id=deployment_id,
            tenant_id=body.tenant_id,
        )
        return {"deployment": dep.to_dict(), "trace_id": trace_id}

    @router.post("/changes/{request_id}/dev-verify")
    def verify_on_dev(
        request_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.dev_verify",
            resource_type="dev_verification",
            resource_id=request_id,
            trace_id=trace_id,
        )
        _req, _reg = _load_change_and_repo(body.tenant_id, request_id)
        rev = _latest_revision(body.tenant_id, request_id)
        dep = _latest_deployment(body.tenant_id, rev.revision_id)
        if dep is None:
            raise HTTPException(status_code=409, detail="Deploy feature branch to dev server before verifying")
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        if not (services.config.production_mode or services.config.live_adapters):
            report = DevServerVerificationReport(
                verification_id=f"dver_{secrets.token_hex(6)}",
                deployment_id=dep.deployment_id,
                request_id=rev.request_id,
                revision_id=rev.revision_id,
                trace_id=trace_id,
                dev_server_base_url=dep.dev_server_base_url,
                checks=(
                    FunctionalProbeCheck(
                        name="dev_home_probe",
                        path="/",
                        http_status=200,
                        passed=True,
                        detail="200 OK (offline simulated probe)",
                    ),
                ),
                status="passed",
                executed_at=_now(),
            )
            services.pr_store.save_verification(report, tenant_id=body.tenant_id)
            services.audit_store.emit(
                trace_id=trace_id,
                actor_id=session.actor_id,
                role=session.primary_role,
                tenant_id=body.tenant_id,
                product_id=dep.product_id,
                action="dev_server.verify",
                resource_type="dev_verification",
                resource_id=report.verification_id,
                outcome="passed",
                metadata={"deployment_id": dep.deployment_id},
            )
        else:
            report = services.dev_verifier.run_probes(
                actor,
                deployment=dep,
                probe_specs=[{"name": "root_health", "method": "GET", "path": "/", "expected_status": 200}],
            )
        return {"verification": report.to_dict(), "trace_id": trace_id}

    # ---- Conditional FrontReviewer & Redacted Screenshots (011) ----
    @router.post("/changes/{request_id}/front-review")
    def run_front_review(
        request_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.changes.front_review",
            resource_type="front_review",
            resource_id=request_id,
            trace_id=trace_id,
        )
        req, reg = _load_change_and_repo(body.tenant_id, request_id)
        rev = _latest_revision(body.tenant_id, request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        report = services.front_reviewer.review(
            actor,
            registration=reg,
            revision=rev,
            change_summary=req.summary,
        )
        return {"front_review": report.to_dict(), "trace_id": trace_id}

    @router.get("/front-reviews/{front_review_id}/screenshots/{idx}")
    def get_front_review_screenshot(
        front_review_id: str,
        idx: int,
        request: Request,
        tenant_id: str = Query(..., min_length=1),
    ) -> Response:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=READ_CHANGE_ROLES,
            tenant_id=tenant_id,
            action="web.front_review.screenshot",
            resource_type="front_review",
            resource_id=f"{front_review_id}:{idx}",
            trace_id=trace_id,
        )
        report = services.pr_store.get_front_review(front_review_id=front_review_id, tenant_id=tenant_id)
        if report is None:
            raise HTTPException(status_code=404, detail="FrontReview report not found")
        if idx < 0 or idx >= len(report.screenshot_artifacts):
            raise HTTPException(status_code=404, detail="Screenshot index out of range")
        artifact = report.screenshot_artifacts[idx]
        raw_path = artifact.artifact_path if hasattr(artifact, "artifact_path") else str(artifact)
        artifact_path = Path(raw_path).resolve()
        root_dir = services.front_artifacts_dir.resolve()
        if not str(artifact_path).startswith(str(root_dir)) or not artifact_path.exists():
            raise HTTPException(status_code=404, detail="Screenshot artifact missing")
        return Response(content=artifact_path.read_bytes(), media_type="image/png")

    # ---- PR Governance & 4-Eyes Anti-TOCTOU Master Promotion + Rollback (011) ----
    @router.post("/changes/{request_id}/open-pr", status_code=201)
    def open_testing_pr(
        request_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=RUN_CHANGE_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.open_testing",
            resource_type="pull_request",
            resource_id=request_id,
            trace_id=trace_id,
        )
        req, reg = _load_change_and_repo(body.tenant_id, request_id)
        rev = _latest_revision(body.tenant_id, request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        pr = services.pr_governance.publish_feature_pr(
            actor,
            registration=reg,
            change_request=req,
            revision=rev,
            workspace_path=services.data_dir,
            require_dev_verification=bool(reg.dev_server_base_url),
        )
        return {"pull_request": pr.to_dict(), "trace_id": trace_id}

    @router.post("/pull-requests/{pr_record_id}/merge-testing")
    def merge_testing_pr(
        pr_record_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=MERGE_TESTING_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.merge_testing",
            resource_type="pull_request",
            resource_id=pr_record_id,
            trace_id=trace_id,
        )
        pr = services.pr_store.get_pull_request(pr_record_id=pr_record_id, tenant_id=body.tenant_id)
        if pr is None:
            raise HTTPException(status_code=404, detail="PullRequest record not found")
        req, reg = _load_change_and_repo(body.tenant_id, pr.request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        merged = services.pr_governance.merge_testing_pr(
            actor,
            registration=reg,
            change_request=req,
            pr_record=pr,
            expected_head_sha=pr.head_sha,
        )
        return {"pull_request": merged.to_dict(), "trace_id": trace_id}

    @router.post("/pull-requests/{pr_record_id}/open-promotion", status_code=201)
    def open_promotion_pr(
        pr_record_id: str,
        body: WebChangeActionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=MERGE_TESTING_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.open_promotion",
            resource_type="pull_request",
            resource_id=pr_record_id,
            trace_id=trace_id,
        )
        pr = services.pr_store.get_pull_request(pr_record_id=pr_record_id, tenant_id=body.tenant_id)
        if pr is None:
            raise HTTPException(status_code=404, detail="PullRequest record not found")
        req, reg = _load_change_and_repo(body.tenant_id, pr.request_id)
        rev = services.code_change_store.get_revision(revision_id=pr.revision_id, tenant_id=body.tenant_id)
        if rev is None:
            raise HTTPException(status_code=404, detail="Revision not found for PullRequest")
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        promo = services.pr_governance.open_promotion_pr(
            actor,
            registration=reg,
            change_request=req,
            revision=rev,
        )
        return {"pull_request": promo.to_dict(), "trace_id": trace_id}

    @router.post("/pull-requests/{pr_record_id}/promote")
    def promote_to_master(
        pr_record_id: str,
        body: WebPromoteRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=MASTER_APPROVER_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.promote_master",
            resource_type="pull_request",
            resource_id=pr_record_id,
            trace_id=trace_id,
        )
        pr = services.pr_store.get_pull_request(pr_record_id=pr_record_id, tenant_id=body.tenant_id)
        if pr is None:
            raise HTTPException(status_code=404, detail="PullRequest record not found")
        req, reg = _load_change_and_repo(body.tenant_id, pr.request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        decision, promoted = services.promotion_gate.approve_and_promote(
            actor,
            registration=reg,
            change_request=req,
            pr_record=pr,
            expected_head_sha=body.expected_head_sha,
            rationale=body.rationale,
            author_id=req.requested_by,
        )
        return {
            "decision": decision.to_dict(),
            "pull_request": promoted.to_dict(),
            "trace_id": trace_id,
        }

    @router.post("/pull-requests/{pr_record_id}/reject")
    def reject_promotion(
        pr_record_id: str,
        body: WebDecisionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=MASTER_APPROVER_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.reject_master",
            resource_type="pull_request",
            resource_id=pr_record_id,
            trace_id=trace_id,
        )
        pr = services.pr_store.get_pull_request(pr_record_id=pr_record_id, tenant_id=body.tenant_id)
        if pr is None:
            raise HTTPException(status_code=404, detail="PullRequest record not found")
        req, reg = _load_change_and_repo(body.tenant_id, pr.request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        decision, updated = services.promotion_gate.reject_promotion(
            actor,
            registration=reg,
            change_request=req,
            pr_record=pr,
            rationale=body.rationale,
            author_id=req.requested_by,
        )
        return {
            "decision": decision.to_dict(),
            "pull_request": updated.to_dict(),
            "trace_id": trace_id,
        }

    @router.post("/pull-requests/{pr_record_id}/rollback", status_code=201)
    def rollback_master_pr(
        pr_record_id: str,
        body: WebDecisionRequest,
        request: Request,
    ) -> dict[str, Any]:
        trace_id = new_trace_id(request)
        session = services.sessions.resolve_request_session(request, trace_id=trace_id)
        services.sessions.enforce_rbac(
            session,
            allowed_roles=MASTER_APPROVER_ROLES,
            tenant_id=body.tenant_id,
            action="web.pr.rollback_master",
            resource_type="pull_request",
            resource_id=pr_record_id,
            trace_id=trace_id,
        )
        pr = services.pr_store.get_pull_request(pr_record_id=pr_record_id, tenant_id=body.tenant_id)
        if pr is None:
            raise HTTPException(status_code=404, detail="PullRequest record not found")
        req, reg = _load_change_and_repo(body.tenant_id, pr.request_id)
        actor = session.to_repo_actor(tenant_id=body.tenant_id, trace_id=trace_id)
        rb = services.pr_governance.create_rollback_pr(
            actor,
            registration=reg,
            change_request=req,
            original_pr=pr,
            reason=body.rationale,
        )
        return {"rollback": rb.to_dict(), "trace_id": trace_id}

    return router

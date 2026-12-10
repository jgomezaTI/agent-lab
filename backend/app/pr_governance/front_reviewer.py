from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from pathlib import Path
import secrets
from typing import Iterable, Protocol

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change.models import CodeChangeRevision
from backend.app.repo_registry.models import ProductRepositoryRegistration, RepoActorContext
from backend.app.repo_registry.path_policy import _glob_matches

from .dev_server import DEPLOY_ALLOWED_ROLES, validate_dev_server_egress
from .models import (
    FrontendCaptureArtifact,
    FrontReviewReport,
    PrPermissionError,
)
from .store import SqlitePrGovernanceStore


@dataclass(frozen=True)
class FrontendCaptureResult:
    """Raw output returned by FrontendCapturePort for a single route + viewport."""

    route: str
    viewport: str
    ok: bool
    console_errors: tuple[str, ...] = ()
    failed_network_requests: tuple[str, ...] = ()
    dom_findings: tuple[str, ...] = ()
    screenshot_bytes: bytes = b""
    error_message: str | None = None


class FrontendCapturePort(Protocol):
    """Port capturing screenshots, JS console errors, HTTP 4xx/5xx requests, and DOM sanity on the dev server."""

    def capture(
        self,
        *,
        base_url: str,
        route: str,
        viewport: str,
        auth_secret_ref: str | None = None,
        tenant_id: str | None = None,
    ) -> FrontendCaptureResult:
        ...


class FrontVisionReviewerPort(Protocol):
    """Optional multimodal LLM reviewer evaluating captured screenshots against the user's change request."""

    def evaluate_visuals(
        self,
        *,
        change_summary: str,
        captures: tuple[FrontendCaptureResult, ...],
        artifacts: tuple[FrontendCaptureArtifact, ...],
    ) -> tuple[str, tuple[str, ...], str, float]:
        """Return `(verdict: approved|changes_requested|failed, layout_findings, summary, cost_usd)`."""
        ...


class PlaywrightFrontendCaptureAdapter:
    """Optional live Playwright adapter when `playwright` is installed in runtime environment."""

    def capture(
        self,
        *,
        base_url: str,
        route: str,
        viewport: str,
        auth_secret_ref: str | None = None,
        tenant_id: str | None = None,
    ) -> FrontendCaptureResult:
        try:
            from playwright.sync_api import sync_playwright  # type: ignore[import-not-found]
        except ImportError:
            return FrontendCaptureResult(
                route=route,
                viewport=viewport,
                ok=False,
                error_message="playwright package is not installed in this environment",
            )

        width, height = (390, 844) if viewport == "mobile" else (1280, 800)
        console_errors: list[str] = []
        failed_net: list[str] = []
        target_url = f"{base_url.rstrip('/')}{route}"
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                page = browser.new_page(viewport={"width": width, "height": height})
                page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
                page.on("pageerror", lambda err: console_errors.append(str(err)))
                page.on(
                    "response",
                    lambda resp: failed_net.append(f"HTTP {resp.status} {resp.url}") if resp.status >= 400 else None,
                )
                page.goto(target_url, wait_until="networkidle", timeout=25_000)
                overflow = page.evaluate("document.documentElement.scrollWidth > document.documentElement.clientWidth")
                dom_findings = ("Horizontal layout overflow detected",) if overflow else ()
                shot = page.screenshot(full_page=True)
                browser.close()
                return FrontendCaptureResult(
                    route=route,
                    viewport=viewport,
                    ok=True,
                    console_errors=tuple(console_errors),
                    failed_network_requests=tuple(failed_net),
                    dom_findings=dom_findings,
                    screenshot_bytes=shot,
                )
        except Exception as exc:
            return FrontendCaptureResult(
                route=route,
                viewport=viewport,
                ok=False,
                error_message=redact_text(str(exc)),
            )


class FrontReviewerAgent:
    """Conditional visual & frontend reviewer running against the product's development server (FR-004, SC-003).

    Activates automatically when changed files match `frontend_file_globs` (or `force_review=True`);
    cleanly emits `skipped_not_applicable` on backend-only changes.
    """

    def __init__(
        self,
        *,
        store: SqlitePrGovernanceStore,
        audit_store: SqliteStructuredAuditStore,
        capture_port: FrontendCapturePort,
        artifact_root: str | Path,
        vision_reviewer: FrontVisionReviewerPort | None = None,
        production_mode: bool = True,
    ) -> None:
        self.store = store
        self.audit_store = audit_store
        self.capture_port = capture_port
        self.artifact_root = Path(artifact_root)
        self.artifact_root.mkdir(parents=True, exist_ok=True)
        self.vision_reviewer = vision_reviewer
        self.production_mode = production_mode

    @staticmethod
    def match_frontend_files(
        changed_files: Iterable[str],
        frontend_file_globs: Iterable[str],
    ) -> tuple[str, ...]:
        globs = tuple(frontend_file_globs)
        matched = [
            f
            for f in changed_files
            if any(_glob_matches(f, pat) for pat in globs)
        ]
        return tuple(sorted(set(matched)))

    def review(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        revision: CodeChangeRevision,
        change_summary: str,
        force_review: bool = False,
        routes_override: tuple[str, ...] = (),
        viewports: tuple[str, ...] = ("desktop",),
    ) -> FrontReviewReport:
        if (
            actor.role not in DEPLOY_ALLOWED_ROLES
            or actor.tenant_id != registration.tenant_id
            or revision.tenant_id != registration.tenant_id
        ):
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=registration.product_id,
                action="front_reviewer.run",
                resource_type="front_review",
                resource_id=revision.revision_id,
                outcome="denied",
            )
            raise PrPermissionError("FrontReviewer execution denied by RBAC or tenant isolation")

        front_cfg = registration.frontend_review_config
        matched_files = self.match_frontend_files(revision.changed_files, front_cfg.frontend_file_globs)
        review_id = f"frv_{secrets.token_hex(8)}"
        now = datetime.now(timezone.utc).isoformat()

        if not force_review and (not front_cfg.enabled or not matched_files):
            report = FrontReviewReport(
                front_review_id=review_id,
                request_id=revision.request_id,
                revision_id=revision.revision_id,
                trace_id=actor.trace_id,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                status="skipped_not_applicable",
                vision_mode="not_applicable",
                matched_frontend_files=(),
                routes_checked=(),
                console_errors=(),
                failed_network_requests=(),
                layout_findings=(),
                screenshot_artifacts=(),
                summary="Backend-only change (no frontend files modified); FrontReviewer skipped",
                cost_usd=0.0,
                executed_at=now,
            )
            self.store.save_front_review(report)
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="front_reviewer.run",
                resource_type="front_review",
                resource_id=review_id,
                outcome="allowed",
                after_state=report.to_dict(),
            )
            return report

        if not registration.dev_server_base_url:
            report = FrontReviewReport(
                front_review_id=review_id,
                request_id=revision.request_id,
                revision_id=revision.revision_id,
                trace_id=actor.trace_id,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                status="capture_error",
                vision_mode="dom_only_fallback" if self.vision_reviewer is None else "multimodal_llm",
                matched_frontend_files=matched_files,
                routes_checked=(),
                console_errors=(),
                failed_network_requests=(),
                layout_findings=("dev_server_base_url not configured for FrontReviewer",),
                screenshot_artifacts=(),
                summary="Cannot run FrontReviewer without dev_server_base_url",
                cost_usd=0.0,
                executed_at=now,
            )
            self.store.save_front_review(report)
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="front_reviewer.run",
                resource_type="front_review",
                resource_id=review_id,
                outcome="failed",
                after_state=report.to_dict(),
            )
            return report

        base_url = validate_dev_server_egress(
            registration.dev_server_base_url,
            production_mode=self.production_mode,
        )
        routes = routes_override or front_cfg.review_routes or ("/",)

        captures: list[FrontendCaptureResult] = []
        artifacts: list[FrontendCaptureArtifact] = []
        console_errors: list[str] = []
        failed_net: list[str] = []
        layout_findings: list[str] = []
        capture_failed = False

        trace_dir = self.artifact_root / actor.trace_id
        trace_dir.mkdir(parents=True, exist_ok=True)

        for idx, route in enumerate(routes):
            for vp in viewports:
                cap = self.capture_port.capture(
                    base_url=base_url,
                    route=route,
                    viewport=vp,
                    auth_secret_ref=registration.dev_auth_secret_ref,
                    tenant_id=registration.tenant_id,
                )
                captures.append(cap)
                if not cap.ok:
                    capture_failed = True
                    layout_findings.append(redact_text(cap.error_message or f"capture failed on {route} ({vp})"))
                    continue
                console_errors.extend(redact_text(e) for e in cap.console_errors)
                failed_net.extend(redact_text(n) for n in cap.failed_network_requests)
                layout_findings.extend(redact_text(d) for d in cap.dom_findings)

                if cap.screenshot_bytes:
                    sha = hashlib.sha256(cap.screenshot_bytes).hexdigest()
                    shot_path = trace_dir / f"{review_id}_{idx}_{vp}.png"
                    shot_path.write_bytes(cap.screenshot_bytes)
                    artifacts.append(
                        FrontendCaptureArtifact(
                            route=route,
                            viewport=vp,
                            artifact_path=str(shot_path),
                            sha256=sha,
                        )
                    )

        cost_usd = 0.0
        if capture_failed:
            status = "capture_error"
            vision_mode = "multimodal_llm" if self.vision_reviewer is not None else "dom_only_fallback"
            summary = "Frontend capture failed (timeout or login error); fail-closed"
        elif self.vision_reviewer is not None:
            vision_mode = "multimodal_llm"
            v_verdict, v_findings, v_summary, cost_usd = self.vision_reviewer.evaluate_visuals(
                change_summary=redact_text(change_summary),
                captures=tuple(captures),
                artifacts=tuple(artifacts),
            )
            layout_findings.extend(redact_text(f) for f in v_findings)
            if console_errors or failed_net:
                status = "failed"
                summary = f"Frontend runtime errors detected (console={len(console_errors)}, network={len(failed_net)})"
            elif v_verdict in {"approved", "changes_requested", "failed"}:
                status = v_verdict
                summary = redact_text(v_summary)
            else:
                status = "changes_requested"
                summary = "Unrecognized visual verdict; fail-closed"
        else:
            vision_mode = "dom_only_fallback"
            if console_errors or failed_net:
                status = "failed"
                summary = f"DOM-only fallback blocked due to JS console ({len(console_errors)}) or HTTP 4xx/5xx ({len(failed_net)}) errors"
            elif layout_findings:
                status = "changes_requested"
                summary = f"DOM-only fallback found {len(layout_findings)} layout issue(s)"
            else:
                status = "approved"
                summary = "DOM-only fallback passed (0 JS errors, 0 failed network assets); screenshots attached for human verification"

        report = FrontReviewReport(
            front_review_id=review_id,
            request_id=revision.request_id,
            revision_id=revision.revision_id,
            trace_id=actor.trace_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            status=status,
            vision_mode=vision_mode,
            matched_frontend_files=matched_files,
            routes_checked=tuple(routes),
            console_errors=tuple(console_errors),
            failed_network_requests=tuple(failed_net),
            layout_findings=tuple(layout_findings),
            screenshot_artifacts=tuple(artifacts),
            summary=summary,
            cost_usd=cost_usd,
            executed_at=now,
        )
        self.store.save_front_review(report)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="front_reviewer.run",
            resource_type="front_review",
            resource_id=review_id,
            outcome="allowed" if status == "approved" else "failed",
            after_state=report.to_dict(),
        )
        return report

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import ipaddress
import json
import secrets
from typing import Iterable, Protocol
import urllib.error
import urllib.parse
import urllib.request

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change.models import CodeChangeRevision
from backend.app.connectors.ports import SecretProviderPort
from backend.app.connectors.secrets import resolve_secret_for_tenant
from backend.app.connectors.ssrf_guard import _is_forbidden_ip
from backend.app.repo_registry.models import ProductRepositoryRegistration, RepoActorContext
from backend.app.repo_registry.path_policy import validate_feature_branch_name

from .models import (
    DevServerDeploymentRecord,
    DevServerEgressError,
    DevServerVerificationReport,
    FunctionalProbeCheck,
    PrGovernanceError,
    PrPermissionError,
)
from .store import SqlitePrGovernanceStore

DEPLOY_ALLOWED_ROLES = frozenset({"operator", "customer_admin", "platform_admin", "approver"})


def validate_dev_server_egress(
    url: str,
    *,
    production_mode: bool = True,
    allowed_hosts: Iterable[str] = (),
) -> str:
    """Validate development-server URL against SSRF, private/metadata IPs, and HTTPS policy."""
    clean = str(url).strip().rstrip("/")
    parsed = urllib.parse.urlsplit(clean)
    scheme = parsed.scheme.lower()
    if scheme not in {"http", "https"} or not parsed.hostname:
        raise DevServerEgressError(f"invalid development server URL: {url!r}")
    if parsed.username is not None or parsed.password is not None:
        raise DevServerEgressError("embedded credentials in development server URL are forbidden")
    if production_mode and scheme != "https":
        raise DevServerEgressError("production_mode requires HTTPS for development server endpoints")

    host = parsed.hostname.lower()
    is_ip = False
    try:
        ipaddress.ip_address(host)
        is_ip = True
    except ValueError:
        is_ip = False

    # Cloud metadata IP 169.254.169.254 is ALWAYS forbidden even in non-production mode
    if is_ip and host == "169.254.169.254":
        raise DevServerEgressError("cloud metadata endpoint access is strictly forbidden")
    if production_mode:
        if is_ip and _is_forbidden_ip(host):
            raise DevServerEgressError(f"private/loopback/link-local IP forbidden by SSRF policy: {host}")
        if not is_ip and host in {"localhost", "localhost.localdomain"}:
            raise DevServerEgressError("localhost development server target forbidden in production_mode")

    allowlist = {h.lower().strip() for h in allowed_hosts if h.strip()}
    if allowlist and host not in allowlist:
        raise DevServerEgressError(f"host '{host}' is not in product development server allowlist")
    return clean


class DevServerGitPullPort(Protocol):
    """Port triggering `/gitPull` on the product development server (`demo.<product>.grupomasconsultores.cl/gitPull`)."""

    def trigger_git_pull(
        self,
        *,
        git_pull_url: str,
        feature_branch: str,
        auth_token: str | None = None,
        timeout_seconds: float = 20.0,
    ) -> tuple[bool, str | None, str]:
        """Return `(ok, deployed_commit_sha_or_none, redacted_details)`."""
        ...


class HttpDevServerGitPullAdapter:
    """Stdlib HTTP POST adapter invoking `/gitPull` with Vault-managed Bearer token."""

    def trigger_git_pull(
        self,
        *,
        git_pull_url: str,
        feature_branch: str,
        auth_token: str | None = None,
        timeout_seconds: float = 20.0,
    ) -> tuple[bool, str | None, str]:
        payload = json.dumps({"branch": feature_branch}).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if auth_token:
            headers["Authorization"] = f"Bearer {auth_token}"
        req = urllib.request.Request(git_pull_url, data=payload, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
                raw = resp.read().decode("utf-8", errors="replace").strip()
                commit_sha: str | None = None
                try:
                    parsed = json.loads(raw) if raw else {}
                    if isinstance(parsed, dict) and parsed.get("commit_sha"):
                        commit_sha = str(parsed["commit_sha"])
                except json.JSONDecodeError:
                    pass
                safe = redact_text(raw.replace(auth_token or "", "[REDACTED]"))[:500]
                return 200 <= resp.status < 300, commit_sha, safe or f"HTTP {resp.status}"
        except urllib.error.HTTPError as exc:
            return False, None, f"dev /gitPull rejected request (HTTP {exc.code})"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            safe = redact_text(str(exc).replace(auth_token or "", "[REDACTED]"))
            return False, None, f"dev /gitPull unreachable: {safe}"


class DevServerDeploymentService:
    """Loads a pushed feature branch directly onto `demo.<producto>.grupomasconsultores.cl/gitPull` (FR-002)."""

    def __init__(
        self,
        *,
        store: SqlitePrGovernanceStore,
        audit_store: SqliteStructuredAuditStore,
        secret_provider: SecretProviderPort,
        git_pull_adapter: DevServerGitPullPort | None = None,
        production_mode: bool = True,
    ) -> None:
        self.store = store
        self.audit_store = audit_store
        self.secret_provider = secret_provider
        self.git_pull_adapter = git_pull_adapter or HttpDevServerGitPullAdapter()
        self.production_mode = production_mode

    def _authorize(self, actor: RepoActorContext, *, tenant_id: str, product_id: str, resource_id: str) -> None:
        if actor.role not in DEPLOY_ALLOWED_ROLES or actor.tenant_id != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action="dev_server.git_pull",
                resource_type="dev_deployment",
                resource_id=resource_id,
                outcome="denied",
            )
            raise PrPermissionError("dev-server deployment denied by RBAC or tenant isolation")

    def deploy_feature_branch(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        revision: CodeChangeRevision,
        mode_override: str | None = None,
    ) -> DevServerDeploymentRecord:
        self._authorize(actor, tenant_id=registration.tenant_id, product_id=registration.product_id, resource_id=revision.revision_id)
        if revision.tenant_id != registration.tenant_id:
            raise PrPermissionError("cross-tenant revision deployment denied")
        if revision.status != "ready_for_pr":
            raise PrGovernanceError(f"cannot deploy revision in status '{revision.status}'; expected 'ready_for_pr'")
        if not registration.dev_server_base_url:
            raise PrGovernanceError(f"repository '{registration.repo_id}' has no dev_server_base_url configured")

        clean_branch = validate_feature_branch_name(
            revision.feature_branch,
            protected_branches=registration.protected_branches,
        )
        base_url = validate_dev_server_egress(
            registration.dev_server_base_url,
            production_mode=self.production_mode,
        )
        git_pull_url = f"{base_url}{registration.dev_git_pull_path}"
        mode = mode_override or registration.dev_git_pull_mode
        deployment_id = f"dep_{secrets.token_hex(8)}"
        now = datetime.now(timezone.utc).isoformat()

        if mode == "manual_assisted":
            rec = DevServerDeploymentRecord(
                deployment_id=deployment_id,
                request_id=revision.request_id,
                revision_id=revision.revision_id,
                trace_id=actor.trace_id,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                repo_id=registration.repo_id,
                dev_server_base_url=base_url,
                git_pull_url=git_pull_url,
                feature_branch=clean_branch,
                mode="manual_assisted",
                deployed_commit_sha=None,
                status="awaiting_manual_pull",
                confirmed_by=None,
                redacted_details=f"Select branch '{clean_branch}' at {git_pull_url} and confirm deployment",
                executed_at=now,
            )
            self.store.save_deployment(rec)
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="dev_server.git_pull_requested",
                resource_type="dev_deployment",
                resource_id=deployment_id,
                outcome="allowed",
                after_state=rec.to_dict(),
            )
            return rec

        # auto_http mode
        auth_token: str | None = None
        if registration.dev_auth_secret_ref:
            auth_token = resolve_secret_for_tenant(
                self.secret_provider,
                registration.dev_auth_secret_ref,
                tenant_id=registration.tenant_id,
            )
        ok, commit_sha, details = self.git_pull_adapter.trigger_git_pull(
            git_pull_url=git_pull_url,
            feature_branch=clean_branch,
            auth_token=auth_token,
        )
        rec = DevServerDeploymentRecord(
            deployment_id=deployment_id,
            request_id=revision.request_id,
            revision_id=revision.revision_id,
            trace_id=actor.trace_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            repo_id=registration.repo_id,
            dev_server_base_url=base_url,
            git_pull_url=git_pull_url,
            feature_branch=clean_branch,
            mode="auto_http",
            deployed_commit_sha=commit_sha,
            status="deployed" if ok else "failed",
            confirmed_by=actor.actor_id if ok else None,
            redacted_details=redact_text(details),
            executed_at=now,
        )
        self.store.save_deployment(rec)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="dev_server.git_pull",
            resource_type="dev_deployment",
            resource_id=deployment_id,
            outcome="allowed" if ok else "failed",
            after_state=rec.to_dict(),
        )
        return rec

    def confirm_manual_deployment(
        self,
        actor: RepoActorContext,
        *,
        deployment_id: str,
        tenant_id: str,
        deployed_commit_sha: str | None = None,
    ) -> DevServerDeploymentRecord:
        existing = self.store.get_deployment(deployment_id=deployment_id, tenant_id=tenant_id)
        if existing is None:
            raise PrGovernanceError(f"deployment '{deployment_id}' not found")
        self._authorize(actor, tenant_id=tenant_id, product_id=existing.product_id, resource_id=deployment_id)
        updated = replace(
            existing,
            status="deployed",
            deployed_commit_sha=deployed_commit_sha,
            confirmed_by=actor.actor_id,
            redacted_details=f"Manual /gitPull confirmed by {actor.actor_id}",
            executed_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_deployment(updated)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=existing.product_id,
            action="dev_server.git_pull_confirmed",
            resource_type="dev_deployment",
            resource_id=deployment_id,
            outcome="allowed",
            before_state=existing.to_dict(),
            after_state=updated.to_dict(),
        )
        return updated


class DevServerVerifier:
    """Executes non-destructive read-only HTTP/API/wsfunction probes against the development server (FR-003)."""

    def __init__(
        self,
        *,
        store: SqlitePrGovernanceStore,
        audit_store: SqliteStructuredAuditStore,
        production_mode: bool = True,
        timeout_seconds: float = 10.0,
    ) -> None:
        self.store = store
        self.audit_store = audit_store
        self.production_mode = production_mode
        self.timeout_seconds = float(timeout_seconds)

    def run_probes(
        self,
        actor: RepoActorContext,
        *,
        deployment: DevServerDeploymentRecord,
        probe_specs: Iterable[dict],
        auth_token: str | None = None,
    ) -> DevServerVerificationReport:
        if actor.role not in DEPLOY_ALLOWED_ROLES or actor.tenant_id != deployment.tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=deployment.product_id,
                action="dev_server.verify",
                resource_type="dev_verification",
                resource_id=deployment.deployment_id,
                outcome="denied",
            )
            raise PrPermissionError("dev-server verification denied by RBAC or tenant isolation")
        if deployment.status != "deployed":
            raise PrGovernanceError(f"cannot verify deployment in status '{deployment.status}'")

        base_url = validate_dev_server_egress(
            deployment.dev_server_base_url,
            production_mode=self.production_mode,
        )
        checks: list[FunctionalProbeCheck] = []
        all_passed = True

        for spec in probe_specs:
            name = str(spec.get("name", "http_probe"))
            path = str(spec.get("path", "/"))
            expected_fields = tuple(str(f) for f in spec.get("expected_json_fields", ()))
            url = f"{base_url}{path if path.startswith('/') else '/' + path}"
            headers = {"Accept": "application/json, text/html"}
            if auth_token:
                headers["Authorization"] = f"Bearer {auth_token}"
            req = urllib.request.Request(url, headers=headers, method="GET")
            try:
                with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                    status_code = int(resp.status)
                    raw_body = resp.read().decode("utf-8", errors="replace")
                    ok = 200 <= status_code < 400 and "Fatal error" not in raw_body
                    detail = f"HTTP {status_code}"
                    if ok and expected_fields:
                        try:
                            parsed = json.loads(raw_body)
                            body_blob = json.dumps(parsed)
                            missing = [f for f in expected_fields if f not in body_blob]
                            if missing:
                                ok = False
                                detail = f"missing expected JSON fields: {missing}"
                            else:
                                detail = f"HTTP {status_code} + verified fields {list(expected_fields)}"
                        except json.JSONDecodeError:
                            ok = False
                            detail = "response was not valid JSON"
                    checks.append(FunctionalProbeCheck(name=name, path=path, http_status=status_code, passed=ok, detail=redact_text(detail)))
                    if not ok:
                        all_passed = False
            except urllib.error.HTTPError as exc:
                all_passed = False
                checks.append(FunctionalProbeCheck(name=name, path=path, http_status=int(exc.code), passed=False, detail=f"HTTP {exc.code}"))
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                all_passed = False
                checks.append(FunctionalProbeCheck(name=name, path=path, http_status=None, passed=False, detail=redact_text(str(exc))[:300]))

        report = DevServerVerificationReport(
            verification_id=f"dvr_{secrets.token_hex(8)}",
            deployment_id=deployment.deployment_id,
            request_id=deployment.request_id,
            revision_id=deployment.revision_id,
            trace_id=actor.trace_id,
            dev_server_base_url=base_url,
            checks=tuple(checks),
            status="passed" if all_passed and checks else "failed",
            executed_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_verification(report, tenant_id=deployment.tenant_id)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=deployment.tenant_id,
            product_id=deployment.product_id,
            action="dev_server.verify",
            resource_type="dev_verification",
            resource_id=report.verification_id,
            outcome="allowed" if report.status == "passed" else "failed",
            after_state=report.to_dict(),
        )
        return report

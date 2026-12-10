from __future__ import annotations

import base64
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
from typing import Iterator
from urllib.parse import urlsplit

from repository_mapper.graph import build_application_graph
from repository_mapper.models import RepositoryScope
from repository_mapper.scanner import scan_repository

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.connectors.ports import SecretProviderPort
from backend.app.connectors.secrets import resolve_secret_for_tenant

from .models import (
    EphemeralGitWorkspace,
    ProductRepositoryRegistration,
    RepoActorContext,
    RepoPermissionError,
    WorkspacePreparationError,
)
from .path_policy import validate_feature_branch_name

WORKSPACE_ADMIN_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})


class GitWorkspaceManager:
    """Prepares isolated ephemeral Git workspaces on flexible non-protected feature branches.

    Injects HTTPS credentials exclusively via process-scoped `GIT_CONFIG_*` environment variables
    so tokens never touch `.git/config`, command-line `argv`, or logs, then executes static
    `repository-mapper` scanning without running any code from the inspected repository (FR-004).
    """

    def __init__(
        self,
        *,
        workspace_root: str | Path,
        secret_provider: SecretProviderPort,
        audit_store: SqliteStructuredAuditStore,
        git_timeout_seconds: float = 120.0,
    ) -> None:
        self.workspace_root = Path(workspace_root)
        self.workspace_root.mkdir(parents=True, exist_ok=True)
        self.secret_provider = secret_provider
        self.audit_store = audit_store
        self.git_timeout_seconds = float(git_timeout_seconds)

    @staticmethod
    def _build_git_env(*, repo_url: str, token: str | None) -> dict[str, str]:
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": os.environ.get("HOME", "/tmp"),
            "GIT_TERMINAL_PROMPT": "0",
            "LC_ALL": "C",
        }
        scheme = urlsplit(repo_url).scheme.lower()
        if token and scheme in {"http", "https"}:
            basic = base64.b64encode(f"x-access-token:{token}".encode("utf-8")).decode("ascii")
            env["GIT_CONFIG_COUNT"] = "1"
            env["GIT_CONFIG_KEY_0"] = "http.extraHeader"
            env["GIT_CONFIG_VALUE_0"] = f"AUTHORIZATION: Basic {basic}"
        return env

    def _run_git(
        self,
        args: list[str],
        *,
        cwd: Path,
        env: dict[str, str],
        secret_token: str | None = None,
    ) -> str:
        try:
            proc = subprocess.run(
                ["git", *args],
                cwd=str(cwd),
                env=env,
                capture_output=True,
                text=True,
                timeout=self.git_timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise WorkspacePreparationError("git command timed out") from exc
        except OSError as exc:
            raise WorkspacePreparationError(f"git executable error: {redact_text(str(exc))}") from exc

        if proc.returncode != 0:
            err = proc.stderr or proc.stdout or f"git exited with code {proc.returncode}"
            if secret_token:
                err = err.replace(secret_token, "[REDACTED]")
            err = redact_text(err).strip()
            raise WorkspacePreparationError(f"git command failed: {err}")
        return proc.stdout.strip()

    def _authorize_workspace(
        self,
        actor: RepoActorContext,
        *,
        target_tenant_id: str,
        product_id: str,
        action: str,
        resource_id: str,
    ) -> None:
        if actor.role not in WORKSPACE_ADMIN_ROLES or actor.tenant_id != target_tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action=action,
                resource_type="git_workspace",
                resource_id=resource_id,
                outcome="denied",
                metadata={"reason": "workspace_rbac_or_tenant_denied"},
            )
            raise RepoPermissionError("workspace operation denied by RBAC or tenant isolation policy")

    def prepare_workspace(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        feature_branch: str,
        base_branch: str | None = None,
    ) -> EphemeralGitWorkspace:
        self._authorize_workspace(
            actor,
            target_tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="workspace.prepare",
            resource_id=registration.repo_id,
        )
        if registration.status != "active":
            raise WorkspacePreparationError(f"repository '{registration.repo_id}' is disabled")

        # Validate feature branch strictly BEFORE resolving credentials or invoking git
        clean_feature = validate_feature_branch_name(
            feature_branch,
            protected_branches=registration.protected_branches,
        )
        chosen_base = (base_branch or registration.testing_branch).strip()

        workspace_id = f"ws_{secrets.token_hex(8)}"
        ws_dir = self.workspace_root / workspace_id
        repo_dir = ws_dir / "repo"
        graph_path = ws_dir / "application-graph.json"

        token: str | None = None
        try:
            token = resolve_secret_for_tenant(
                self.secret_provider,
                registration.vault_token_ref,
                tenant_id=registration.tenant_id,
            )
        except Exception as exc:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="workspace.prepare",
                resource_type="git_workspace",
                resource_id=workspace_id,
                outcome="failed",
                metadata={"repo_id": registration.repo_id, "reason": "secret_resolution_failed"},
            )
            raise WorkspacePreparationError("failed to resolve repository token from Vault") from exc

        env = self._build_git_env(repo_url=registration.repo_url, token=token)
        ws_dir.mkdir(parents=True, exist_ok=False)
        os.chmod(ws_dir, 0o700)

        try:
            self._run_git(
                ["clone", "--branch", chosen_base, "--single-branch", registration.repo_url, str(repo_dir)],
                cwd=ws_dir,
                env=env,
                secret_token=token,
            )
            self._run_git(
                ["checkout", "-b", clean_feature],
                cwd=repo_dir,
                env=env,
                secret_token=token,
            )
            base_commit_sha = self._run_git(
                ["rev-parse", "HEAD"],
                cwd=repo_dir,
                env=env,
                secret_token=token,
            )

            # Static AST / repository-mapper scan without executing any code from target repository
            scope = RepositoryScope(
                scope_id=f"scope_{registration.repo_id}_{workspace_id}",
                product_id=registration.product_id,
                environment="design_time",
                include=registration.allowed_paths,
                exclude=registration.forbidden_paths,
                languages=registration.languages,
                ignore_hidden=True,
                follow_symlinks=False,
            )
            config_hash = hashlib.sha256(
                json.dumps(scope.to_dict(), sort_keys=True, separators=(",", ":")).encode("utf-8")
            ).hexdigest()[:16]
            scanned = scan_repository(repo_dir, scope)
            graph = build_application_graph(repo_dir, scope, config_hash)
            graph_path.write_text(json.dumps(graph.to_dict(), indent=2, sort_keys=True), encoding="utf-8")

            ws = EphemeralGitWorkspace(
                workspace_id=workspace_id,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                repo_id=registration.repo_id,
                workspace_path=str(repo_dir),
                base_branch=chosen_base,
                base_commit_sha=base_commit_sha,
                feature_branch=clean_feature,
                graph_id=graph.graph_id,
                graph_path=str(graph_path),
                scanned_file_count=len(scanned),
                status="ready",
                created_at=datetime.now(timezone.utc).isoformat(),
            )
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="workspace.prepare",
                resource_type="git_workspace",
                resource_id=workspace_id,
                outcome="allowed",
                after_state=ws.to_dict(),
                metadata={
                    "repo_id": registration.repo_id,
                    "base_branch": chosen_base,
                    "feature_branch": clean_feature,
                    "base_commit_sha": base_commit_sha,
                    "graph_id": graph.graph_id,
                    "scanned_file_count": len(scanned),
                },
            )
            return ws
        except Exception as exc:
            # Always clean up partial workspace directories on error
            shutil.rmtree(ws_dir, ignore_errors=True)
            safe_reason = redact_text(str(exc).replace(token or "", "[REDACTED]"))
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="workspace.prepare",
                resource_type="git_workspace",
                resource_id=workspace_id,
                outcome="failed",
                metadata={"repo_id": registration.repo_id, "error": safe_reason},
            )
            if isinstance(exc, WorkspacePreparationError):
                raise
            raise WorkspacePreparationError(f"workspace preparation failed: {safe_reason}") from exc

    def cleanup_workspace(
        self,
        actor: RepoActorContext,
        workspace: EphemeralGitWorkspace,
    ) -> EphemeralGitWorkspace:
        self._authorize_workspace(
            actor,
            target_tenant_id=workspace.tenant_id,
            product_id=workspace.product_id,
            action="workspace.cleanup",
            resource_id=workspace.workspace_id,
        )
        ws_root = Path(workspace.workspace_path).parent
        if ws_root.exists() and ws_root.parent.resolve() == self.workspace_root.resolve():
            shutil.rmtree(ws_root, ignore_errors=True)
        cleaned = replace(
            workspace,
            status="cleaned",
            cleaned_at=datetime.now(timezone.utc).isoformat(),
        )
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=workspace.tenant_id,
            product_id=workspace.product_id,
            action="workspace.cleanup",
            resource_type="git_workspace",
            resource_id=workspace.workspace_id,
            outcome="allowed",
            before_state=workspace.to_dict(),
            after_state=cleaned.to_dict(),
        )
        return cleaned

    @contextmanager
    def checkout(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        feature_branch: str,
        base_branch: str | None = None,
    ) -> Iterator[EphemeralGitWorkspace]:
        ws = self.prepare_workspace(
            actor,
            registration=registration,
            feature_branch=feature_branch,
            base_branch=base_branch,
        )
        try:
            yield ws
        finally:
            self.cleanup_workspace(actor, ws)

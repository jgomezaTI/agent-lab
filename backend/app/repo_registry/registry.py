from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
import hashlib
import json
from typing import Iterable

from backend.app.audit.structured import SqliteStructuredAuditStore

from .models import (
    FrontendReviewConfig,
    ProductRepositoryRegistration,
    RepoActorContext,
    RepoConflictError,
    RepoPermissionError,
    RepoValidationError,
)
from .path_policy import (
    compute_protected_branches,
    merge_forbidden_paths,
    normalize_glob_list,
    validate_dev_server_config,
    validate_frontend_review_config,
    validate_languages,
    validate_repo_id,
    validate_repo_url,
    validate_tenant_secret_ref,
)
from .store import SqliteRepoRegistryStore

ADMIN_REPO_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})
READ_REPO_ROLES = frozenset({"operator", "customer_admin", "platform_admin", "approver", "auditor"})


def _compute_version_token(payload: dict) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()[:24]


class ProductRepositoryRegistryService:
    """Governed multi-tenant registry of product Git repositories (FR-001, FR-002, FR-006, FR-007)."""

    def __init__(
        self,
        *,
        store: SqliteRepoRegistryStore,
        audit_store: SqliteStructuredAuditStore,
        production_mode: bool = False,
    ) -> None:
        self.store = store
        self.audit_store = audit_store
        self.production_mode = production_mode

    def _authorize(
        self,
        actor: RepoActorContext,
        *,
        target_tenant_id: str,
        product_id: str,
        action: str,
        resource_id: str,
        allowed_roles: frozenset[str],
    ) -> None:
        if actor.role not in allowed_roles or actor.tenant_id != target_tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action=action,
                resource_type="repository",
                resource_id=resource_id,
                outcome="denied",
                metadata={"reason": "rbac_or_tenant_mismatch"},
            )
            raise RepoPermissionError("repository operation denied by RBAC or tenant isolation policy")

    def register_repository(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
        repo_url: str,
        allowed_paths: Iterable[str],
        vault_token_ref: str,
        languages: Iterable[str],
        verification_profile: str,
        production_branch: str = "master",
        testing_branch: str = "testing",
        extra_protected_branches: Iterable[str] = (),
        forbidden_paths: Iterable[str] = (),
        dev_server_base_url: str | None = None,
        dev_git_pull_path: str = "/gitPull",
        dev_git_pull_mode: str = "manual_assisted",
        dev_auth_secret_ref: str | None = None,
        frontend_review_config: FrontendReviewConfig | None = None,
        writable_protected_override: bool = False,
    ) -> ProductRepositoryRegistration:
        clean_product = str(product_id).strip()
        if not clean_product:
            raise RepoValidationError("product_id must be non-empty")
        self._authorize(
            actor,
            target_tenant_id=tenant_id,
            product_id=clean_product,
            action="repo.register",
            resource_id=str(repo_id),
            allowed_roles=ADMIN_REPO_ROLES,
        )
        if writable_protected_override:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=tenant_id,
                product_id=clean_product,
                action="repo.register",
                resource_type="repository",
                resource_id=str(repo_id),
                outcome="denied",
                metadata={"reason": "protected_branch_write_override_forbidden"},
            )
            raise RepoValidationError("master and testing branches cannot be marked writable by agents")

        clean_repo_id = validate_repo_id(repo_id)
        clean_url = validate_repo_url(repo_url, production_mode=self.production_mode)
        protected = compute_protected_branches(production_branch, testing_branch, extra_protected_branches)
        clean_allowed = normalize_glob_list(allowed_paths, allow_empty=False)
        clean_forbidden = merge_forbidden_paths(forbidden_paths)
        clean_vault_ref = validate_tenant_secret_ref(vault_token_ref, tenant_id=tenant_id)
        clean_langs = validate_languages(languages)
        clean_profile = str(verification_profile).strip()
        if not clean_profile:
            raise RepoValidationError("verification_profile must be non-empty")

        clean_dev_url, clean_pull_path, clean_pull_mode, clean_dev_secret = validate_dev_server_config(
            dev_server_base_url=dev_server_base_url,
            dev_git_pull_path=dev_git_pull_path,
            dev_git_pull_mode=dev_git_pull_mode,
            dev_auth_secret_ref=dev_auth_secret_ref,
            tenant_id=tenant_id,
            production_mode=self.production_mode,
        )
        clean_front = validate_frontend_review_config(frontend_review_config or FrontendReviewConfig())

        now = datetime.now(timezone.utc).isoformat()
        draft = ProductRepositoryRegistration(
            repo_id=clean_repo_id,
            tenant_id=tenant_id,
            product_id=clean_product,
            repo_url=clean_url,
            production_branch=production_branch.strip(),
            testing_branch=testing_branch.strip(),
            protected_branches=protected,
            allowed_paths=clean_allowed,
            forbidden_paths=clean_forbidden,
            vault_token_ref=clean_vault_ref,
            languages=clean_langs,
            verification_profile=clean_profile,
            dev_server_base_url=clean_dev_url,
            dev_git_pull_path=clean_pull_path,
            dev_git_pull_mode=clean_pull_mode,
            dev_auth_secret_ref=clean_dev_secret,
            frontend_review_config=clean_front,
            version_token="pending",
            status="active",
            created_at=now,
            updated_at=now,
        )
        version_token = _compute_version_token(draft.to_dict())
        reg = replace(draft, version_token=version_token)
        self.store.insert_repository(reg)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=clean_product,
            action="repo.register",
            resource_type="repository",
            resource_id=clean_repo_id,
            outcome="allowed",
            before_state=None,
            after_state=reg.to_dict(),
            metadata={
                "production_branch": reg.production_branch,
                "testing_branch": reg.testing_branch,
                "dev_server_base_url": reg.dev_server_base_url,
            },
        )
        return reg

    def update_repository(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
        expected_version_token: str,
        allowed_paths: Iterable[str] | None = None,
        forbidden_paths: Iterable[str] | None = None,
        vault_token_ref: str | None = None,
        verification_profile: str | None = None,
        dev_server_base_url: str | None = ...,  # type: ignore[assignment]
        dev_git_pull_path: str | None = None,
        dev_git_pull_mode: str | None = None,
        dev_auth_secret_ref: str | None = ...,  # type: ignore[assignment]
        frontend_review_config: FrontendReviewConfig | None = None,
    ) -> ProductRepositoryRegistration:
        self._authorize(
            actor,
            target_tenant_id=tenant_id,
            product_id=product_id,
            action="repo.update",
            resource_id=repo_id,
            allowed_roles=ADMIN_REPO_ROLES,
        )
        existing = self.store.get_repository(tenant_id=tenant_id, product_id=product_id, repo_id=repo_id)
        if existing is None:
            raise RepoValidationError(f"repository '{repo_id}' not found")
        if existing.version_token != expected_version_token:
            raise RepoConflictError(
                f"stale version_token for repository '{repo_id}': expected {existing.version_token}"
            )

        new_allowed = normalize_glob_list(allowed_paths, allow_empty=False) if allowed_paths is not None else existing.allowed_paths
        new_forbidden = merge_forbidden_paths(forbidden_paths) if forbidden_paths is not None else existing.forbidden_paths
        new_vault_ref = (
            validate_tenant_secret_ref(vault_token_ref, tenant_id=tenant_id)
            if vault_token_ref is not None
            else existing.vault_token_ref
        )
        new_profile = existing.verification_profile
        if verification_profile is not None:
            new_profile = str(verification_profile).strip()
            if not new_profile:
                raise RepoValidationError("verification_profile must be non-empty")

        raw_dev_url = existing.dev_server_base_url if dev_server_base_url is ... else dev_server_base_url
        raw_dev_secret = existing.dev_auth_secret_ref if dev_auth_secret_ref is ... else dev_auth_secret_ref
        clean_dev_url, clean_pull_path, clean_pull_mode, clean_dev_secret = validate_dev_server_config(
            dev_server_base_url=raw_dev_url,
            dev_git_pull_path=dev_git_pull_path if dev_git_pull_path is not None else existing.dev_git_pull_path,
            dev_git_pull_mode=dev_git_pull_mode if dev_git_pull_mode is not None else existing.dev_git_pull_mode,
            dev_auth_secret_ref=raw_dev_secret,
            tenant_id=tenant_id,
            production_mode=self.production_mode,
        )
        new_front = (
            validate_frontend_review_config(frontend_review_config)
            if frontend_review_config is not None
            else existing.frontend_review_config
        )

        now = datetime.now(timezone.utc).isoformat()
        draft = replace(
            existing,
            allowed_paths=new_allowed,
            forbidden_paths=new_forbidden,
            vault_token_ref=new_vault_ref,
            verification_profile=new_profile,
            dev_server_base_url=clean_dev_url,
            dev_git_pull_path=clean_pull_path,
            dev_git_pull_mode=clean_pull_mode,
            dev_auth_secret_ref=clean_dev_secret,
            frontend_review_config=new_front,
            updated_at=now,
        )
        new_token = _compute_version_token(draft.to_dict())
        updated = replace(draft, version_token=new_token)
        self.store.update_repository(updated, expected_version_token=expected_version_token)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=product_id,
            action="repo.update",
            resource_type="repository",
            resource_id=repo_id,
            outcome="allowed",
            before_state=existing.to_dict(),
            after_state=updated.to_dict(),
            metadata={"version_token": updated.version_token},
        )
        return updated

    def disable_repository(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
        expected_version_token: str,
    ) -> ProductRepositoryRegistration:
        self._authorize(
            actor,
            target_tenant_id=tenant_id,
            product_id=product_id,
            action="repo.disable",
            resource_id=repo_id,
            allowed_roles=ADMIN_REPO_ROLES,
        )
        existing = self.store.get_repository(tenant_id=tenant_id, product_id=product_id, repo_id=repo_id)
        if existing is None:
            raise RepoValidationError(f"repository '{repo_id}' not found")
        if existing.version_token != expected_version_token:
            raise RepoConflictError(f"stale version_token for repository '{repo_id}'")

        now = datetime.now(timezone.utc).isoformat()
        draft = replace(existing, status="disabled", updated_at=now)
        updated = replace(draft, version_token=_compute_version_token(draft.to_dict()))
        self.store.update_repository(updated, expected_version_token=expected_version_token)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=tenant_id,
            product_id=product_id,
            action="repo.disable",
            resource_type="repository",
            resource_id=repo_id,
            outcome="allowed",
            before_state=existing.to_dict(),
            after_state=updated.to_dict(),
        )
        return updated

    def get_repository(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        repo_id: str,
    ) -> ProductRepositoryRegistration | None:
        self._authorize(
            actor,
            target_tenant_id=tenant_id,
            product_id=product_id,
            action="repo.get",
            resource_id=repo_id,
            allowed_roles=READ_REPO_ROLES,
        )
        return self.store.get_repository(tenant_id=tenant_id, product_id=product_id, repo_id=repo_id)

    def list_repositories(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str | None = None,
        include_disabled: bool = False,
    ) -> list[ProductRepositoryRegistration]:
        self._authorize(
            actor,
            target_tenant_id=tenant_id,
            product_id=product_id or "*",
            action="repo.list",
            resource_id="*",
            allowed_roles=READ_REPO_ROLES,
        )
        return self.store.list_repositories(
            tenant_id=tenant_id,
            product_id=product_id,
            include_disabled=include_disabled,
        )

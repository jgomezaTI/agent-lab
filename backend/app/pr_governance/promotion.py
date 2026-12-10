from __future__ import annotations

from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
import secrets

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.code_change.models import CodeChangeRevision
from backend.app.repo_registry.models import (
    ProductChangeRequest,
    ProductRepositoryRegistration,
    RepoActorContext,
)
from backend.app.repo_registry.path_policy import validate_feature_branch_name

from .git_hosting import GitHostingPort, assert_push_allowed, render_pr_governance_body
from .models import (
    GitHubAuthError,
    MergeConflictError,
    PrGovernanceError,
    PrPermissionError,
    PromotionDecision,
    PromotionGateError,
    PullRequestRecord,
    RollbackPullRequest,
    ToctouConflictError,
)
from .notifications import ChangeNotificationDispatcher
from .store import SqlitePrGovernanceStore

PR_PUBLISH_ROLES = frozenset({"operator", "customer_admin", "platform_admin", "approver"})
MASTER_APPROVER_ROLES = frozenset({"approver", "platform_admin"})


class PullRequestGovernanceService:
    """Manages governed feature->testing PRs, testing->master promotion PRs, and git revert rollbacks (FR-001..FR-008)."""

    def __init__(
        self,
        *,
        git_hosting: GitHostingPort,
        store: SqlitePrGovernanceStore,
        audit_store: SqliteStructuredAuditStore,
        notifier: ChangeNotificationDispatcher | None = None,
    ) -> None:
        self.git_hosting = git_hosting
        self.store = store
        self.audit_store = audit_store
        self.notifier = notifier

    def _authorize(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        action: str,
        resource_id: str,
        allowed_roles: frozenset[str],
    ) -> None:
        if actor.role not in allowed_roles or actor.tenant_id != tenant_id:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action=action,
                resource_type="pull_request",
                resource_id=resource_id,
                outcome="denied",
            )
            raise PrPermissionError("PR governance operation denied by RBAC or tenant isolation")

    def publish_feature_pr(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        revision: CodeChangeRevision,
        workspace_path: Path,
        title: str | None = None,
        require_dev_verification: bool = True,
    ) -> PullRequestRecord:
        self._authorize(
            actor,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.publish_feature",
            resource_id=revision.revision_id,
            allowed_roles=PR_PUBLISH_ROLES,
        )
        if change_request.tenant_id != registration.tenant_id or revision.tenant_id != registration.tenant_id:
            raise PrPermissionError("cross-tenant PR creation denied")
        if revision.status != "ready_for_pr":
            raise PrGovernanceError(f"cannot publish PR from revision status '{revision.status}'; expected 'ready_for_pr'")

        feature_branch = assert_push_allowed(
            revision.feature_branch,
            protected_branches=registration.protected_branches,
            force=False,
        )
        dev_ver = self.store.get_latest_verification(revision_id=revision.revision_id, tenant_id=registration.tenant_id)
        front_rev = self.store.get_latest_front_review(revision_id=revision.revision_id, tenant_id=registration.tenant_id)

        if require_dev_verification and (dev_ver is None or dev_ver.status != "passed"):
            raise PromotionGateError("dev-server verification must pass before opening feature -> testing PR")
        if front_rev is not None and front_rev.status not in {"approved", "skipped_not_applicable"}:
            raise PromotionGateError(f"FrontReviewer blocked PR creation (status={front_rev.status})")

        try:
            self.git_hosting.push_feature_branch(
                registration=registration,
                workspace_path=workspace_path,
                feature_branch=feature_branch,
                force=False,
            )
            body = render_pr_governance_body(
                revision=revision,
                dev_verification=dev_ver,
                front_review=front_rev,
                dev_server_url=registration.dev_server_base_url,
            )
            pr_title = redact_text(title or f"[AgentLab] {change_request.summary}")[:140]
            remote = self.git_hosting.create_pull_request(
                registration=registration,
                source_branch=feature_branch,
                target_branch=registration.testing_branch,
                title=pr_title,
                body=body,
                labels=("agentlab", "testing"),
            )
        except GitHubAuthError:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="pr.publish_feature",
                resource_type="pull_request",
                resource_id=revision.revision_id,
                outcome="failed",
                metadata={"status": "github_auth_error"},
            )
            raise

        now = datetime.now(timezone.utc).isoformat()
        rec = PullRequestRecord(
            pr_record_id=f"prr_{secrets.token_hex(8)}",
            request_id=change_request.request_id,
            revision_id=revision.revision_id,
            trace_id=actor.trace_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            repo_id=registration.repo_id,
            source_branch=feature_branch,
            target_branch=registration.testing_branch,
            pr_number=remote.pr_number,
            pr_url=remote.pr_url,
            head_sha=remote.head_sha,
            merge_commit_sha=None,
            ci_status=remote.ci_status,
            front_review_id=front_rev.front_review_id if front_rev else None,
            dev_verification_id=dev_ver.verification_id if dev_ver else None,
            governance_body=body,
            status="open",
            created_at=now,
            updated_at=now,
        )
        self.store.save_pull_request(rec)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.opened",
            resource_type="pull_request",
            resource_id=rec.pr_record_id,
            outcome="allowed",
            after_state=rec.to_dict(),
        )
        if self.notifier is not None:
            self.notifier.notify(
                channel=change_request.source_channel,
                event_type="pr_opened",
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                request_id=change_request.request_id,
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                summary=f"PR #{rec.pr_number} opened ({rec.source_branch} -> {rec.target_branch})",
                external_ticket_ref=change_request.external_ticket_ref,
                pr_url=rec.pr_url,
                dev_server_url=registration.dev_server_base_url,
            )
        return rec

    def merge_testing_pr(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        pr_record: PullRequestRecord,
        expected_head_sha: str,
    ) -> PullRequestRecord:
        self._authorize(
            actor,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.merge_testing",
            resource_id=pr_record.pr_record_id,
            allowed_roles=PR_PUBLISH_ROLES,
        )
        if pr_record.target_branch != registration.testing_branch:
            raise PrGovernanceError("merge_testing_pr can only merge into testing_branch; use PromotionGateService for master")
        live = self.git_hosting.get_pull_request(registration=registration, pr_number=pr_record.pr_number)
        if not live.mergeable:
            conflict_rec = replace(pr_record, status="merge_conflict", updated_at=datetime.now(timezone.utc).isoformat())
            self.store.save_pull_request(conflict_rec)
            raise MergeConflictError(f"PR #{pr_record.pr_number} has merge conflicts")
        if live.head_sha != expected_head_sha:
            raise ToctouConflictError("PR head_sha changed since review")

        merge_sha = self.git_hosting.merge_pull_request(
            registration=registration,
            pr_number=pr_record.pr_number,
            expected_head_sha=expected_head_sha,
            commit_title=f"Merge PR #{pr_record.pr_number} into {registration.testing_branch}",
        )
        updated = replace(
            pr_record,
            status="merged",
            merge_commit_sha=merge_sha,
            ci_status=live.ci_status,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_pull_request(updated)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.merged_testing",
            resource_type="pull_request",
            resource_id=pr_record.pr_record_id,
            outcome="allowed",
            before_state=pr_record.to_dict(),
            after_state=updated.to_dict(),
        )
        if self.notifier is not None:
            self.notifier.notify(
                channel=change_request.source_channel,
                event_type="merged_to_testing",
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                request_id=change_request.request_id,
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                summary=f"PR #{updated.pr_number} merged into {registration.testing_branch}",
                external_ticket_ref=change_request.external_ticket_ref,
                pr_url=updated.pr_url,
                dev_server_url=registration.dev_server_base_url,
            )
        return updated

    def open_promotion_pr(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        revision: CodeChangeRevision,
    ) -> PullRequestRecord:
        self._authorize(
            actor,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.open_promotion",
            resource_id=revision.revision_id,
            allowed_roles=PR_PUBLISH_ROLES,
        )
        dev_ver = self.store.get_latest_verification(revision_id=revision.revision_id, tenant_id=registration.tenant_id)
        front_rev = self.store.get_latest_front_review(revision_id=revision.revision_id, tenant_id=registration.tenant_id)
        body = render_pr_governance_body(
            revision=revision,
            dev_verification=dev_ver,
            front_review=front_rev,
            dev_server_url=registration.dev_server_base_url,
        )
        remote = self.git_hosting.create_pull_request(
            registration=registration,
            source_branch=registration.testing_branch,
            target_branch=registration.production_branch,
            title=f"[Promotion] {registration.testing_branch} -> {registration.production_branch}: {change_request.summary}"[:140],
            body=body,
            labels=("agentlab", "production-promotion"),
        )
        now = datetime.now(timezone.utc).isoformat()
        rec = PullRequestRecord(
            pr_record_id=f"prr_{secrets.token_hex(8)}",
            request_id=change_request.request_id,
            revision_id=revision.revision_id,
            trace_id=actor.trace_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            repo_id=registration.repo_id,
            source_branch=registration.testing_branch,
            target_branch=registration.production_branch,
            pr_number=remote.pr_number,
            pr_url=remote.pr_url,
            head_sha=remote.head_sha,
            merge_commit_sha=None,
            ci_status=remote.ci_status,
            front_review_id=front_rev.front_review_id if front_rev else None,
            dev_verification_id=dev_ver.verification_id if dev_ver else None,
            governance_body=body,
            status="open",
            created_at=now,
            updated_at=now,
        )
        self.store.save_pull_request(rec)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.opened_promotion",
            resource_type="pull_request",
            resource_id=rec.pr_record_id,
            outcome="allowed",
            after_state=rec.to_dict(),
        )
        return rec

    def create_rollback_pr(
        self,
        actor: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        original_pr: PullRequestRecord,
        reason: str,
        local_workspace_path: Path | None = None,
    ) -> RollbackPullRequest:
        self._authorize(
            actor,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.rollback",
            resource_id=original_pr.pr_record_id,
            allowed_roles=PR_PUBLISH_ROLES,
        )
        if not original_pr.merge_commit_sha:
            raise PrGovernanceError("cannot rollback a Pull Request that has not been merged")
        clean_reason = redact_text(str(reason).strip())
        if len(clean_reason) < 5:
            raise PrGovernanceError("rollback reason must be at least 5 characters")

        rb_branch = validate_feature_branch_name(
            f"revert/{original_pr.merge_commit_sha[:8]}-{secrets.token_hex(3)}",
            protected_branches=registration.protected_branches,
        )
        self.git_hosting.create_revert_branch(
            registration=registration,
            target_branch=original_pr.target_branch,
            merge_commit_sha=original_pr.merge_commit_sha,
            rollback_branch=rb_branch,
            local_workspace_path=local_workspace_path,
        )
        remote = self.git_hosting.create_pull_request(
            registration=registration,
            source_branch=rb_branch,
            target_branch=original_pr.target_branch,
            title=f"[ROLLBACK] Revert PR #{original_pr.pr_number} ({original_pr.merge_commit_sha[:8]})",
            body=(
                f"## Governed Rollback (`git revert`)\n\n"
                f"- **Original PR**: #{original_pr.pr_number} (`{original_pr.pr_record_id}`)\n"
                f"- **Reverted Commit**: `{original_pr.merge_commit_sha}`\n"
                f"- **Original Trace ID**: `{original_pr.trace_id}`\n"
                f"- **Rollback Trace ID**: `{actor.trace_id}`\n"
                f"- **Requested By**: `{actor.actor_id}`\n"
                f"- **Reason**: {clean_reason}\n"
            ),
            labels=("rollback", "urgent", "agentlab"),
        )
        rb = RollbackPullRequest(
            rollback_id=f"rbk_{secrets.token_hex(8)}",
            original_pr_record_id=original_pr.pr_record_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            repo_id=registration.repo_id,
            target_branch=original_pr.target_branch,
            reverted_commit_sha=original_pr.merge_commit_sha,
            rollback_branch=rb_branch,
            pr_number=remote.pr_number,
            pr_url=remote.pr_url,
            requested_by=actor.actor_id,
            reason=clean_reason,
            trace_id=actor.trace_id,
            status="open",
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_rollback(rb)
        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="pr.rollback_opened",
            resource_type="rollback_pr",
            resource_id=rb.rollback_id,
            outcome="allowed",
            after_state=rb.to_dict(),
        )
        if self.notifier is not None:
            self.notifier.notify(
                channel=change_request.source_channel,
                event_type="rolled_back",
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                request_id=change_request.request_id,
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                summary=f"Rollback PR #{rb.pr_number} opened against {rb.target_branch}: {clean_reason}",
                external_ticket_ref=change_request.external_ticket_ref,
                pr_url=rb.pr_url,
            )
        return rb


class PromotionGateService:
    """Fail-closed 4-eyes & anti-TOCTOU production promotion gate for testing -> master (FR-006, SC-004)."""

    def __init__(
        self,
        *,
        git_hosting: GitHostingPort,
        store: SqlitePrGovernanceStore,
        audit_store: SqliteStructuredAuditStore,
        notifier: ChangeNotificationDispatcher | None = None,
    ) -> None:
        self.git_hosting = git_hosting
        self.store = store
        self.audit_store = audit_store
        self.notifier = notifier

    def _record_decision(
        self,
        *,
        pr_record: PullRequestRecord,
        approver: RepoActorContext,
        requester_id: str,
        author_id: str,
        expected_head_sha: str,
        observed_head_sha: str,
        outcome: str,
        rationale: str,
    ) -> PromotionDecision:
        dec = PromotionDecision(
            decision_id=f"pmd_{secrets.token_hex(8)}",
            pr_record_id=pr_record.pr_record_id,
            tenant_id=pr_record.tenant_id,
            product_id=pr_record.product_id,
            target_branch=pr_record.target_branch,
            approver_id=approver.actor_id,
            requester_id=requester_id,
            author_id=author_id,
            expected_head_sha=expected_head_sha,
            observed_head_sha=observed_head_sha,
            outcome=outcome,
            rationale=redact_text(rationale)[:1000],
            trace_id=approver.trace_id,
            decided_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.append_promotion_decision(dec)
        self.audit_store.emit(
            trace_id=approver.trace_id,
            actor_id=approver.actor_id,
            role=approver.role,
            tenant_id=pr_record.tenant_id,
            product_id=pr_record.product_id,
            action="promotion.decision",
            resource_type="promotion_decision",
            resource_id=dec.decision_id,
            outcome="allowed" if outcome == "approved_and_merged" else "denied",
            after_state=dec.to_dict(),
        )
        return dec

    def approve_and_promote(
        self,
        approver: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        pr_record: PullRequestRecord,
        expected_head_sha: str,
        rationale: str,
        author_id: str | None = None,
    ) -> tuple[PromotionDecision, PullRequestRecord]:
        resolved_author = author_id or change_request.requested_by
        if pr_record.target_branch != registration.production_branch:
            raise PromotionGateError(
                f"PromotionGateService only promotes to production branch '{registration.production_branch}', "
                f"got '{pr_record.target_branch}' (cross-branch approval reuse forbidden)"
            )

        # 1. RBAC + tenant consistency + 4-eyes separation
        if (
            approver.role not in MASTER_APPROVER_ROLES
            or approver.tenant_id != registration.tenant_id
            or pr_record.tenant_id != registration.tenant_id
            or change_request.tenant_id != registration.tenant_id
        ):
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=pr_record.head_sha,
                outcome="denied_4eyes",
                rationale="Insufficient role or cross-tenant promotion attempt",
            )
            raise PrPermissionError("production promotion requires approver role within the same tenant")

        if approver.actor_id in {change_request.requested_by, resolved_author}:
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=pr_record.head_sha,
                outcome="denied_4eyes",
                rationale="4-eyes violation: approver cannot be requester or author",
            )
            raise PrPermissionError("4-eyes separation violated: self-approval for master is forbidden")

        # 2. Mandatory preconditions: dev-server verification + FrontReviewer
        dev_ver = self.store.get_latest_verification(revision_id=pr_record.revision_id, tenant_id=registration.tenant_id)
        if dev_ver is None or dev_ver.status != "passed":
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=pr_record.head_sha,
                outcome="blocked_precondition",
                rationale="Dev-server verification has not passed",
            )
            raise PromotionGateError("dev-server verification must pass before promotion to master")

        front_rev = self.store.get_latest_front_review(revision_id=pr_record.revision_id, tenant_id=registration.tenant_id)
        if front_rev is None or front_rev.status not in {"approved", "skipped_not_applicable"}:
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=pr_record.head_sha,
                outcome="blocked_precondition",
                rationale=f"FrontReviewer status '{front_rev.status if front_rev else 'missing'}' blocks promotion",
            )
            raise PromotionGateError("FrontReviewer must be approved or skipped_not_applicable before master promotion")

        # 3. Live GitHub state check: CI green, mergeable, and exact anti-TOCTOU head_sha match
        live = self.git_hosting.get_pull_request(registration=registration, pr_number=pr_record.pr_number)
        if live.ci_status != "passed":
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=live.head_sha,
                outcome="blocked_precondition",
                rationale=f"GitHub CI status is '{live.ci_status}', expected 'passed'",
            )
            raise PromotionGateError(f"GitHub CI checks must be 'passed' (currently '{live.ci_status}')")

        if not live.mergeable:
            conflict_pr = replace(pr_record, status="merge_conflict", updated_at=datetime.now(timezone.utc).isoformat())
            self.store.save_pull_request(conflict_pr)
            raise MergeConflictError(f"PR #{pr_record.pr_number} has merge conflicts")

        if live.head_sha != expected_head_sha:
            self._record_decision(
                pr_record=pr_record,
                approver=approver,
                requester_id=change_request.requested_by,
                author_id=resolved_author,
                expected_head_sha=expected_head_sha,
                observed_head_sha=live.head_sha,
                outcome="invalidated_toctou",
                rationale=f"TOCTOU mismatch: expected {expected_head_sha}, live head is {live.head_sha}",
            )
            raise ToctouConflictError(
                f"anti-TOCTOU gate invalidated approval: expected_head_sha={expected_head_sha} != live={live.head_sha}"
            )

        # 4. Execute controlled merge strictly with expected_head_sha
        merge_sha = self.git_hosting.merge_pull_request(
            registration=registration,
            pr_number=pr_record.pr_number,
            expected_head_sha=expected_head_sha,
            commit_title=f"Promote PR #{pr_record.pr_number} to {registration.production_branch} (trace={approver.trace_id})",
        )
        updated_pr = replace(
            pr_record,
            status="merged",
            head_sha=live.head_sha,
            merge_commit_sha=merge_sha,
            ci_status=live.ci_status,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_pull_request(updated_pr)
        decision = self._record_decision(
            pr_record=updated_pr,
            approver=approver,
            requester_id=change_request.requested_by,
            author_id=resolved_author,
            expected_head_sha=expected_head_sha,
            observed_head_sha=live.head_sha,
            outcome="approved_and_merged",
            rationale=rationale,
        )
        if self.notifier is not None:
            self.notifier.notify(
                channel=change_request.source_channel,
                event_type="promoted_to_master",
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                request_id=change_request.request_id,
                trace_id=approver.trace_id,
                actor_id=approver.actor_id,
                role=approver.role,
                summary=f"PR #{updated_pr.pr_number} promoted to {registration.production_branch} (merge={merge_sha[:8]})",
                external_ticket_ref=change_request.external_ticket_ref,
                pr_url=updated_pr.pr_url,
            )
        return decision, updated_pr

    def reject_promotion(
        self,
        approver: RepoActorContext,
        *,
        registration: ProductRepositoryRegistration,
        change_request: ProductChangeRequest,
        pr_record: PullRequestRecord,
        rationale: str,
        author_id: str | None = None,
    ) -> tuple[PromotionDecision, PullRequestRecord]:
        resolved_author = author_id or change_request.requested_by
        if (
            approver.role not in MASTER_APPROVER_ROLES
            or approver.tenant_id != registration.tenant_id
            or pr_record.tenant_id != registration.tenant_id
            or change_request.tenant_id != registration.tenant_id
        ):
            self.audit_store.emit(
                trace_id=approver.trace_id,
                actor_id=approver.actor_id,
                role=approver.role,
                tenant_id=approver.tenant_id,
                product_id=registration.product_id,
                action="promotion.reject",
                resource_type="promotion_decision",
                resource_id=pr_record.pr_record_id,
                outcome="denied",
            )
            raise PrPermissionError("promotion rejection requires approver role within the same tenant")

        clean_rationale = redact_text(str(rationale).strip())
        if len(clean_rationale) < 5:
            raise PrGovernanceError("rejection rationale must be at least 5 characters")

        updated_pr = replace(
            pr_record,
            status="closed",
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_pull_request(updated_pr)
        decision = self._record_decision(
            pr_record=updated_pr,
            approver=approver,
            requester_id=change_request.requested_by,
            author_id=resolved_author,
            expected_head_sha=pr_record.head_sha,
            observed_head_sha=pr_record.head_sha,
            outcome="rejected",
            rationale=clean_rationale,
        )
        if self.notifier is not None:
            self.notifier.notify(
                channel=change_request.source_channel,
                event_type="promotion_rejected",
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                request_id=change_request.request_id,
                trace_id=approver.trace_id,
                actor_id=approver.actor_id,
                role=approver.role,
                summary=f"PR #{updated_pr.pr_number} rejected by {approver.actor_id}: {clean_rationale}",
                external_ticket_ref=change_request.external_ticket_ref,
                pr_url=updated_pr.pr_url,
            )
        return decision, updated_pr

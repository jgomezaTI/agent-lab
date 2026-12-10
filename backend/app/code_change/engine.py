from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import secrets
import subprocess
import time
from typing import Any, Protocol

from backend.app.audit.events import redact_text
from backend.app.audit.structured import SqliteStructuredAuditStore
from backend.app.repo_registry.models import (
    EphemeralGitWorkspace,
    ProductChangeRequest,
    ProductRepositoryRegistration,
    RepoActorContext,
)
from backend.app.repo_registry.path_policy import PathPolicyEvaluator

from .diff_guard import DiffScopeGuard
from .models import (
    CodeChangeBudget,
    CodeChangePermissionError,
    CodeChangeRevision,
    DiffGuardResult,
    FileEditOperation,
    LlmCallTelemetry,
    PatchApplyError,
    PatchProposal,
    ReviewVerdict,
    VerificationProfile,
    VerificationReport,
)
from .reviewers import (
    CodeDiffReviewerPort,
    DeterministicOptimizationDiffReviewer,
    DeterministicSecurityDiffReviewer,
)
from .store import SqliteCodeChangeStore
from .verification import VerificationOrchestrator

ENGINE_ALLOWED_ROLES = frozenset({"operator", "customer_admin", "platform_admin"})


class PatchGeneratorPort(Protocol):
    """Port producing a bounded PatchProposal for a ProductChangeRequest + ApplicationGraph."""

    estimated_cost_usd: float

    def propose_patch(
        self,
        *,
        change_request: ProductChangeRequest,
        registration: ProductRepositoryRegistration,
        workspace_path: Path,
        graph_summary: dict[str, Any],
        iteration: int,
        previous_feedback: str | None = None,
    ) -> PatchProposal:
        ...


class LlmPatchGeneratorAdapter:
    """Live LiteLLM / ResilientLLMClient patch generator with pre-LLM redaction."""

    def __init__(
        self,
        *,
        llm_client: Any,
        model_name: str = "litellm_patch_generator",
        estimated_cost_usd: float = 0.04,
    ) -> None:
        self.llm_client = llm_client
        self.model_name = model_name
        self.estimated_cost_usd = float(estimated_cost_usd)

    def propose_patch(
        self,
        *,
        change_request: ProductChangeRequest,
        registration: ProductRepositoryRegistration,
        workspace_path: Path,
        graph_summary: dict[str, Any],
        iteration: int,
        previous_feedback: str | None = None,
    ) -> PatchProposal:
        t0 = time.perf_counter()
        prompt = (
            "Generate a minimal, safe code patch as strict JSON with keys: "
            "summary, file_edits (list of {action: create|replace|delete, file_path, target, content}).\n"
            f"Allowed paths: {list(registration.allowed_paths)}\n"
            f"Forbidden paths: {list(registration.forbidden_paths)}\n"
            f"Request: {redact_text(change_request.summary)}\n"
            f"Details: {redact_text(change_request.description)}\n"
            f"Previous feedback: {redact_text(previous_feedback or 'none')}"
        )
        response = self.llm_client.generate_text(role="patch_generator", prompt=prompt)
        latency_ms = (time.perf_counter() - t0) * 1000.0
        raw_text = str(getattr(response, "text", response))
        cost_usd = float(getattr(response, "cost_usd", self.estimated_cost_usd))
        prompt_tokens = int(getattr(response, "prompt_tokens", len(prompt) // 4))
        completion_tokens = int(getattr(response, "completion_tokens", len(raw_text) // 4))
        model_used = str(getattr(response, "model_name", self.model_name))

        parsed = json.loads(raw_text)
        edits = tuple(
            FileEditOperation(
                action=str(item["action"]),
                file_path=str(item["file_path"]),
                target=str(item.get("target", "")),
                content=str(item.get("content", "")),
            )
            for item in parsed.get("file_edits", ())
        )
        return PatchProposal(
            summary=redact_text(str(parsed.get("summary", "LLM generated patch"))),
            file_edits=edits,
            unified_diff=str(parsed.get("unified_diff", "")),
            telemetry=(
                LlmCallTelemetry(
                    role="patch_generator",
                    model_name=model_used,
                    iteration=iteration,
                    prompt_tokens=prompt_tokens,
                    completion_tokens=completion_tokens,
                    cost_usd=cost_usd,
                    latency_ms=latency_ms,
                ),
            ),
        )


class CodeChangeEngine:
    """Governed multi-agent code-change engine with DiffScopeGuard, Tier 1/2 verification,
    Security/Optimization review, bounded self-repair, and strict cost ceiling (FR-001..FR-006).
    """

    def __init__(
        self,
        *,
        patch_generator: PatchGeneratorPort,
        store: SqliteCodeChangeStore,
        audit_store: SqliteStructuredAuditStore,
        verification_orchestrator: VerificationOrchestrator | None = None,
        security_reviewer: CodeDiffReviewerPort | None = None,
        optimization_reviewer: CodeDiffReviewerPort | None = None,
    ) -> None:
        self.patch_generator = patch_generator
        self.store = store
        self.audit_store = audit_store
        self.verification_orchestrator = verification_orchestrator or VerificationOrchestrator()
        self.security_reviewer = security_reviewer or DeterministicSecurityDiffReviewer()
        self.optimization_reviewer = optimization_reviewer or DeterministicOptimizationDiffReviewer()

    def _authorize(
        self,
        actor: RepoActorContext,
        *,
        tenant_id: str,
        product_id: str,
        request_id: str,
        change_request_tenant_id: str,
        workspace_tenant_id: str,
    ) -> None:
        tenant_consistent = (
            actor.tenant_id == tenant_id
            and change_request_tenant_id == tenant_id
            and workspace_tenant_id == tenant_id
        )
        if actor.role not in ENGINE_ALLOWED_ROLES or not tenant_consistent:
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=actor.tenant_id,
                product_id=product_id,
                action="code_change.run",
                resource_type="code_change_revision",
                resource_id=request_id,
                outcome="denied",
                metadata={"reason": "rbac_or_cross_tenant_mismatch"},
            )
            raise CodeChangePermissionError("code-change engine execution denied by RBAC or tenant isolation")

    @staticmethod
    def _reset_workspace(repo_dir: Path) -> None:
        subprocess.run(["git", "reset", "--hard", "HEAD"], cwd=str(repo_dir), check=True, capture_output=True)
        subprocess.run(["git", "clean", "-fd"], cwd=str(repo_dir), check=True, capture_output=True)

    @staticmethod
    def _apply_proposal(repo_dir: Path, proposal: PatchProposal) -> str:
        """Apply structured file edits or unified diff and return canonical `git diff HEAD`."""
        if proposal.unified_diff.strip():
            check = subprocess.run(
                ["git", "apply", "--check", "-"],
                cwd=str(repo_dir),
                input=proposal.unified_diff,
                text=True,
                capture_output=True,
                check=False,
            )
            if check.returncode != 0:
                raise PatchApplyError(f"git apply --check failed: {redact_text(check.stderr).strip()}")
            applied = subprocess.run(
                ["git", "apply", "-"],
                cwd=str(repo_dir),
                input=proposal.unified_diff,
                text=True,
                capture_output=True,
                check=False,
            )
            if applied.returncode != 0:
                raise PatchApplyError(f"git apply failed: {redact_text(applied.stderr).strip()}")
        elif proposal.file_edits:
            root_resolved = repo_dir.resolve()
            for op in proposal.file_edits:
                clean_rel = op.file_path.strip().replace("\\", "/")
                if not clean_rel or clean_rel.startswith("/") or ".." in Path(clean_rel).parts:
                    raise PatchApplyError(f"unsafe edit file_path: {op.file_path!r}")
                target_path = (repo_dir / clean_rel).resolve()
                if root_resolved not in target_path.parents and target_path != root_resolved:
                    raise PatchApplyError(f"edit path escapes workspace: {op.file_path!r}")
                if op.action == "create":
                    target_path.parent.mkdir(parents=True, exist_ok=True)
                    target_path.write_text(op.content, encoding="utf-8")
                elif op.action == "replace":
                    if not target_path.exists():
                        raise PatchApplyError(f"replace target file does not exist: {clean_rel}")
                    current = target_path.read_text(encoding="utf-8")
                    if op.target:
                        if op.target not in current:
                            raise PatchApplyError(f"stale context target not found in {clean_rel}")
                        updated = current.replace(op.target, op.content, 1)
                    else:
                        updated = op.content
                    target_path.write_text(updated, encoding="utf-8")
                elif op.action == "delete":
                    if not target_path.exists():
                        raise PatchApplyError(f"delete target file does not exist: {clean_rel}")
                    target_path.unlink()
                else:
                    raise PatchApplyError(f"unsupported file edit action: {op.action!r}")
        else:
            raise PatchApplyError("proposal contains neither unified_diff nor file_edits")

        # Mark newly created untracked files as intent-to-add so `git diff HEAD` captures them canonically
        subprocess.run(["git", "add", "-N", "."], cwd=str(repo_dir), check=True, capture_output=True)
        diff_proc = subprocess.run(
            ["git", "diff", "HEAD"],
            cwd=str(repo_dir),
            check=True,
            capture_output=True,
            text=True,
        )
        return diff_proc.stdout

    def run(
        self,
        actor: RepoActorContext,
        *,
        change_request: ProductChangeRequest,
        registration: ProductRepositoryRegistration,
        workspace: EphemeralGitWorkspace,
        profile: VerificationProfile,
        budget: CodeChangeBudget | None = None,
    ) -> CodeChangeRevision:
        self._authorize(
            actor,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            request_id=change_request.request_id,
            change_request_tenant_id=change_request.tenant_id,
            workspace_tenant_id=workspace.tenant_id,
        )
        active_budget = budget or CodeChangeBudget()
        repo_dir = Path(workspace.workspace_path)
        graph_summary: dict[str, Any] = {}
        if Path(workspace.graph_path).exists():
            try:
                graph_summary = json.loads(Path(workspace.graph_path).read_text(encoding="utf-8"))
            except Exception:
                graph_summary = {}

        path_policy = PathPolicyEvaluator(
            allowed_paths=registration.allowed_paths,
            forbidden_paths=registration.forbidden_paths,
        )
        guard = DiffScopeGuard(
            path_policy=path_policy,
            budget=active_budget,
            require_unit_tests_changed=profile.require_unit_tests_changed,
        )

        all_telemetry: list[LlmCallTelemetry] = []
        spent_usd = 0.0
        previous_feedback: str | None = None

        last_diff = ""
        last_guard = DiffGuardResult(passed=False, high_risk_migration=False, changed_files=(), changed_lines=0)
        last_tier1: VerificationReport | None = None
        last_tier2: VerificationReport | None = None
        last_reviews: list[ReviewVerdict] = []
        final_status = "needs_human_intervention"
        escalation_reason: str | None = None

        for iteration in range(1, active_budget.max_iterations + 1):
            # Pre-call budget check BEFORE invoking patch generator
            est_gen = float(getattr(self.patch_generator, "estimated_cost_usd", 0.0))
            if spent_usd + est_gen > active_budget.max_cost_usd + 1e-12:
                final_status = "budget_exhausted"
                escalation_reason = (
                    f"Halted before iteration {iteration} patch generation to avoid exceeding "
                    f"max_cost_usd ({active_budget.max_cost_usd:.4f})"
                )
                break

            self._reset_workspace(repo_dir)
            proposal = self.patch_generator.propose_patch(
                change_request=change_request,
                registration=registration,
                workspace_path=repo_dir,
                graph_summary=graph_summary,
                iteration=iteration,
                previous_feedback=previous_feedback,
            )
            for item in proposal.telemetry:
                all_telemetry.append(item)
                spent_usd += float(item.cost_usd)

            if spent_usd > active_budget.max_cost_usd + 1e-12:
                self._reset_workspace(repo_dir)
                final_status = "budget_exhausted"
                escalation_reason = f"Spend ceiling reached during iteration {iteration}"
                break

            # Safe patch application with clean workspace reset on conflict
            try:
                unified_diff = self._apply_proposal(repo_dir, proposal)
            except PatchApplyError as exc:
                self._reset_workspace(repo_dir)
                previous_feedback = f"Patch failed to apply cleanly: {exc}"
                escalation_reason = previous_feedback
                self.audit_store.emit(
                    trace_id=actor.trace_id,
                    actor_id=actor.actor_id,
                    role=actor.role,
                    tenant_id=registration.tenant_id,
                    product_id=registration.product_id,
                    action="code_change.patch_apply_failed",
                    resource_type="code_change_revision",
                    resource_id=change_request.request_id,
                    outcome="failed",
                    metadata={"iteration": iteration, "error": previous_feedback},
                )
                final_status = "needs_human_intervention"
                continue

            last_diff = unified_diff
            last_guard = guard.evaluate(unified_diff)
            if not last_guard.passed:
                # Immediately revert unsafe / out-of-scope edits in workspace
                self._reset_workspace(repo_dir)
                final_status = "high_risk_migration" if last_guard.high_risk_migration else "blocked_by_guard"
                escalation_reason = "; ".join(f"{f.rule_id}:{f.file_path}:{f.message}" for f in last_guard.findings)
                self.audit_store.emit(
                    trace_id=actor.trace_id,
                    actor_id=actor.actor_id,
                    role=actor.role,
                    tenant_id=registration.tenant_id,
                    product_id=registration.product_id,
                    action="code_change.diff_guard_blocked",
                    resource_type="code_change_revision",
                    resource_id=change_request.request_id,
                    outcome="denied",
                    metadata={
                        "iteration": iteration,
                        "status": final_status,
                        "findings": [f.to_dict() for f in last_guard.findings],
                    },
                )
                break

            # Run mandatory Tier 1 + optional Tier 2 verification
            tier1, tier2 = self.verification_orchestrator.verify(
                workspace_path=repo_dir,
                profile=profile,
                feature_branch=workspace.feature_branch,
                head_sha=workspace.base_commit_sha,
            )
            last_tier1, last_tier2 = tier1, tier2
            self.audit_store.emit(
                trace_id=actor.trace_id,
                actor_id=actor.actor_id,
                role=actor.role,
                tenant_id=registration.tenant_id,
                product_id=registration.product_id,
                action="code_change.verification",
                resource_type="code_change_revision",
                resource_id=change_request.request_id,
                outcome="allowed" if (tier1.status == "passed" and tier2.status in {"passed", "skipped"}) else "failed",
                metadata={
                    "iteration": iteration,
                    "tier1_status": tier1.status,
                    "tier2_status": tier2.status,
                    "tier2_runner": tier2.runner_kind,
                },
            )
            if tier1.status != "passed" or tier2.status not in {"passed", "skipped"}:
                failing = tier1 if tier1.status != "passed" else tier2
                previous_feedback = (
                    f"Tier {failing.tier} ({failing.runner_kind}) {failing.status}: "
                    f"{failing.redacted_log_excerpt[:1200]}"
                )
                escalation_reason = previous_feedback
                final_status = "verification_failed" if iteration == active_budget.max_iterations else "needs_human_intervention"
                continue

            # Pre-call budget check BEFORE invoking Security & Optimization reviewers
            est_reviews = float(getattr(self.security_reviewer, "estimated_cost_usd", 0.0)) + float(
                getattr(self.optimization_reviewer, "estimated_cost_usd", 0.0)
            )
            if spent_usd + est_reviews > active_budget.max_cost_usd + 1e-12:
                final_status = "budget_exhausted"
                escalation_reason = (
                    f"Halted before LLM reviewers in iteration {iteration} to preserve "
                    f"max_cost_usd ({active_budget.max_cost_usd:.4f})"
                )
                break

            sec_verdict, sec_tel = self.security_reviewer.review(
                summary=change_request.summary,
                unified_diff=unified_diff,
                tier1_report=tier1,
                tier2_report=tier2,
                iteration=iteration,
            )
            opt_verdict, opt_tel = self.optimization_reviewer.review(
                summary=change_request.summary,
                unified_diff=unified_diff,
                tier1_report=tier1,
                tier2_report=tier2,
                iteration=iteration,
            )
            last_reviews = [sec_verdict, opt_verdict]
            all_telemetry.extend([sec_tel, opt_tel])
            spent_usd += float(sec_tel.cost_usd) + float(opt_tel.cost_usd)

            if sec_verdict.verdict == "approved" and opt_verdict.verdict == "approved":
                final_status = "ready_for_pr"
                escalation_reason = None
                break

            if sec_verdict.verdict == "rejected":
                final_status = "review_rejected"
                escalation_reason = f"SecurityReviewer rejected patch: {sec_verdict.summary}"
                break

            # Recoverable changes_requested from reviewer -> self-repair if iterations remain
            previous_feedback = (
                f"Reviewer feedback — security={sec_verdict.verdict} ({sec_verdict.summary}); "
                f"optimization={opt_verdict.verdict} ({opt_verdict.summary})"
            )
            escalation_reason = previous_feedback
            final_status = "needs_human_intervention"

        # If final status is not ready_for_pr, ensure workspace stays clean
        if final_status != "ready_for_pr":
            self._reset_workspace(repo_dir)

        diff_digest = f"sha256:{hashlib.sha256(last_diff.encode('utf-8')).hexdigest()}"
        rev_num = self.store.next_revision_number(change_request.request_id)
        revision = CodeChangeRevision(
            revision_id=f"rev_{secrets.token_hex(8)}",
            request_id=change_request.request_id,
            trace_id=actor.trace_id,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            repo_id=registration.repo_id,
            feature_branch=workspace.feature_branch,
            revision_number=rev_num,
            base_commit_sha=workspace.base_commit_sha,
            diff_digest=diff_digest,
            unified_diff=last_diff,
            changed_files=last_guard.changed_files,
            changed_lines=last_guard.changed_lines,
            diff_guard=last_guard,
            tier1_report=last_tier1,
            tier2_report=last_tier2,
            review_reports=tuple(last_reviews),
            llm_telemetry=tuple(all_telemetry),
            total_cost_usd=round(spent_usd, 6),
            status=final_status,
            escalation_reason=redact_text(escalation_reason) if escalation_reason else None,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        self.store.save_revision(revision)

        self.audit_store.emit(
            trace_id=actor.trace_id,
            actor_id=actor.actor_id,
            role=actor.role,
            tenant_id=registration.tenant_id,
            product_id=registration.product_id,
            action="code_change.revision_saved",
            resource_type="code_change_revision",
            resource_id=revision.revision_id,
            outcome="allowed" if final_status == "ready_for_pr" else "failed",
            after_state={
                "revision_id": revision.revision_id,
                "request_id": revision.request_id,
                "revision_number": revision.revision_number,
                "diff_digest": revision.diff_digest,
                "status": revision.status,
                "total_cost_usd": revision.total_cost_usd,
            },
            metadata={
                "request_id": revision.request_id,
                "base_commit_sha": revision.base_commit_sha,
                "diff_digest": revision.diff_digest,
                "status": revision.status,
                "changed_files": list(revision.changed_files),
                "total_cost_usd": revision.total_cost_usd,
                "escalation_reason": revision.escalation_reason,
            },
        )
        return revision

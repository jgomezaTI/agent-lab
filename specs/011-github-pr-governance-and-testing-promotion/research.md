# Phase 0 Architectural Research: GitHub PR Governance, Dev-Server `/gitPull`, `FrontReviewer` & Production Promotion (`011`)

**Feature**: `011-github-pr-governance-and-testing-promotion`  
**Date**: 2026-12-09  
**Constitution Baseline**: `v1.1.0`

## 1. Protected-Branch Push Guard & GitHub REST Integration (`GitHostingPort`)

- **Decision**: Abstract all Git network pushes and Pull Request operations behind `GitHostingPort`, with a zero-dependency stdlib HTTPS `GitHubPullRequestAdapter` (using `urllib.request` against `https://api.github.com` + Vault-resolved token via `SecretProviderPort` and in-memory `GIT_CONFIG_*` `git push`) and a deterministic `InMemoryGitHostingDouble` for offline CI. Before executing ANY push, `assert_push_allowed(branch, protected_branches, force)` strictly blocks:
  - `force=True` (`--force` / `--force-with-lease` always forbidden),
  - any push whose target ref matches `master`, `main`, `testing`, or any branch in `registration.protected_branches` (case-insensitive).
- **Rationale**: Enforces `SC-001` and Constitution `v1.1.0` defense-in-depth server-side before a single Git packet leaves AgentLab, independently of GitHub branch protection rules.
- **Alternatives Considered**:
  - Calling `gh` CLI subprocesses: rejected because `gh` requires external CLI auth state and breaks deterministic offline CI and containerized minimal deployments.

## 2. Direct Development-Server `/gitPull` Deployment (`DevServerGitPullPort`)

- **Decision**: Support MAS-Consultores' real development-server workflow (`https://demo.<producto>.grupomasconsultores.cl/gitPull`) directly without provisioning separate preview infrastructure:
  - **`manual_assisted` mode**: returns the exact validated `/gitPull` URL and `feature_branch` name for 1-click developer selection, then records explicit confirmation (`confirm_manual_deployment(...)`) with optional `deployed_commit_sha`.
  - **`auto_http` mode**: validates `dev_server_base_url` against `EgressPolicyGuard` (blocking private/loopback/metadata IPs like `169.254.169.254` and plaintext `http://` in `production_mode=True`), resolves `dev_auth_secret_ref` from Vault, posts the validated non-protected `feature_branch` to `/gitPull`, redacts any response errors, and persists `DevServerDeploymentRecord`.
- **Rationale**: Zero extra servers, zero database dump pipelines, and immediate compatibility with how the team already validates features in development.

## 3. Conditional `FrontReviewerAgent` (Visual & Frontend Verification)

- **Decision**: Build `FrontReviewerAgent` behind two clean ports so live staging can run real headless browser captures + multimodal LiteLLM vision while offline CI stays 100% deterministic with zero browser binary requirement:
  1. **Automatic applicability gate**: matches `CodeChangeRevision.changed_files` against `registration.frontend_review_config.frontend_file_globs` (`.tsx`, `.jsx`, `.js`, `.css`, `.html`, `.mustache`, `.ctp`, `templates/**`, `views/**`). If `frontend_review_config.enabled` is false or zero files match (and `force_review=False`), immediately emits `FrontReviewReport(status="skipped_not_applicable")` consuming `0` browser time and `\$0.00` LLM cost.
  2. **`FrontendCapturePort`**: navigates to `dev_server_base_url + route` (validated by SSRF/egress guard; uses dedicated `dev_test_user_secret_ref` from Vault if login is required, never prod credentials) and collects:
     - `console_errors` (uncaught JS exceptions / console.error),
     - `failed_network_requests` (HTTP `>= 400` asset/API responses),
     - `dom_checks` (horizontal overflow, broken images, expected text/selector presence),
     - `screenshot_artifacts` (saved under trace-correlated artifact path with redaction metadata).
     On capture/login timeout or failure, returns `status="capture_error"` fail-closed (never silently approving).
  3. **`FrontVisionReviewerPort` (multimodal LLM with explicit `dom_only_fallback`)**: evaluates the screenshots + DOM/console/network summary against `change_request.summary`. If the configured LLM lacks vision capability (`vision_reviewer=None`), `FrontReviewerAgent` explicitly marks `vision_mode="dom_only_fallback"`, fails closed on any critical JS/network/DOM defect, and attaches screenshots for human visual verification in `012`.
- **Rationale**: Solves real frontend regressions (broken tables, JS errors, missing columns, mobile overflow) on `demo.<producto>.grupomasconsultores.cl/` without blocking backend-only changes or coupling CI to a headless Chrome binary.

## 4. 4-Eyes + Anti-TOCTOU (`expected_head_sha`) Production Promotion Gate

- **Decision**: `PromotionGateService.approve_and_promote(...)` enforces an atomic fail-closed checklist for `testing → master`:
  1. Target PR is open, `target_branch == registration.production_branch` (`"master"`), and `mergeable == True` (otherwise `MergeConflictError` / `409`).
  2. GitHub CI status is `"passed"`.
  3. Latest `DevServerVerificationReport` for this revision is `"passed"`.
  4. Latest `FrontReviewReport` for this revision is `"approved"` or `"skipped_not_applicable"` (never `"failed"`, `"changes_requested"`, or `"capture_error"`).
  5. **4-Eyes Separation**: `approver.role in {"approver", "platform_admin"}`, `approver.tenant_id == registration.tenant_id`, `approver.actor_id != change_request.requested_by`, AND `approver.actor_id != author_id`.
  6. **Branch-Scoped & Anti-TOCTOU `expected_head_sha`**: queries live `git_hosting.get_pull_request(pr_number).head_sha` immediately before calling `merge_pull_request(..., expected_head_sha=...)`. If live `head_sha != expected_head_sha`, persists an invalidated `PromotionDecision(outcome="invalidated_toctou")` and raises `ToctouConflictError` (`409`). Approvals granted for `testing` can NEVER be reused for `master`.
- **Rationale**: Prevents self-approval, unverified code promotion, and race conditions where new commits slip in after human review (`SC-003`/`SC-004`).

## 5. Non-Destructive `git revert` Rollback & Redacted Lifecycle Notifications

- **Decision**: `PullRequestGovernanceService.create_rollback_pr(...)` creates a clean rollback branch `revert/<short-sha>-<hex>` from the target branch (`testing` or `master`), executes `git revert --no-edit <merge_commit_sha>` inside an isolated workspace (or via `GitHostingPort.create_revert_branch`), pushes ONLY the rollback branch (`force=False`), opens a PR labeled `["rollback", "urgent"]` referencing the original `trace_id`, and dispatches redacted updates via `ChangeNotificationDispatcher` (`mas_ticketera`, `slack`, `web_console`).
- **Rationale**: Preserves complete Git history (zero `force-push`) while enabling rapid recovery (`SC-005`).

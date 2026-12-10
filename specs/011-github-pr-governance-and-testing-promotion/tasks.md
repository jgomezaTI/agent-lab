---
description: "Actionable, dependency-ordered task list for GitHub PR Governance, Dev-Server /gitPull Verification, FrontReviewer & Production Promotion (011)"
---

# Tasks: GitHub PR Governance, Dev-Server `/gitPull` Verification, `FrontReviewer` & Production Promotion

**Input**: Design documents from `/specs/011-github-pr-governance-and-testing-promotion/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (`v1.1.0` Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-005`.

**Organization**: Tasks are grouped by User Story (`US1`–`US4`) in priority order (P1 feature push & `/gitPull` dev-server deployment, P1 functional probes + conditional `FrontReviewerAgent`, P1 PR `feature → testing` & 4-eyes anti-TOCTOU `testing → master` promotion first; P2 `git revert` rollback & bidirectional redacted notifications next).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US4]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and `data-model.md` / `spec.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Contract Validation)

**Purpose**: Sync canonical `011` JSON Schema 2020-12 and OpenAPI 3.1 contracts into `contracts/` and add automated contract validation tests.

- [X] T001 Sync canonical `011` contract files from `specs/011-github-pr-governance-and-testing-promotion/contracts/` to `contracts/front-review-report.schema.json`, `contracts/pull-request-governance.schema.json`, and `contracts/pr-governance.openapi.json`
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_pr_governance_contracts.py` asserting byte-for-byte parity between `specs/011-github-pr-governance-and-testing-promotion/contracts/` and `contracts/`, JSON Schema 2020-12 `additionalProperties: false`, regex patterns (`^frv_[a-f0-9]{16}$`, `^prr_[a-f0-9]{16}$`, `^[a-f0-9]{40}$`, `^[a-f0-9]{64}$`), and OpenAPI 3.1 `$ref` + `requestBody` + exact schema parity (`14` schemas, including `/dev-verify` and `GET` read routes for `012`)

---

## Phase 2: Foundational (Core Models & Append-Only Governance Store)

**Purpose**: Define all `011` domain entities, error hierarchy, and SQLite WAL persistence with append-only triggers on `promotion_decisions`.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Create `backend/app/pr_governance/__init__.py` and implement dataclasses (`DevServerDeploymentRecord`, `FunctionalProbeCheck`, `DevServerVerificationReport`, `FrontendCaptureArtifact`, `FrontReviewReport`, `PullRequestRecord`, `PromotionDecision`, `RollbackPullRequest`, `ChangeLifecycleNotification`, and error hierarchy `PrGovernanceError`, `ProtectedBranchPushError`, `PrPermissionError`, `PromotionGateError`, `ToctouConflictError`, `DevServerEgressError`, `MergeConflictError`, `GitHubAuthError`) in `backend/app/pr_governance/models.py`
- [X] T004 [P] Implement SQLite WAL `SqlitePrGovernanceStore` (persisting `dev_deployments`, `dev_verifications`, `front_reviews`, `pull_requests`, `rollback_prs`, and append-only `promotion_decisions` with `BEFORE UPDATE`/`BEFORE DELETE` SQLite `ABORT` triggers, tenant-scoped queries, and clean connection closing) in `backend/app/pr_governance/store.py`

**Checkpoint**: Foundation ready — `US1`, `US2`, `US3`, and `US4` can now proceed cleanly.

---

## Phase 3: User Story 1 — Push gobernado de rama de feature y despliegue directo en desarrollo (`demo.<producto>/gitPull`) (Priority: P1) 🎯 MVP

**Goal**: Enforce server-side protected-branch push blocking (`master`, `main`, `testing`, zero `force-push`), authenticate GitHub pushes via Vault tokens in memory, and deploy the pushed feature branch directly onto `demo.<producto>.grupomasconsultores.cl/gitPull` in `auto_http` or `manual_assisted` mode under SSRF protection.

**Independent Test**: Push a `ready_for_pr` `CodeChangeRevision` through `GitHubPullRequestAdapter` / `InMemoryGitHostingDouble` and `DevServerDeploymentService`; verify `100%` blocking of direct push or `force-push` to `master`/`main`/`testing`, clean `auto_http` POST against a local `/gitPull` test server with Vault credentials, clean `manual_assisted` URL + human confirmation flow, SSRF/HTTP rejection in `production_mode`, and Constitution `v1.1.0` structured audit logs (`SC-001`, `SC-002`).

### Implementation for User Story 1

- [X] T005 [P] [US1] Implement `GitHostingPort`, `assert_push_allowed(...)` (strictly blocking `force=True` and any push targeting `master`, `main`, `testing`, or `protected_branches` before any Git network command), `render_pr_governance_body(...)` (forensic manifest with `request_id`, `trace_id`, `base_commit_sha`, `diff_digest`, Tier 1/2/3 & `FrontReviewer` verdicts, `total_cost_usd`, zero secrets/PII), `GitHubPullRequestAdapter` (stdlib HTTPS `api.github.com` + in-memory `GIT_CONFIG_*` `git push`, handling `401`/`403` cleanly as `GitHubAuthError` without token leaks), and deterministic `InMemoryGitHostingDouble` (supporting live `head_sha` updates, CI statuses, `mergeable` conflicts, and revert branch creation) in `backend/app/pr_governance/git_hosting.py`
- [X] T006 [US1] Implement `validate_dev_server_egress(...)` (reusing `_is_forbidden_ip` SSRF guard + HTTPS enforcement in `production_mode`), `DevServerGitPullPort`, `HttpDevServerGitPullAdapter`, `DevServerDeploymentService` (`deploy_feature_branch`, `confirm_manual_deployment` enforcing RBAC + tenant consistency + `ready_for_pr` state + structured audit logging), and `DevServerVerifier` (read-only HTTP health + JSON/API/`wsfunction` expected-field assertions with SSRF protection) in `backend/app/pr_governance/dev_server.py`

### Tests for User Story 1

- [X] T007 [P] [US1] Write unit tests in `backend/tests/unit/test_dev_server_and_front_reviewer.py` (part 1) covering `assert_push_allowed` blocking `master`/`main`/`testing` & `--force`, `DevServerDeploymentService` in both `auto_http` (real local HTTP `/gitPull` server double) and `manual_assisted` modes, `DevServerVerifier` detecting HTTP 200 + expected JSON column vs. HTTP 500 or missing field, SSRF/unlisted-host blocking, and structured audit emission (`SC-001`, `SC-002`)

**Checkpoint**: User Story 1 (MVP) complete — protected-branch push guard, `/gitPull` dev-server deployment, and functional probes verified.

---

## Phase 4: User Story 2 — Agente `FrontReviewer` visual y de frontend en el servidor de desarrollo (Priority: P1)

**Goal**: Automatically trigger `FrontReviewerAgent` when a revision touches frontend/UI files (`.tsx`, `.jsx`, `.js`, `.css`, `.html`, `.mustache`, `.ctp`, `templates/**`, `views/**`), cleanly skip (`skipped_not_applicable`) on backend-only diffs, capture screenshots + JS console errors + HTTP 4xx/5xx requests + DOM checks on `demo.<producto>.grupomasconsultores.cl/`, evaluate visual fidelity via multimodal LLM or explicit `dom_only_fallback`, and block promotion fail-closed on critical JS/HTTP/layout/capture errors.

**Independent Test**: Run `FrontReviewerAgent` across 4 cases: (1) backend-only diff → `skipped_not_applicable` (`$0.00`, zero captures), (2) frontend diff with injected JS `TypeError` or HTTP 500 asset or broken layout → `failed` / `changes_requested` with saved redacted screenshot artifact, (3) clean frontend diff with expected column rendered → `approved` under both multimodal vision reviewer and `dom_only_fallback`, and (4) dev login/capture timeout → `capture_error` fail-closed (`SC-003`).

### Implementation for User Story 2

- [X] T008 [US2] Implement `FrontendCapturePort`, `FrontendCaptureResult`, `FrontVisionReviewerPort`, `PlaywrightFrontendCaptureAdapter` (optional live adapter for Playwright when installed, using Vault `dev_auth_secret_ref` and SSRF-checked URLs), and `FrontReviewerAgent` (matching `changed_files` against `registration.frontend_review_config.frontend_file_globs`, skipping backend-only diffs as `skipped_not_applicable`, persisting SHA-256 screenshot artifacts correlated by `trace_id`, supporting `multimodal_llm` and explicit `dom_only_fallback`, failing closed on JS console errors, HTTP 4xx/5xx assets, layout defects, or `capture_error`, and emitting Constitution `v1.1.0` structured audit logs) in `backend/app/pr_governance/front_reviewer.py`

### Tests for User Story 2

- [X] T009 [P] [US2] Extend `backend/tests/unit/test_dev_server_and_front_reviewer.py` (part 2) verifying `FrontReviewerAgent` automatic trigger on frontend diffs (`.tsx`/`.mustache`/`.css`), `skipped_not_applicable` on backend-only diffs, JS console error & HTTP 500 asset blocking, multimodal visual approval/rejection, explicit `dom_only_fallback` when vision is unavailable, `capture_error` fail-closed on timeout/login failure, and `trace_id` screenshot artifact + audit persistence (`SC-003`)

**Checkpoint**: User Story 2 complete — conditional `FrontReviewerAgent` verified independently.

---

## Phase 5: User Story 3 — Pull Request `feature → testing` y Promoción Gobernada `testing → master` con 4-Eyes y Anti-TOCTOU (Priority: P1)

**Goal**: Open and track Pull Requests (`feature → testing` and `testing → master`) with full forensic governance manifests and zero secrets, and enforce `PromotionGateService` requiring simultaneously: green CI checks, passing dev-server verification, `approved` or `skipped_not_applicable` `FrontReviewReport`, 4-eyes separation (`approver != requester` and `approver != author`), branch-scoped `master` approval, and exact live anti-TOCTOU `expected_head_sha` validation (`409` invalidation on drift).

**Independent Test**: Run `PullRequestGovernanceService` and `PromotionGateService` across: (1) `feature → testing` PR opening with forensic manifest + zero secrets, (2) self-approval attempt on `testing → master` → `403` `PrPermissionError` + `denied_4eyes` decision, (3) missing/failing dev verification, `FrontReviewer`, or CI → `PromotionGateError` (`412`), (4) post-approval commit advancing `head_sha` → `ToctouConflictError` (`409`) + `invalidated_toctou` decision, (5) merge conflict (`mergeable=False`) → `MergeConflictError`, and (6) full pass → controlled merge to `master` with immutable `PromotionDecision` + structured audit logs (`SC-004`).

### Implementation for User Story 3

- [X] T010 [US3] Implement `PullRequestGovernanceService` (`publish_feature_pr`, `merge_testing_pr`, `open_promotion_pr`, `create_rollback_pr`) and `PromotionGateService` (`approve_and_promote`, `reject_promotion`) enforcing cross-entity tenant consistency, RBAC (`approver`/`platform_admin` for `master`), 4-eyes separation, green CI + dev-server + `FrontReviewer` preconditions, branch-scoped approval (never reusing `testing` approval for `master`), live anti-TOCTOU `expected_head_sha` validation, `merge_conflict` & `github_auth_error` handling, and Constitution `v1.1.0` structured audit emission in `backend/app/pr_governance/promotion.py`

### Tests for User Story 3

- [X] T011 [P] [US3] Write unit tests in `backend/tests/unit/test_pr_governance_and_promotion.py` verifying `feature → testing` PR forensic manifest (`trace_id`, `base_commit_sha`, `diff_digest`, `FrontReviewer` summary, zero secrets), 4-eyes self-approval denial, missing/failing CI or dev-probe or `FrontReviewer` rejection, anti-TOCTOU `expected_head_sha` invalidation, cross-branch approval reuse rejection, `merge_conflict` & `github_auth_error` handling, and clean `testing → master` promotion (`SC-004`)

**Checkpoint**: User Story 3 complete — PR governance and 4-eyes anti-TOCTOU production promotion verified.

---

## Phase 6: User Story 4 — Rollback gobernado (`git revert` PR) y notificaciones bidireccionales redactadas (Priority: P2)

**Goal**: Provide non-destructive rollback via `git revert` Pull Requests linked to the original `trace_id` (zero `force-push`) and dispatch redacted lifecycle notifications back to `mas_ticketera`, Slack, or Web Console.

**Independent Test**: Invoke `create_rollback_pr` on a merged `master` PR (and validate real `git revert --no-edit` on a local bare Git repo fixture) confirming zero `force-push`, clean revert PR with `rollback` label + `trace_id`, and redacted notifications dispatched to `mas_ticketera` and Slack channel adapters (`SC-005`).

### Implementation for User Story 4

- [X] T012 [P] [US4] Implement `NotificationChannelPort`, `InMemoryNotificationChannel`, `HttpWebhookNotificationChannel` (enforcing HTTPS/SSRF guard in `production_mode`), and `ChangeNotificationDispatcher` (sending redacted lifecycle updates for `dev_deployed`, `front_reviewed`, `pr_opened`, `merged_to_testing`, `promoted_to_master`, `rolled_back` with structured audit logging) in `backend/app/pr_governance/notifications.py` and finalize public exports in `backend/app/pr_governance/__init__.py`

### Tests for User Story 4

- [X] T013 [P] [US4] Extend `backend/tests/unit/test_pr_governance_and_promotion.py` with rollback PR tests (`create_rollback_pr` on `testing` and `master`, real local Git `git revert --no-edit` verification, `0` force-pushes) and `ChangeNotificationDispatcher` tests verifying redacted `mas_ticketera`/Slack/Web payloads (`SC-005`)

**Checkpoint**: User Story 4 complete — non-destructive `git revert` rollback and redacted notifications verified.

---

## Phase 7: Polish, Security Hardening, AST Boundary, E2E & Evaluation Suite

**Purpose**: Adversarial security regression tests, AST runtime boundary extension, full `009` + `010` + `011` end-to-end integration test, reproducible `SC-001`–`SC-005` report, and full `001`–`011` regression gate.

- [X] T014 [P] Extend `backend/tests/integration/test_runtime_boundary.py` to add `backend.app.pr_governance` and `pr_governance` to `forbidden_prefixes` for all runtime directories
- [X] T015 [P] Write dedicated security test suite in `backend/tests/security/test_pr_governance_security.py` verifying `SC-001`–`SC-005` adversarial controls: protected-branch push & `--force` blocking, SSRF blocking across `/gitPull`, `DevServerVerifier`, and `FrontReviewerAgent`, `GitHubAuthError` zero-token leakage, append-only `promotion_decisions` SQLite trigger immutability (`UPDATE`/`DELETE` aborted), cross-tenant denial, and zero plaintext secrets in PR bodies/notifications/audit logs
- [X] T016 [P] Write end-to-end integration test in `backend/tests/integration/test_pr_governance_e2e.py` exercising the complete Scenario 2 flow (`009` Vault + Repo Registry + Intake + Workspace → `010` `CodeChangeEngine` `ready_for_pr` → `011` push feature branch + `/gitPull` dev deploy + functional HTTP/API probe + `FrontReviewerAgent` visual review + PR `feature → testing` + merge + PR `testing → master` + 4-eyes anti-TOCTOU promotion + `git revert` rollback + notifications + full correlated `trace_id` audit timeline)
- [X] T017 Write reproducible evaluation suite in `backend/tests/evals/test_pr_governance_eval_suite.py` verifying `SC-001`–`SC-005` and writing `evals/reports/011-pr-governance-and-front-reviewer.md`
- [X] T018 Run full regression suite (`.venv/bin/pytest -q`) verifying `100%` of `001`–`011` tests pass with zero regressions and fresh `evals/reports/011-pr-governance-and-front-reviewer.md`

---

## Dependencies & Execution Order

- **Phase 1 (Setup)**: `T001` → `T002`.
- **Phase 2 (Foundational)**: `T003` and `T004` run in parallel after Phase 1.
- **Phase 3 (US1)**, **Phase 4 (US2)**, **Phase 6 (`T012`)**: `T005`, `T006`, `T008`, `T012` have distinct files and can be built cleanly in parallel after Phase 2.
- **Phase 5 (US3 — `T010`)**: Integrates `git_hosting.py`, `dev_server.py`, `front_reviewer.py`, and `notifications.py`.
- **Phase 7 (Polish & Evals)**: `T014`, `T015`, `T016` run in parallel → `T017` → final `T018`.

---

## Phase 8: Convergence

**Purpose**: Close remaining gaps detected by `/speckit-converge` against `T010`, `FR-008`, and Constitution `v1.1.0`.

- [X] T019 [US3] Implement `PromotionGateService.reject_promotion(...)` in `backend/app/pr_governance/promotion.py` enforcing approver RBAC, tenant isolation, persisting an immutable `PromotionDecision(outcome="rejected")` + Constitution `v1.1.0` structured audit record, updating `PullRequestRecord.status="closed"`, and dispatching a redacted lifecycle notification, with unit tests in `backend/tests/unit/test_pr_governance_and_promotion.py` (`T010`/`FR-008`, finding `CV-01`)
- [X] T020 [P] [US2] Enforce RBAC role checks (`operator`/`customer_admin`/`platform_admin`/`approver`) with Constitution `v1.1.0` structured `denied` audit logging in `FrontReviewerAgent.review` (`backend/app/pr_governance/front_reviewer.py`) and `DevServerVerifier.run_probes` (`backend/app/pr_governance/dev_server.py`), emit structured audit on the missing-`dev_server_base_url` `capture_error` path, and add unit tests in `backend/tests/unit/test_dev_server_and_front_reviewer.py` (`FR-008`, finding `CV-02`)

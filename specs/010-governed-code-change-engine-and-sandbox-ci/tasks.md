---
description: "Actionable, dependency-ordered task list for Governed Code-Change Engine & Multi-Tier Local/CI Verification (010)"
---

# Tasks: Governed Code-Change Engine & Multi-Tier Local/CI Verification

**Input**: Design documents from `/specs/010-governed-code-change-engine-and-sandbox-ci/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (`v1.1.0` Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-004`.

**Organization**: All three user stories (`US1`, `US2`, `US3`) are Priority P1 and are ordered along their natural execution dependency chain (`US3` deterministic diff guards & reviewers → `US2` Tier 1/Tier 2 verification orchestrator → `US1` bounded `CodeChangeEngine` integrating them) so each component is independently testable before full orchestration.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US3]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and `data-model.md` / `spec.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Contract Validation)

**Purpose**: Sync canonical `010` JSON Schema 2020-12 and OpenAPI 3.1 contracts into `contracts/` and add automated contract validation tests.

- [X] T001 Sync canonical `010` contract files from `specs/010-governed-code-change-engine-and-sandbox-ci/contracts/` to `contracts/verification-profile.schema.json`, `contracts/code-change-revision.schema.json`, and `contracts/code-change-engine.openapi.json`
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_code_change_contracts.py` asserting byte-for-byte parity between `specs/010-governed-code-change-engine-and-sandbox-ci/contracts/` and `contracts/`, JSON Schema 2020-12 `additionalProperties: false`, regex patterns (`^rev_[a-f0-9]{16}$`, `^pcr_[a-f0-9]{16}$`, `^sha256:[a-f0-9]{64}$`, `^[a-f0-9]{40}$`), and OpenAPI 3.1 `$ref` + `requestBody` + exact schema parity

---

## Phase 2: Foundational (Core Models & Append-Only Revision Store)

**Purpose**: Define immutable domain models and append-only SQLite WAL revision storage shared across all `010` components.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Create `backend/app/code_change/__init__.py` and implement core dataclasses and validators (`VerificationProfile`, `CodeChangeBudget`, `DiffGuardFinding`, `DiffGuardResult`, `VerificationReport`, `ReviewVerdict`, `LlmCallTelemetry`, `FileEditOperation`, `PatchProposal`, `CodeChangeRevision`, `CodeChangeError`, `CodeChangePermissionError`, `CodeChangeValidationError`, `PatchApplyError`) in `backend/app/code_change/models.py`
- [X] T004 [P] Implement append-only SQLite WAL `SqliteCodeChangeStore` (with `BEFORE UPDATE` and `BEFORE DELETE` SQLite `ABORT` triggers, `UNIQUE(request_id, revision_number)`, `next_revision_number(...)`, `save_revision(...)`, tenant-scoped `get_revision(...)` / `list_revisions(...)`, and deterministic connection cleanup) in `backend/app/code_change/store.py`

**Checkpoint**: Foundation ready — `US3`, `US2`, and `US1` can now proceed cleanly.

---

## Phase 3: User Story 3 — Deterministic `DiffScopeGuard` & Mandatory Security/Optimization Reviewers (Priority: P1)

**Goal**: Block 100% of out-of-scope edits, `forbidden_paths`, hardcoded secrets, unsafe PHP/Python/JS execution or interpolated SQL sinks, destructive DDL (`high_risk_migration`), and unauthorized test deletions deterministically before code execution or PR readiness, followed by mandatory Security and Optimization reviewers.

**Independent Test**: Inject out-of-scope paths, `forbidden_paths` edits, hardcoded secrets (`sk-...`, `ghp_...`), PHP `shell_exec(...)` / raw SQL interpolation, `DROP TABLE` / `TRUNCATE` / `DELETE` without `WHERE`, and test-file deletion into real unified diffs; verify `DiffScopeGuard` blocks 100% fail-closed with file/line findings and passes clean parameterized diffs (`SC-001`).

### Implementation for User Story 3

- [X] T005 [P] [US3] Implement deterministic `DiffScopeGuard` in `backend/app/code_change/diff_guard.py` parsing real unified `git diff` headers/hunks and blocking fail-closed: (a) paths outside `allowed_paths` or matching `forbidden_paths` via `009` `PathPolicyEvaluator`, (b) `max_changed_files` / `max_changed_lines` breaches, (c) hardcoded secrets/credentials, (d) unsafe PHP/Python/JS/TS sinks (`eval`, `exec`, `shell_exec`, `system`, `passthru`, `proc_open`, `popen`, `subprocess.*shell=True`, `os.system`, raw interpolated SQL), (e) destructive DDL/DML (`DROP TABLE`, `DROP DATABASE`, `TRUNCATE`, `DELETE FROM` without `WHERE`) flagged as `high_risk_migration`, and (f) deletion of existing test files unless `allow_test_deletion=True`
- [X] T006 [P] [US3] Implement `CodeDiffReviewerPort`, `DeterministicSecurityDiffReviewer`, `DeterministicOptimizationDiffReviewer`, and `LlmDiffReviewerAdapter` (wrapping `ResilientLLMClient` with pre-LLM redaction and cost/latency telemetry) in `backend/app/code_change/reviewers.py`

### Tests for User Story 3

- [X] T007 [P] [US3] Write unit tests in `backend/tests/unit/test_diff_scope_guard.py` verifying 100% fail-closed blocking of out-of-scope paths, `forbidden_paths`, budget overflow, hardcoded secrets, unsafe PHP/Python/JS sinks, destructive DDL (`high_risk_migration`), unauthorized test deletions, and clean approval of safe diffs plus Security/Optimization reviewer verdicts (`SC-001`)

**Checkpoint**: User Story 3 complete — deterministic diff guards and reviewers verified independently.

---

## Phase 4: User Story 2 — Tier 1 Mandatory Fast Sandbox & Optional Tier 2 CI/Docker Verification (Priority: P1)

**Goal**: Execute mandatory fast Tier 1 syntax/lint + targeted unit tests in a strictly sanitized subprocess environment (`<= 120s`, zero secret env exposure, clean timeout kill) and optional Tier 2 delegation (`none` by default for products verified directly on their development server in `011`, or `local_docker_compose` / `github_actions_ci` when configured).

**Independent Test**: Run `VerificationOrchestrator` with (a) real local Tier 1 subprocess tests verifying secret env stripping and infinite-loop timeout termination (`timed_out`), (b) `tier2_runner="none"` passing cleanly, and (c) `LocalDockerComposeTier2Runner` + `GitHubActionsTier2Runner` (with offline doubles) verifying fail-closed blocking on integration failure or timeout (`SC-002`).

### Implementation for User Story 2

- [X] T008 [US2] Implement `VerificationRunnerPort`, `SubprocessTier1Runner` (strictly sanitized env stripping `AGENTLAB_*`/`AWS_*`/`GITHUB_*`/`LITELLM_*`/`DB_*`/`*_SECRET*`/`*_TOKEN*`/`*_KEY*`, zero `shell=True`, timeout `<= 120s` terminating process groups as `timed_out`, redacted log excerpts), `LocalDockerComposeTier2Runner`, `GitHubActionsTier2Runner`, and `VerificationOrchestrator` in `backend/app/code_change/verification.py`

### Tests for User Story 2

- [X] T009 [P] [US2] Write unit tests in `backend/tests/unit/test_verification_orchestrator.py` verifying real Python Tier 1 execution (`py_compile` + `unittest`), secret env-var stripping, hung infinite-loop subprocess killed cleanly as `timed_out`, `tier2_runner="none"` skip-pass behavior, and `local_docker_compose` + `github_actions_ci` pass/fail/timeout blocking (`SC-002`)

**Checkpoint**: User Story 2 complete — sandboxed Tier 1 and optional Tier 2 verification verified independently.

---

## Phase 5: User Story 1 — Bounded `CodeChangeEngine`, Patch Application & Self-Repair Loop (Priority: P1) 🎯 MVP

**Goal**: Orchestrate bounded multi-agent patch planning, safe in-workspace patch application (`git apply --check` / structured edits + automatic reset on failure/guard violation), `DiffScopeGuard`, Tier 1/Tier 2 verification, Security/Optimization reviews, bounded self-repair (`<= max_iterations`) strictly within `max_cost_usd`, immutable revision persistence, and Constitution `v1.1.0` structured audit logs.

**Independent Test**: Run `CodeChangeEngine` on an isolated `009` feature workspace fixture covering: (a) happy-path patch + unit test producing `ready_for_pr` with verifiable `git apply --check` diff & SHA-256 `diff_digest`, (b) unit-test failure in iteration 1 repaired cleanly in iteration 2 within `max_cost_usd`, (c) stale patch `git apply` conflict triggering clean workspace reset & escalation to `needs_human_intervention`, and (d) tight `max_cost_usd` halting before overshoot at `budget_exhausted` (`SC-003`, `SC-004`).

### Implementation for User Story 1

- [X] T010 [US1] Implement `PatchGeneratorPort`, `LlmPatchGeneratorAdapter` (wrapping `ResilientLLMClient` with pre-LLM redaction), and `CodeChangeEngine` in `backend/app/code_change/engine.py` (updating exports in `backend/app/code_change/__init__.py`) enforcing RBAC (`operator`/`customer_admin`/`platform_admin`) + tenant isolation (`actor.tenant_id == registration.tenant_id`), safe patch apply + `git reset --hard HEAD && git clean -fd` rollback on conflict or guard failure, canonical `git diff HEAD` & SHA-256 `diff_digest`, `DiffScopeGuard` → `VerificationOrchestrator` → `SecurityReviewer`/`OptimizationReviewer`, bounded self-repair (`<= max_iterations`) with pre-call `max_cost_usd` ceiling (`budget_exhausted`), immutable revision persistence, and Constitution `v1.1.0` `trace_id` structured audit logging

### Tests & AST Boundary for User Story 1

- [X] T011 [P] [US1] Write unit tests in `backend/tests/unit/test_code_change_engine.py` verifying happy-path patch + unit tests (`ready_for_pr`, verifiable `git apply --check`, SHA-256 `diff_digest`, `base_commit_sha`, per-role LLM telemetry), bounded self-repair recovering from a failing unit test in iteration 2 within `max_cost_usd`, stale `git apply` conflict recovery + escalation to `needs_human_intervention`, pre-call `max_cost_usd` halt at `budget_exhausted`, and RBAC/cross-tenant denial with structured audit logging (`SC-003`, `SC-004`)
- [X] T012 [P] [US1] Extend `backend/tests/integration/test_runtime_boundary.py` to add `backend.app.code_change` and `code_change` to `forbidden_prefixes` for all runtime directories

**Checkpoint**: User Story 1 (MVP) complete — full governed code-change engine verified independently.

---

## Phase 6: Polish, Security Hardening, E2E & Evaluation Suite

**Purpose**: Adversarial security regression tests, end-to-end `009` + `010` integration test, reproducible `SC-001`–`SC-004` evaluation report, and full `001`–`010` regression gate.

- [X] T013 [P] Write dedicated security test suite in `backend/tests/security/test_code_change_security.py` verifying `100%` fail-closed blocking across all adversarial diff injections (`SC-001`), zero secret env leakage into Tier 1 subprocesses, `high_risk_migration` halt, SQLite append-only `code_change_revisions` immutability (`UPDATE`/`DELETE` aborted by triggers), and clean workspace rollback after blocked patches
- [X] T014 [P] Write end-to-end integration test in `backend/tests/integration/test_code_change_e2e.py` exercising `009` + `010` end-to-end: Vault secret → Repo Registration → `ChangeIntakeRouter` → `GitWorkspaceManager.prepare_workspace` → `CodeChangeEngine.run` (`ready_for_pr` revision with real `git diff` + passing Tier 1 unit tests + Security/Optimization approval) → workspace cleanup → correlated `trace_id` structured audit timeline
- [X] T015 Write reproducible evaluation suite in `backend/tests/evals/test_code_change_eval_suite.py` verifying `SC-001`–`SC-004` and generating `evals/reports/010-governed-code-change-engine.md`
- [X] T016 Run full regression suite (`.venv/bin/pytest -q`) verifying `100%` of `001`–`010` tests pass with zero warnings/regressions and up-to-date `evals/reports/010-governed-code-change-engine.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Starts immediately (`T001` → `T002`).
- **Phase 2 (Foundational)**: Depends on Phase 1; `T003` and `T004` run in parallel.
- **Phase 3 (US3 — `DiffScopeGuard` & Reviewers)** and **Phase 4 (US2 — Verification Orchestrator)**: Independent of each other after Phase 2 (`T005`, `T006`, `T008` can run concurrently).
- **Phase 5 (US1 — `CodeChangeEngine`)**: Depends on Phases 2, 3, and 4 (`T010`, then `T011` & `T012` in parallel).
- **Phase 6 (Polish & Evals)**: Depends on Phase 5 (`T013` & `T014` in parallel → `T015` → final `T016`).

---

## Phase 7: Convergence

**Purpose**: Close remaining defense-in-depth and adapter test-coverage gaps detected by `/speckit-converge`.

- [X] T017 [US1] Enforce cross-entity tenant consistency (`actor.tenant_id == registration.tenant_id == change_request.tenant_id == workspace.tenant_id`) inside `CodeChangeEngine.run` with Constitution `v1.1.0` structured `denied` audit emission in `backend/app/code_change/engine.py`, and add a cross-tenant confused-deputy test in `backend/tests/unit/test_code_change_engine.py` (Constitution III, finding `CV-01`)
- [X] T018 [P] [US3] Add offline unit tests for `LlmPatchGeneratorAdapter` and `LlmDiffReviewerAdapter` (with mock `llm_client`) verifying pre-LLM secret redaction, strict JSON parsing, cost/latency telemetry recording, and fail-closed `changes_requested` fallback on malformed reviewer output in `backend/tests/unit/test_code_change_engine.py` (`FR-001`/`FR-004`, finding `CV-02`)

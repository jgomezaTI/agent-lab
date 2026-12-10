---
description: "Actionable, dependency-ordered task list for Git Repository Registry, Encrypted App Vault & Change Intake Routing (009)"
---

# Tasks: Git Repository Registry, Encrypted App Vault & Change Intake Routing

**Input**: Design documents from `/specs/009-git-repo-registry-and-change-intake/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (`v1.1.0` Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-004`.

**Organization**: Tasks are grouped by User Story (`US1`–`US4`) in priority order (P1 Repository Registry, Encrypted App/External Vault, Ephemeral Authenticated Git Workspaces + `repository-mapper` first; P2 `ChangeIntakeRouter` & Governed Queue next) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US4]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and `data-model.md` / `spec.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Contract Validation)

**Purpose**: Sync canonical `009` JSON Schema 2020-12 and OpenAPI 3.1 contracts into `contracts/` and add automated contract validation tests.

- [X] T001 Sync canonical `009` contract files from `specs/009-git-repo-registry-and-change-intake/contracts/` to `contracts/repository-registration.schema.json`, `contracts/vault-secret-metadata.schema.json`, `contracts/product-change-request.schema.json`, and `contracts/repo-registry-and-intake.openapi.json`
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_repo_registry_and_vault_contracts.py` asserting byte-for-byte parity between `specs/009-git-repo-registry-and-change-intake/contracts/` and `contracts/`, JSON Schema 2020-12 `additionalProperties: false`, required metadata fields (`version_token`, `created_at`, `updated_at`), tenant-namespaced secret regex (`^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$`), required ID patterns (`^[a-z0-9][a-z0-9._-]{1,63}$`, `^pcr_[a-f0-9]{16}$`, `^sha256:[a-f0-9]{16,64}$`), and OpenAPI 3.1 `$ref` + `requestBody` integrity on all `POST`/`PUT`/`PATCH` paths plus `409` conflict responses

---

## Phase 2: Foundational (Constitution `v1.1.0` Structured Audit Store, Vault Models & Path/Branch Policy)

**Purpose**: Build the append-only structured audit store required by Constitution `v1.1.0` and the core domain models/validators shared across all user stories while respecting AST trust boundaries.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Implement Constitution `v1.1.0` `StructuredAuditRecord`, canonical JSON `compute_state_digest(...)` (`sha256:...`), and append-only SQLite WAL `SqliteStructuredAuditStore` (with `BEFORE UPDATE` and `BEFORE DELETE` SQLite `ABORT` triggers, `append(...)`, `query_events(...)` filtering by `trace_id`/`actor_id`/`tenant_id`/`product_id`/`action`/`outcome`, redacted JSONL export, and optional `InMemoryAuditSink` forwarding) in `backend/app/audit/structured.py`
- [X] T004 [P] Create `backend/app/vault/__init__.py`, define `VaultSecretMetadata`, `VaultActorContext`, and Vault error hierarchy (`VaultError`, `VaultMasterKeyError`, `VaultPermissionError`, `VaultValidationError`, `VaultIntegrityError`) in `backend/app/vault/models.py`, and define `SecretVaultBackendPort` in `backend/app/vault/ports.py`
- [X] T005 [P] Create `backend/app/repo_registry/__init__.py`, define domain dataclasses (`FrontendReviewConfig`, `ProductRepositoryRegistration`, `EphemeralGitWorkspace`, `ProductChangeRequest`, `IntakeDecision`, `RepoRegistryError`, `RepoValidationError`, `RepoPermissionError`, `RepoConflictError`, `ChangeRequestTransitionError`) in `backend/app/repo_registry/models.py`, and implement branch-name validation (flexible non-protected feature names strictly blocking `master`/`main`/`testing` and unsafe ref characters), repository/dev-server URL + literal-secret rejection, and `PathPolicyEvaluator` (`forbidden_paths` absolute precedence over `allowed_paths` + built-in safety defaults) in `backend/app/repo_registry/path_policy.py`

**Checkpoint**: Foundation ready — `US1`, `US2`, `US3`, and `US4` can now proceed in priority order.

---

## Phase 3: User Story 1 — Declarative Git Repository Registry with Protected Branches `master` & `testing` (Priority: P1) 🎯 MVP

**Goal**: Provide a versioned, tenant-isolated SQLite WAL registry of product Git repositories enforcing `master`/`testing` branch protection, `forbidden_paths > allowed_paths`, Vault token reference enforcement (zero plaintext secrets), development server (`/gitPull`) + frontend review configuration, optimistic concurrency (`version_token`), RBAC, and structured audit emission.

**Independent Test**: Register two repositories (`masclientadmin` and `mas_ticketera`) with `production_branch="master"`, `testing_branch="testing"`, differentiated `allowed_paths`/`forbidden_paths`, and `dev_server_base_url` (`/gitPull`); verify fail-closed rejection of literal tokens (`ghp_...`, `https://user:pass@...`), HTTP URLs in `production_mode`, protected-branch write overrides, stale `version_token` (`409`), and complete `before_digest`/`after_digest` audit trails (`SC-001`).

### Implementation for User Story 1

- [X] T006 [P] [US1] Implement `SqliteRepoRegistryStore` (SQLite WAL persistence for `repository_registrations` and `product_change_requests` with optimistic `version_token` enforcement and composite `(tenant_id, product_id, repo_id)` keys) in `backend/app/repo_registry/store.py`
- [X] T007 [US1] Implement `ProductRepositoryRegistryService` (`register_repository`, `update_repository`, `get_repository`, `list_repositories`, `disable_repository`) enforcing RBAC (`operator`/`customer_admin` scoped to own tenant; `end_user` denied `403`), literal-secret & HTTP rejection in `production_mode`, SSRF validation on `dev_server_base_url`, immutable protected branches (`master`/`main`/`testing`), optimistic concurrency (`RepoConflictError`), and structured Constitution `v1.1.0` audit emission in `backend/app/repo_registry/registry.py`

### Tests for User Story 1

- [X] T008 [P] [US1] Write unit tests in `backend/tests/unit/test_repo_registry_and_workspace.py` covering repository registration for multiple products (`masclientadmin`, `mas_ticketera`), `dev_server_base_url` + `/gitPull` + `frontend_review_config`, `forbidden_paths` precedence over `allowed_paths`, literal-secret & insecure HTTP rejection in `production_mode`, protected-branch locking, optimistic `version_token` conflicts, cross-tenant/RBAC denial, and `before_digest`/`after_digest` structured audit verification (`SC-001`)

**Checkpoint**: User Story 1 (MVP) complete — governed multi-product Git repository registry verified independently.

---

## Phase 4: User Story 2 — Unified Encrypted App Vault & External Vault Management (Priority: P1)

**Goal**: Deliver `SecretVaultService` implementing `SecretProviderPort` plus write/rotate/revoke/metadata operations backed by `EncryptedSqliteVaultBackend` (self-contained Encrypt-then-MAC SQLite WAL) and `HashiCorpVaultManagementBackend` (HTTPS KV v2), ensuring zero plaintext secrets in SQLite/API responses/logs and strict tenant isolation.

**Independent Test**: Store and rotate secrets via `SecretVaultService` with `EncryptedSqliteVaultBackend` and test `HashiCorpVaultManagementBackend` against a local HTTPS/HTTP double; inspect the raw `vault.db` bytes verifying `0` plaintext secret occurrences, verify `get_metadata`/`list_metadata`/`put_secret`/`rotate_secret` return `VaultSecretMetadata` only (never raw values), verify immediate cache invalidation on rotation, verify fail-closed startup when `AGENTLAB_VAULT_MASTER_KEY` is missing in `production_mode`, and verify `403` denial for `end_user` or cross-tenant callers (`SC-002`).

### Implementation for User Story 2

- [X] T009 [P] [US2] Implement `EncryptedSqliteVaultBackend` (exported also as alias `EncryptedLocalVaultBackend` in `backend/app/vault/__init__.py`; SQLite WAL `vault_secrets_meta` + `vault_secret_envelopes`, Encrypt-then-MAC HMAC-SHA256 authenticated stream cipher with domain-separated `enc_key`/`mac_key`, fresh CSPRNG `secrets.token_bytes(16)` nonce per write/rotation, fail-closed `VaultMasterKeyError` when master key is missing or `< 32` chars in `production_mode=True` / `< 16` chars in dev/test, and tamper detection raising `VaultIntegrityError`) in `backend/app/vault/sqlite_backend.py`
- [X] T010 [P] [US2] Implement `HashiCorpVaultManagementBackend` (stdlib KV v2 `GET`/`POST`/`DELETE` wrapper enforcing HTTPS/TLS in `production_mode=True` with redacted error handling and metadata projection) in `backend/app/vault/external_backend.py`
- [X] T011 [US2] Implement `SecretVaultService` (implementing `SecretProviderPort.resolve(...)` + write-only `put_secret`, `rotate_secret`, `revoke_secret`, `get_metadata`, `list_metadata` enforcing strict tenant-namespaced `secret://<tenant_id>/...` refs, tenant-scoped RBAC denying `end_user` and cross-tenant callers without existence oracle, TTL cache with immediate invalidation on rotate/revoke, and redacted Constitution `v1.1.0` structured audit emission) in `backend/app/vault/service.py`

### Tests for User Story 2

- [X] T012 [P] [US2] Write unit tests in `backend/tests/unit/test_vault_service.py` verifying encrypted-at-rest persistence (`0` plaintext bytes in `vault.db`), write-only metadata responses, rejection of unscoped 1-segment refs (`secret://token`), secret rotation with monotonic versions and immediate cache invalidation, `VaultIntegrityError` on ciphertext tampering, `VaultMasterKeyError` fail-closed (`< 32` chars in `production_mode=True`, `< 16` in dev), cross-tenant & `end_user` `403` denial without leaking existence, and `HashiCorpVaultManagementBackend` KV v2 round-trip (`SC-002`)

**Checkpoint**: User Story 2 complete — encrypted self-contained App Vault and external HashiCorp Vault management verified independently.

---

## Phase 5: User Story 3 — Authenticated Ephemeral Git Workspaces & Static `repository-mapper` Integration (Priority: P1)

**Goal**: Provide `GitWorkspaceManager` to clone registered repositories into isolated ephemeral workspaces using in-memory `GIT_CONFIG_*` credentials (zero `.git/config` or `argv` leaks), check out flexible non-protected feature branches over `testing` `HEAD`, run `packages/repository-mapper` statically without executing target repo code, record exact `base_commit_sha`, and guarantee cleanup.

**Independent Test**: Run `GitWorkspaceManager.prepare_workspace(...)` against a local bare Git repository fixture with `master` and `testing` branches; verify isolated checkout on a flexible feature branch (e.g. `feat/reporte-columna-rut`), verify `ApplicationGraph` generation with exact `base_commit_sha`, inspect `.git/config` confirming `0` embedded tokens, verify fail-closed rejection of protected branches (`master`/`main`/`testing`) before invoking `git`, verify credential redaction & partial cleanup on clone failure, and confirm `cleanup()` removes the workspace directory cleanly (`SC-003`).

### Implementation for User Story 3

- [X] T013 [US3] Implement `GitWorkspaceManager` (`prepare_workspace`, `cleanup_workspace`, context-manager support) using in-memory `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_0=http.extraHeader`/`GIT_CONFIG_VALUE_0` credential injection (`GIT_TERMINAL_PROMPT=0`), validating non-protected feature branch names before running `git`, invoking `packages/repository-mapper` statically (`RepositoryScope`, `scan_repository`, `build_application_graph`) with `forbidden_paths` exclusions, redacting any Git errors via `redact_text`, guaranteeing cleanup on error, and emitting structured audit logs in `backend/app/repo_registry/workspace.py`

### Tests for User Story 3

- [X] T014 [P] [US3] Extend `backend/tests/unit/test_repo_registry_and_workspace.py` with local bare Git repository fixtures verifying ephemeral feature-branch creation over `testing`, exact `base_commit_sha` provenance, static `ApplicationGraph` artifact generation, `0` tokens in `.git/config`, fail-closed rejection of `master`/`main`/`testing` and invalid refs, failed-clone error redaction + partial directory cleanup, and guaranteed workspace deletion on `cleanup()` (`SC-003`)
- [X] T015 [P] [US3] Extend `backend/tests/integration/test_runtime_boundary.py` to add `backend.app.repo_registry` and `repo_registry` to `forbidden_prefixes` for all runtime directories and assert `backend/app/vault/` imports zero control-plane or `repository_mapper` modules

**Checkpoint**: User Story 3 complete — authenticated ephemeral workspaces with static AST mapping and strict runtime boundary verified.

---

## Phase 6: User Story 4 — `ChangeIntakeRouter` & Governed `ProductChangeRequest` Queue (Priority: P2)

**Goal**: Classify inbound requests from chat, `mas-ticketera`, Slack, or API into `knowledge_query`, `mcp_operation`, or `product_code_change` without generating code inline, persisting governed `ProductChangeRequest` records with `trace_id`, state-machine transitions, and `>= 95%` routing accuracy on a reproducible evaluation dataset.

**Independent Test**: Feed documentation queries, existing-capability MCP requests (e.g. `save_custom_report`), and missing-feature product code-change requests (including `mas-ticketera` ticket references) into `ChangeIntakeRouter`; verify deterministic classification, persistent `ProductChangeRequest` creation in `intake_queued` with safe `suggested_feature_branch` and `affected_area_hint`, valid/invalid state-machine transitions, `>= 95%` accuracy on `evals/datasets/009_change_intake_eval.json`, and 100% structured audit coverage (`SC-004`).

### Implementation for User Story 4

- [X] T016 [US4] Implement `IntakeClassifierPort`, `DeterministicIntakeClassifier`, `ChangeIntakeRouter`, and `ProductChangeRequestService` (`route_request`, `create_change_request`, `get_change_request`, `list_change_requests`, `transition_status`) enforcing tenant/product scoping, secret/PII redaction on descriptions, state-machine validation (`intake_queued`, `workspace_ready`, `workspace_error`, `in_progress`, `awaiting_pr_review`, `in_testing`, `promoted`, `rejected`, `cancelled`), optimistic `version_token`, and structured audit logging in `backend/app/repo_registry/intake.py`

### Tests & Evaluation for User Story 4

- [X] T017 [P] [US4] Write unit tests in `backend/tests/unit/test_change_intake_router.py` verifying routing across `knowledge_query`, `mcp_operation`, and `product_code_change`, `external_ticket_ref` preservation, `affected_area_hint` detection (`backend`/`frontend`/`fullstack`), valid and invalid state transitions (`ChangeRequestTransitionError`), tenant isolation, and structured audit trail
- [X] T018 [P] [US4] Create representative change-intake evaluation dataset (`>= 24` scenarios across `masclientadmin`, `mas_ticketera`, and `sgd_emin` covering documentation, existing MCP tools, and backend/frontend/fullstack product code changes) in `evals/datasets/009_change_intake_eval.json`
- [X] T019 [US4] Write reproducible evaluation suite in `backend/tests/evals/test_change_intake_eval_suite.py` validating `>= 95%` routing accuracy and `100%` `trace_id` structured audit coverage on `evals/datasets/009_change_intake_eval.json`, writing `evals/reports/009-git-repo-registry-and-change-intake.md` (`SC-004`)

**Checkpoint**: User Story 4 complete — intake classification, governed `ProductChangeRequest` queue, and `>= 95%` accuracy evaluation verified.

---

## Phase 7: Polish, Security Hardening & End-to-End Verification

**Purpose**: Cross-cutting security regression tests, end-to-end integration test across Vault + Registry + Intake + Workspace + Audit, and full `001`–`009` regression gate.

- [X] T020 [P] Write dedicated security test suite in `backend/tests/security/test_vault_and_repo_security.py` verifying `SC-001` & `SC-002`: branch command-injection attempts (`../master`, `; rm -rf`, `$(id)`), plaintext secret injection in URLs/descriptions, cross-tenant Vault & repo denial without oracle leaks, SQLite append-only audit immutability (`UPDATE`/`DELETE` aborted by triggers), and raw disk byte scans of `vault.db`, `repo_registry.db`, and `audit.db` asserting `0` plaintext secret leaks
- [X] T021 [P] Write end-to-end integration test in `backend/tests/integration/test_repo_registry_intake_e2e.py` exercising the full `009` workflow: store Git token in `SecretVaultService` → register repository (`masclientadmin` with `master`/`testing` + `demo.*` `/gitPull`) → route inbound change request through `ChangeIntakeRouter` → prepare ephemeral feature workspace & static `ApplicationGraph` via `GitWorkspaceManager` → transition request `intake_queued → workspace_ready` → cleanup workspace → verify complete `trace_id`-correlated structured audit timeline in `SqliteStructuredAuditStore`
- [X] T022 Run full regression suite (`.venv/bin/python -m unittest discover -s backend/tests -p "test_*.py"`) and verify all `001`–`009` suites pass with zero regressions and fresh `evals/reports/009-git-repo-registry-and-change-intake.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: Starts immediately (`T001` → `T002`).
- **Phase 2 (Foundational)**: Depends on Phase 1; `T003`, `T004`, `T005` run cleanly in parallel and unblock all User Stories.
- **Phase 3 (US1 — Repo Registry)**, **Phase 4 (US2 — Vault)**: Independent of each other after Phase 2 (`T006`–`T008` and `T009`–`T012` can execute in parallel).
- **Phase 5 (US3 — Ephemeral Git Workspaces)**: Depends on `US1` (`T007`) and `US2` (`T011`) because `GitWorkspaceManager` resolves tokens from `SecretVaultService` and reads registrations from `ProductRepositoryRegistryService`.
- **Phase 6 (US4 — Change Intake Router)**: Depends on `US1` (`T006`, `T007`) for repository validation and `ProductChangeRequest` persistence.
- **Phase 7 (Polish & E2E)**: Depends on `US1`–`US4` completion (`T020` & `T021` parallel, then final `T022`).

### Parallel Opportunities

- Phase 2: `T003` (`audit/structured.py`), `T004` (`vault/models.py`, `ports.py`), `T005` (`repo_registry/models.py`, `path_policy.py`).
- Phase 3 & Phase 4: `T006`, `T009`, `T010` have zero overlapping files and can be authored concurrently.
- Phase 5: `T014` and `T015` can run in parallel after `T013`.
- Phase 6: `T017` and `T018` can run in parallel alongside/after `T016`.
- Phase 7: `T020` and `T021` run in parallel before final gate `T022`.

### Implementation Strategy

- **MVP First**: Complete Phase 1 + Phase 2 + Phase 3 (`US1`) + Phase 4 (`US2`) to establish encrypted Vault management and governed repository registrations with Constitution `v1.1.0` structured audit logging.
- **Incremental Delivery**: Add `US3` (ephemeral feature-branch workspaces + static `repository-mapper`) and `US4` (`ChangeIntakeRouter` + `>= 95%` accuracy eval), then close with Phase 7 security & E2E verification (`SC-001`–`SC-004`).

---

## Phase 8: Convergence

**Purpose**: Close remaining gaps detected by `/speckit-converge` against `FR-006`, `FR-007`, Constitution `v1.1.0`, and full lifecycle test coverage.

- [X] T023 [US3] Enforce strict RBAC (`operator`/`customer_admin`/`platform_admin`) and tenant isolation (`actor.tenant_id == registration.tenant_id` / `workspace.tenant_id`) with Constitution `v1.1.0` structured `denied` audit emission inside `GitWorkspaceManager.prepare_workspace` and `GitWorkspaceManager.cleanup_workspace` in `backend/app/repo_registry/workspace.py`, and add unit/security tests in `backend/tests/unit/test_repo_registry_and_workspace.py` (`FR-007`, finding `CV-01`)
- [X] T024 [P] [US2] Emit Constitution `v1.1.0` structured `denied` audit events when `secret_ref` namespace mismatches `tenant_id` inside `SecretVaultService.rotate_secret` and `SecretVaultService.revoke_secret` in `backend/app/vault/service.py`, and assert denial audit persistence in `backend/tests/unit/test_vault_service.py` (`FR-006`, finding `CV-02`)
- [X] T025 [P] [US1] Add unit test coverage for `ProductRepositoryRegistryService.disable_repository` (optimistic `version_token` conflict, `list_repositories` exclusion, `before_digest`/`after_digest` audit, and `GitWorkspaceManager.prepare_workspace` fail-closed rejection on disabled repositories) in `backend/tests/unit/test_repo_registry_and_workspace.py` (`FR-001`/`FR-004`, finding `CV-03`)

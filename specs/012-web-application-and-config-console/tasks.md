---
description: "Actionable, dependency-ordered task list for Unified Web Application & Configuration Console (012)"
---

# Tasks: Unified Web Application & Configuration Console

**Input**: Design documents from `/specs/012-web-application-and-config-console/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (`v1.1.0` Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-006`.

**Organization**: Tasks are grouped by User Story (`US1`–`US5`) in priority order (P1 Unified FastAPI Backend + OIDC/Cookie/CSRF/RBAC, P1 Zero-CLI Config Console SPA for Products/Repos/Vault/Manuals/MCP, P1 Visual Code-Change/Diff/`FrontReviewer`/4-Eyes Workspace, P1 Mandatory Structured Audit Explorer & JSONL/CSV Exporter; P2 Live Chat Playground & `masclientadmin` Widget Proxy).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US5]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and `data-model.md` / `spec.md` constraints.

---

## Phase 1: Setup (Optional Web Dependency Extra, Shared Contracts & Audit Store Range/CSV Extension)

**Purpose**: Configure optional `[project.optional-dependencies] web` in `pyproject.toml` (keeping core `dependencies = []`), sync canonical `012` contracts, and extend `SqliteStructuredAuditStore` with UTC range filtering and CSV export.

- [X] T001 Add optional `[project.optional-dependencies] web = ["fastapi>=0.115", "uvicorn[standard]>=0.32", "httpx>=0.27"]` in `pyproject.toml` (keeping `[project] dependencies = []` unchanged) and install web extras into `.venv`
- [X] T002 Sync canonical `012` contract files from `specs/012-web-application-and-config-console/contracts/` to `contracts/web-session.schema.json`, `contracts/web-chat.schema.json`, and `contracts/web-application.openapi.json`, and add contract validation tests in `backend/tests/contract/test_web_api_contracts.py` asserting byte-for-byte parity, `additionalProperties: false`, and full OpenAPI 3.1 path/schema integrity (`37` paths, `23` strict schemas)
- [X] T003 [P] Extend `SqliteStructuredAuditStore` in `backend/app/audit/structured.py` with optional `from_ts` / `to_ts` UTC range filters on `query_events(...)` and a redacted `export_csv(...)` helper alongside `export_jsonl(...)`

---

## Phase 2: Foundational (FastAPI Auth/CSRF/Security Middleware, Schemas & Hexagonal Service Container)

**Purpose**: Build the shared FastAPI configuration, OIDC/signed-cookie session manager with CSRF + RBAC, strict HTTP security headers & secret-redacting exception middleware, Pydantic v2 strict schemas (`extra="forbid"`), and unified hexagonal service container (`005`–`011`).

**⚠️ CRITICAL**: No user story router or UI phase can begin until Phase 2 is complete.

- [X] T004 [P] Create `backend/app/web_api/__init__.py` and implement `WebApiConfig` in `backend/app/web_api/config.py` plus strict Pydantic v2 request/response schemas (`extra="forbid"`) in `backend/app/web_api/schemas.py`
- [X] T005 [P] Implement `WebSessionContext`, `WebSessionManager` (HMAC-SHA256 signed `HttpOnly`/`SameSite=Lax`/`Secure` session cookies, `OidcJwksTokenVerifier` Bearer JWT support, synchronizer `X-CSRF-Token` validation on cookie mutations, Vault-backed `masclientadmin` widget proxy verification, and login/logout structured audit logging) in `backend/app/web_api/auth.py` and `SecurityHeadersMiddleware` (`CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`) + global secret-redacting exception handlers in `backend/app/web_api/security.py`
- [X] T006 Implement `WebAppServices` dependency container in `backend/app/web_api/container.py` wiring `SqliteStructuredAuditStore`, `SecretVaultService` (`EncryptedSqliteVaultBackend`), `ProductRepositoryRegistryService`, `ProductChangeRequestService`, `ChangeIntakeRouter`, `GitWorkspaceManager`, `SqliteCodeChangeStore`, `CodeChangeEngine`, `SqlitePrGovernanceStore`, `DevServerDeploymentService`, `DevServerVerifier`, `FrontReviewerAgent`, `PullRequestGovernanceService`, `PromotionGateService`, `ChangeNotificationDispatcher`, `KnowledgeService`, and a versioned SQLite `WebCatalogStore` (products, manuals projection, MCP servers/quotas/kill-switch with optimistic `version_token`)

**Checkpoint**: Foundation ready — all FastAPI routers (`US1`–`US5`) and the React SPA can now be implemented cleanly.

---

## Phase 3: User Story 1 — Unified FastAPI Backend with OIDC/SSO, CSRF & RBAC (Priority: P1) 🎯 MVP

**Goal**: Assemble the FastAPI application (`create_web_app`), `/healthz`, `/readyz`, `/api/v1/auth/*` routes, and static SPA asset serving with strict RBAC, CSRF, and security headers.

**Independent Test**: Exercise `create_web_app(...)` via `TestClient`: verify `/healthz` & `/readyz` return `200`, unauthenticated `/api/v1/*` returns `401`, login issues signed `HttpOnly` cookie + `csrf_token`, cookie mutations without `X-CSRF-Token` return `403`, cross-tenant/insufficient-role requests return `403` with structured audit logs, and every response includes strict `CSP`/`X-Frame-Options`/`nosniff` headers (`SC-004`, `SC-005`).

### Implementation for User Story 1

- [X] T007 [P] [US1] Create `backend/app/web_api/routers/__init__.py` and implement `/healthz`, `/readyz`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`, and `GET /api/v1/connectors/health` (degraded-connector status summary) in `backend/app/web_api/routers/auth.py`
- [X] T008 [US1] Implement `create_web_app(...)` (mounting all `/api/v1/*` routers, `SecurityHeadersMiddleware`, redacted exception handlers, and static `frontend/dist` SPA serving with history fallback) in `backend/app/web_api/app.py` and Uvicorn entrypoint in `backend/app/web_api/main.py`

---

## Phase 4: User Story 2 — Zero-CLI Configuration API & SPA (Products, Repos, Write-Only Vault, Manuals, MCP) (Priority: P1)

**Goal**: Expose zero-CLI REST endpoints for Products, Git Repositories (`master`/`testing`, `allowed_paths`, `demo.<producto>/gitPull`, `FrontReviewer` routes), strict Write-Only Vault Secrets (+ *Test Connection*), Knowledge Manuals (upload/quarantine remediation/retire), and MCP Gateway Servers (quotas + emergency kill-switch) with optimistic concurrency (`409`) and structured `before_digest`/`after_digest` audit logging.

**Independent Test**: Run `TestClient` workflows registering a product, creating/updating a Git repository (testing stale `version_token` → `409`), writing/rotating/testing a Vault secret (verifying `0` raw secret bytes in any `GET`/`POST`/`PUT` response or audit log), uploading/remediating/retiring a Markdown manual, and toggling an MCP server kill-switch (`SC-001`, `SC-002`).

### Implementation for User Story 2

- [X] T009 [US2] Implement `config_admin.py` router (`/api/v1/products`, `/api/v1/repositories` + `PATCH`/`DELETE` `409` + `POST .../scan` static AST scan, `/api/v1/vault/secrets` write-only + `PUT .../rotate` + `POST .../revoke` + `POST .../test-connection` passing `secret_ref` in JSON body, `/api/v1/manuals` upload/remediate/retire, and `/api/v1/mcp/servers` `GET`/`POST`/`PATCH` quotas + `POST .../kill-switch`) in `backend/app/web_api/routers/config_admin.py`
- [X] T010 [P] [US2] Write unit tests in `backend/tests/unit/test_web_api_auth_and_config.py` covering login/logout/expired session `401`, CSRF enforcement `403`, cross-tenant & RBAC denials `403`, product/repo CRUD + `409` optimistic concurrency, strict write-only Vault secrets (`0` plaintext returned), manual quarantine remediation/retire, and MCP kill-switch (`SC-001`, `SC-002`, `SC-004`)

---

## Phase 5: User Story 3 — Visual Code-Change, Diff, `FrontReviewer` & 4-Eyes PR Governance API (Priority: P1)

**Goal**: Expose REST endpoints powering the Visual Code-Change & PR Governance Workspace: create/list/inspect `ProductChangeRequest` + `CodeChangeRevision` (`unified_diff`, Tier 1/2 reports, LLM cost), trigger engine run, `/gitPull` dev deploy, functional verification, `FrontReviewer` + redacted screenshot serving, PR opening (`testing`/`master`), 4-eyes anti-TOCTOU promotion (`expected_head_sha`), rejection, and `git revert` rollback.

**Independent Test**: Drive a full change request through `/api/v1/changes`, `/run`, `/dev-deploy`, `/dev-verify`, `/front-review`, `/open-pr`, `/merge-testing`, `/open-promotion`, `/promote` (verifying self-approval `403`, stale `expected_head_sha` `409`, and clean 4-eyes approval `200`), `/reject`, and `/rollback` (`SC-003`, `SC-004`).

### Implementation for User Story 3

- [X] T011 [US3] Implement `changes.py` router (`/api/v1/changes`, `/api/v1/changes/{request_id}`, `/run`, `/dev-deploy`, `/dev-deploy/{deployment_id}/confirm`, `/dev-verify`, `/front-review`, `/front-reviews/{front_review_id}/screenshots/{idx}`, `/open-pr`, `/pull-requests/{pr_record_id}/merge-testing`, `/open-promotion`, `/promote`, `/reject`, `/rollback`) in `backend/app/web_api/routers/changes.py`

---

## Phase 6: User Story 4 & User Story 5 — Append-Only Audit Explorer API & Live Chat Playground / `masclientadmin` Widget API (Priority: P1 / P2)

**Goal**: Expose immutable append-only `GET /api/v1/audit/events` & `GET /api/v1/audit/export?format=jsonl|csv` (`PUT`/`PATCH`/`DELETE` → `405`) and governed `POST /api/v1/chat` supporting grounded Knowledge answers with verified citations, code-change intake handoff, and `masclientadmin` widget proxy authentication via Vault secret without trusting client-supplied roles.

**Independent Test**: Execute cross-cutting actions, query `/api/v1/audit/events` by `trace_id`/`actor_id`/`action`/`from_ts`/`to_ts`, export JSONL and CSV asserting `0` leaked secrets, confirm `PUT`/`PATCH`/`DELETE /api/v1/audit/events` return `405`, and test `POST /api/v1/chat` from both Web Playground and `masclientadmin` widget proxy payloads (`SC-003`, `SC-006`).

### Implementation for User Stories 4 & 5

- [X] T012 [P] [US4] Implement read-only `audit.py` router (`GET /api/v1/audit/events`, `GET /api/v1/audit/export?format=jsonl|csv` with tenant-scoped RBAC for `auditor`/`operator`/`customer_admin`/`approver`/`platform_admin` and zero `PUT`/`PATCH`/`DELETE` routes) in `backend/app/web_api/routers/audit.py`
- [X] T013 [P] [US5] Implement `chat.py` router (`POST /api/v1/chat` supporting `WebSessionContext` Playground with bounded `simulated_role` capped at caller privileges, assisted-operation `confirmation_required` / `confirmation_token` flow, and Vault-authenticated `masclientadmin` widget proxy headers ignoring browser-supplied roles, grounding documentation queries via `KnowledgeService` with verified citations, queuing missing-feature requests via `ChangeIntakeRouter`, and emitting structured `chat.turn` audit events with `trace_id`) in `backend/app/web_api/routers/chat.py`
- [X] T014 [US4] Write unit tests in `backend/tests/unit/test_web_api_changes_audit_chat.py` covering visual change/PR/4-eyes/TOCTOU/rollback endpoints, `GET /api/v1/audit/events` filters + JSONL/CSV exports + `405` on `PUT`/`PATCH`/`DELETE`, and `POST /api/v1/chat` (verified citations, `insufficient_evidence`, `change_request_queued`, and `masclientadmin` widget proxy ignoring spoofed client roles) (`SC-003`, `SC-004`, `SC-006`)

---

## Phase 7: React + TypeScript + Vite + Tailwind CSS Configuration Console SPA (`frontend/`)

**Goal**: Build the complete, modern, XSS-safe browser SPA in `frontend/` wrapping all `/api/v1/*` capabilities with zero `dangerouslySetInnerHTML`, zero `localStorage` secrets, strict TypeScript typing, Vitest component security tests, and production Vite bundle served by FastAPI.

### Implementation for Frontend SPA

- [X] T015 [US2] Scaffold `frontend/` (`frontend/package.json`, `frontend/package-lock.json` for deterministic `npm ci`, `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/index.html`, `frontend/src/index.css`, `frontend/src/main.tsx`, `frontend/src/types/api.ts`, `frontend/src/api/client.ts` with cookie + `X-CSRF-Token` fetch and `401`/`409` handling, zero `localStorage` secrets) and install npm dependencies
- [X] T016 [P] [US2] Implement shared layout & zero-CLI admin views in `frontend/src/components/Layout.tsx` (sidebar navigation, role badge, degraded-connector banner), `frontend/src/pages/LoginPage.tsx`, `frontend/src/pages/OverviewPage.tsx`, `frontend/src/pages/ReposAndProductsPage.tsx` (products, Git repos `master`/`testing`, `allowed_paths`/`forbidden_paths`, `demo.<producto>/gitPull`, `FrontReviewer` routes, `409` reload alert), `frontend/src/pages/VaultPage.tsx` (strict write-only secret form + *Test Connection* badges), and `frontend/src/pages/ManualsAndMcpPage.tsx` (manual upload/quarantine/retire + MCP servers/quotas/kill-switch)
- [X] T017 [P] [US3] Implement XSS-safe `frontend/src/components/DiffViewer.tsx` (escaped line-by-line React text rendering, zero `dangerouslySetInnerHTML`), `frontend/src/components/FrontReviewGallery.tsx` (screenshot gallery + JS console/network/visual findings), and `frontend/src/pages/ChangesWorkspacePage.tsx` (queue, diff inspector, `/gitPull` button/link, role-gated 4-eyes **Promote to `master`** with disabled self-approval explanation and exact `expected_head_sha`, **Reject**, and **Rollback `git revert`**)
- [X] T018 [P] [US4] Implement `frontend/src/pages/AuditExplorerPage.tsx` (Constitution `v1.1.0` immutable log table, `trace_id`/actor/action/outcome/date filters, correlated timeline drawer, JSONL/CSV download), `frontend/src/pages/ChatPlaygroundPage.tsx` (live chat with verified citations, clickable `trace_id` jumping to Audit Explorer, and `masclientadmin` widget preview), and `frontend/src/App.tsx`
- [X] T019 [US3] Write Vitest component & security tests in `frontend/src/__tests__/AppSecurityAndFlows.test.tsx` verifying XSS payload (`<script>alert(1)</script>`) renders escaped inside `DiffViewer`, 4-eyes self-approval disables the Promote button with explanatory text, Vault UI never writes secrets to `localStorage` or displays raw values, and run `npm run typecheck`, `npm run test`, and `npm run build` producing `frontend/dist/` (`SC-002`, `SC-005`)

---

## Phase 8: Containerization, Security Hardening, AST Boundary, E2E & Evaluation Gate

**Purpose**: Package the unified Web App in Docker Compose, enforce AST isolation, run adversarial security & E2E suites, generate reproducible `SC-001`–`SC-006` evaluation report, and pass the complete `001`–`012` regression gate.

- [X] T020 [P] Create multi-stage `deploy/Dockerfile.web` (Node 22 Vite build + Python 3.12 FastAPI/Uvicorn serving SPA + `/api/v1/*`) and add the `web-console` service with `/healthz` and `/readyz` healthchecks to `deploy/docker-compose.staging.yml` (`FR-007`)
- [X] T021 [P] Extend `backend/tests/integration/test_runtime_boundary.py` to add `backend.app.web_api` and `web_api` to `forbidden_prefixes` for all runtime directories
- [X] T022 [P] Write dedicated security regression suite in `backend/tests/security/test_web_api_security.py` asserting strict CSP/X-Frame-Options/nosniff headers, `0` raw Vault secrets across all GET/error/audit responses, `403` on missing CSRF & cross-tenant & self-approval, `405` on `/api/v1/audit/*` mutations, `0` `dangerouslySetInnerHTML` or `localStorage` secret writes via static scan of `frontend/src/`, and `0` leaked stack traces (`SC-002`, `SC-004`, `SC-005`)
- [X] T023 [P] Write end-to-end integration test in `backend/tests/integration/test_web_app_e2e.py` exercising the full Web Application flow via `TestClient`: login → register product & Git repo → save Vault secret → upload manual → run Chat Playground (grounded citation + code-change handoff) → run `CodeChangeEngine` → `/gitPull` dev deploy + `FrontReviewer` → open PR → 4-eyes `master` promotion → verify SPA static index `/` returns `200` → export correlated `trace_id` JSONL & CSV audit bundles (`SC-001`–`SC-006`)
- [X] T024 Write reproducible evaluation suite in `backend/tests/evals/test_web_app_eval_suite.py` verifying `SC-001`–`SC-006` and generating `evals/reports/012-web-application-and-console.md`, then run full regression suite (`.venv/bin/pytest -q`) confirming `100%` of `001`–`012` tests pass with zero regressions

---

## Dependencies & Execution Order

- **Phase 1 (Setup)**: `T001` → `T002`, `T003` (parallel).
- **Phase 2 (Foundational)**: `T004`, `T005` parallel → `T006`.
- **Phases 3–6 (FastAPI Routers)**: `T007`, `T009`, `T011`, `T012`, `T013` can be built concurrently once `T006` completes → `T008` mounts all routers → `T010`, `T014` verify them.
- **Phase 7 (React SPA)**: `T015` scaffold → `T016`, `T017`, `T018` in parallel → `T019` (`typecheck`, `test`, `build`).
- **Phase 8 (Deploy, Security, E2E & Eval)**: `T020`, `T021`, `T022`, `T023` in parallel → final `T024`.


---

## Phase 9: Convergence

- [X] T025 Wire inline repository editing (`PATCH /api/v1/repositories/{repo_id}` for `allowed_paths`/`dev_git_pull_mode` with optimistic `expected_version_token` and `409` reload alert) in `frontend/src/pages/ReposAndProductsPage.tsx`, Vault rotate/revoke controls (`PUT /api/v1/vault/secrets/rotate`, `POST /api/v1/vault/secrets/revoke`) in `frontend/src/pages/VaultPage.tsx`, and MCP server quota/enable editing (`PATCH /api/v1/mcp/servers/{server_id}`) in `frontend/src/pages/ManualsAndMcpPage.tsx` + `frontend/src/api/client.ts` per US2/AC2, FR-002 (partial)
- [X] T026 Add `from_ts`/`to_ts` UTC date-range filters, `tenant_id`/`product_id` filters, and a clickable `trace_id` correlated timeline drawer in `frontend/src/pages/AuditExplorerPage.tsx`, plus a manual `/gitPull` confirmation action (`POST /api/v1/changes/{request_id}/dev-deploy/{deployment_id}/confirm`) in `frontend/src/pages/ChangesWorkspacePage.tsx` + `frontend/src/api/client.ts` when deployment status is `awaiting_manual_pull` per US4/AC1, FR-004, FR-005 (partial)
- [X] T027 Add backend tests in `backend/tests/unit/test_web_api_auth_and_config.py` covering OIDC Bearer JWT auth (`200` valid / `401` invalid), expired signed cookie (`401`), `POST /api/v1/repositories/{repo_id}/scan`, `DELETE /api/v1/repositories/{repo_id}` (`409` stale token), `POST /api/v1/vault/secrets/revoke`, and `PATCH /api/v1/mcp/servers/{server_id}` quota update (`409`), plus Vitest tests in `frontend/src/__tests__/AppSecurityAndFlows.test.tsx` for `409` conflict reload alert and correlated `trace_id` timeline drawer, then re-run `npm run typecheck && npm run test && npm run build` and `.venv/bin/pytest -q` per US1, FR-001, T010 (partial)

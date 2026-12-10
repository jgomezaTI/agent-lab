---
description: "Actionable, dependency-ordered task list for Web Console UX, Contextual Guidance & Guided Relational Workflows (013)"
---

# Tasks: Web Console UX, Contextual Guidance & Guided Relational Workflows

**Input**: Design documents from `/specs/013-web-console-ux-and-guided-workflows/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [quickstart.md](./quickstart.md)

**Tests**: Included per AgentLab Constitution Principle VI (`v1.1.0`) and `SC-001`–`SC-005` (Vitest UX/validation/security suites + backend security static scan & full regression gate).

**Organization**: Tasks are grouped by foundational shared UX primitives followed by User Stories (`US1`–`US4`) and final Verification & Build.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US4]`; omitted in Foundational and Polish phases)

---

## Phase 1: Foundational Shared UX Primitives, Client Types & Preventive Validators

**Purpose**: Create the zero-dependency reusable UX components, preventive validation utilities, and minor `client.ts` DTO extensions (`classification`, `repo_id`, `adapter_mode`) shared by all 7 authenticated pages.

- [X] T001 [P] Extend `frontend/src/api/client.ts` (`connectorsHealth` returning `adapter_mode`, `uploadManual` supporting optional `classification`, and `createChange` supporting optional `repo_id`) and create pure preventive validators (`validateProductId`, `validateRepoId`, `validateHttpsGitUrl`, `validateSecretRef`, `validateManualFile`, `canWriteConfig`, `computeUtcRangePreset`) in `frontend/src/utils/validation.ts`
- [X] T002 [P] Create accessible `FormField` (visible `<label htmlFor>`, required marker, concise Spanish helper text, concrete example, inline preventive error) in `frontend/src/components/FormField.tsx` and standardized `EmptyState` (message + actionable CTA button) in `frontend/src/components/EmptyState.tsx`
- [X] T003 [P] Create interactive 5-step `SetupChecklist` (`Vault → Product → Git Repo → Manual → Chat/Change` + live `adapter_mode` badge) in `frontend/src/components/SetupChecklist.tsx` and 6-stage `ChangeStageStepper` (`deriveChangeStages` + visual progress bar + next-step highlight) in `frontend/src/components/ChangeStageStepper.tsx`

---

## Phase 2: User Story 1 & User Story 2 — Guided Onboarding, Explicit Relational Selectors & Full Form Guidance (Overview, Vault, Products & Repos) (Priority: P1)

**Goal**: Make initial setup self-explanatory from `OverviewPage`, add explicit Product and active-Vault selectors to `ReposAndProductsPage` and `VaultPage`, add full Spanish labels/helpers/examples/preventive validation to every field, and show read-only role notices and loading states.

- [X] T004 [P] [US1] Upgrade `frontend/src/pages/OverviewPage.tsx` with the live 5-step `SetupChecklist` (fetching products, active Vault secrets, repos, manuals, and changes), direct navigation buttons (optional `onSelectTab`), and clear server mode banner (`Modo Sandbox Offline` vs `Modo Live: GitHub + LiteLLM`), polish `frontend/src/pages/LoginPage.tsx` with concise local-dev role helper hints, and display active `adapterMode` badge in `frontend/src/components/Layout.tsx` + `frontend/src/App.tsx` (keeping all newly added page props optional and preserving existing accessible labels for `AppSecurityAndFlows.test.tsx`)
- [X] T005 [P] [US1] Upgrade `frontend/src/pages/VaultPage.tsx` with dynamic Product selector (`*` global or registered products), auto-suggested editable `secret://<tenant>/<provider>_<product>` reference, `FormField` labels/examples, preventive `validateSecretRef` validation, loading states, read-only role notice, and `EmptyState` while preserving strict write-only behavior (`0` raw secrets in DOM/storage)
- [X] T006 [US2] Upgrade `frontend/src/pages/ReposAndProductsPage.tsx` with explicit **Product selector** + **Active Vault Secret selector** (filtering/warning on revoked secrets + direct link to Vault when missing), full labeled Git fields (`repo_id`, `repo_url`, `production_branch`, `testing_branch`, `allowed_paths`, `forbidden_paths`, `languages`, `verification_profile`, `dev_server_base_url`, `/gitPull` mode explanation, `review_routes` for `FrontReviewer`), preventive inline validation (`validateProductId`, `validateRepoId`, `validateHttpsGitUrl`), read-only notice, loading states, and `EmptyState`

---

## Phase 3: User Story 3 — Guided Manuals & MCP, 6-Stage Changes Workspace & Dynamic Chat Playground (Priority: P1)

**Goal**: Remove all hardcoded `masclientadmin` defaults across `ManualsAndMcpPage`, `ChangesWorkspacePage`, and `ChatPlaygroundPage`; add local `.md`/`.txt`/`.tex` file upload + classification selector; add the 6-stage visual stepper with disabled-step explanations; and add a collapsible `masclientadmin` widget integration guide.

- [X] T007 [P] [US3] Upgrade `frontend/src/pages/ManualsAndMcpPage.tsx` with dynamic Product selector populated from `/api/v1/products`, local file upload (`.md`, `.txt`, `.tex` ≤ 5 MB validated by `validateManualFile`) alongside editor, format/version/classification selectors (`public`/`internal`/`confidential`/`restricted`), explicit `FormField` guidance for MCP quotas & emergency `kill-switch`, read-only notice, loading states, and `EmptyState`
- [X] T008 [P] [US3] Upgrade `frontend/src/pages/ChangesWorkspacePage.tsx` with dynamic Product & linked Repository selectors, the 6-stage `ChangeStageStepper`, disabled-step explanatory hints when prior steps are incomplete, active `adapterMode` indicator, loading states preventing double-clicks, and `EmptyState` (preserving 4-eyes self-approval block and XSS-safe `DiffViewer`)
- [X] T009 [P] [US3] Upgrade `frontend/src/pages/ChatPlaygroundPage.tsx` with dynamic Product selector populated from registered products, contextual warning when the selected product has no manuals or repository yet (with direct link to upload/configure), labeled role simulator explanation, loading state, and collapsible `masclientadmin` widget proxy integration snippet (zero secrets embedded)

---

## Phase 4: User Story 4 — Forensic Clarity in Audit Explorer & Consistent Polish (Priority: P2)

**Goal**: Make `AuditExplorerPage` effortless for forensic triage with quick UTC presets, one-click `trace_id` copy, labeled filter inputs, and human-readable digest explanations in the correlated timeline drawer.

- [X] T010 [P] [US4] Upgrade `frontend/src/pages/AuditExplorerPage.tsx` with `FormField`/labeled filter controls, quick UTC time-range presets (`Última hora`, `Hoy`, `Últimos 7 días`, `Limpiar`) computed via `computeUtcRangePreset`, one-click `Copiar trace_id` button with feedback, digest explanation (`before_digest`/`after_digest`) in the correlated timeline drawer, and `EmptyState`

---

## Phase 5: Verification, Vitest UX/Security Suite, Production Build & Regression Gate

**Purpose**: Prove `SC-001`–`SC-005` and Constitution `v1.1.0` compliance with automated Vitest tests, TypeScript check, Vite production bundle (`frontend/dist/`), and full backend regression gate.

- [X] T011 Write comprehensive Vitest UX & preventive validation suite in `frontend/src/__tests__/GuidedUxAndValidation.test.tsx` verifying: 5-step `SetupChecklist` progression, `ReposAndProductsPage` explicit Product & active-Vault selectors + preventive validation blocking invalid `product_id`/non-HTTPS URL before fetch, `ManualsAndMcpPage` rejecting disallowed file extensions preventively, `ChangesWorkspacePage` 6-stage stepper highlighting next step & explaining disabled actions, and `AuditExplorerPage` quick UTC presets (`SC-001`–`SC-005`)
- [X] T012 Run `cd frontend && npm run typecheck && npm run test && npm run build` and `.venv/bin/pytest -q` confirming `0` TypeScript errors, `100%` Vitest suites passing, `0` `dangerouslySetInnerHTML`/`localStorage`/`sessionStorage` violations in `backend/tests/security/test_web_api_security.py`, and `100%` of backend `001`–`012` suites passing (`SC-005`)

---

## Dependencies & Execution Order

- **Phase 1 (Foundational)**: `T001`, `T002`, `T003` in parallel.
- **Phases 2–4 (Pages)**: `T004`, `T005`, `T006`, `T007`, `T008`, `T009`, `T010` all depend on Phase 1 and can be implemented in parallel (`T004` also updates `Layout.tsx` & `App.tsx`).
- **Phase 5 (Verification)**: `T011` → `T012`.

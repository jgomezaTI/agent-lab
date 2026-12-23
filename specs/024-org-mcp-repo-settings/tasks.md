# Tasks: Organization MCP Repository Settings and Product Repository Pairing

**Input**: Design documents from `/specs/024-org-mcp-repo-settings/`
**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/clients-api.md`, `quickstart.md`

## MAS Task Inputs

- **Selected Stack**: `nestjs-react` — NestJS 12 + Prisma 7 + Zod 4 + React 19 + Vite + TanStack Router/Query/Table v9 (fixed; zero new dependencies).
- **MAS Stack Validation (`plan.md`)**: All checks `PASS` (`0` deviations, `0` warnings, `0` hard fails).
- **Locale**: `es-CL` only (`apps/web/src/locales/es-CL.json`, cross-referenced to `spec.md#user-facing-copy`, added per phase to keep `check-i18n.mjs` at 0 orphan keys).
- **Acceptance ID Traceability**: Every test task cites `024 AC-01`..`024 AC-10` (namespaced per `scripts/check-spec-traceability.mjs`).
- **ESLint & Size Guardrails**: Nested response schemas use `*ResponseSchema` (`mas/zod-strict-writes`), helpers keep `<= 3` parameters (`mas/max-callable-params`), audit metadata keys never contain `secret`/`token`/`password` (`AuditService.publicAuditMetadata`), every `.tsx` with `>= 3` conditionals has a sibling `*.test.tsx`, and every new file stays under 300 non-blank/non-comment lines (`check-size-budget.mjs`).

## Phase 1: Setup & Baseline Verification

- [X] T001 Verify monorepo baseline pins (`.nvmrc` Active LTS `26.15.0`, `package.json` `engines.node >=26`, `apps/api/prisma.config.ts` absolute schema/migrations paths, existing `.github/workflows/upgrade-on-data.yml`, and existing `AuthModule`/`AuthzModule` baseline) in `.nvmrc`, `package.json`, `apps/api/prisma.config.ts`, and `.github/workflows/upgrade-on-data.yml`
- [X] T002 Add `node scripts/check-spec-traceability.mjs --spec specs/024-org-mcp-repo-settings` to `scripts.verify` in `package.json`

---

## Phase 2: Foundational (Shared Contracts, Database Migration, Conflict & Audit Infrastructure)

**Purpose**: Blocking prerequisites required by all user stories (shared Zod contracts + `ROUTES`, Prisma schema + forward-only additive migration, structured 409 `ConflictProblem`, Vault binding-reason port, and `AuditInterceptor` denial/derived metadata capture).

- [X] T003 [P] Add `"clients.customer_mcp_config_updated"` (`tone: "neutral"`, `i18nKey: "activity.events.clients.customer_mcp_config_updated"`) to `AUDIT_CATALOG` in `packages/contracts/src/audit/index.ts`, and add `VAULT_MESSAGES` (`revokeBlockedByCustomerMcp` with `i18nKey: "vault.revokeBlockedByCustomerMcp"`) in `packages/contracts/src/vault/index.ts`
- [X] T004 [P] Add `GITHUB_OWNER_PATTERN`, `mcpGithubOwnerSchema`, `mcpTemplateRepoSchema`, `customerMcpConfigUpdateSchema`, extended `customerCreateSchema`, `CLIENT_MESSAGES` validation/conflict `i18nKey` constants (`invalidGithubOwner`, `invalidTemplateRepo`, `invalidBranch`, `mcpSameBranch`, `incompatibleSecret`, `duplicateRole`, `duplicateGitUrl`), additive `CustomerView`/`customerResponseSchema` fields (`mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, `mcpSecretRefId`, `hasMcpSecretRef`), and additive `ProductView`/`productResponseSchema` pair slots (`customerSlug`, `customerDisplayName`, `productRepo`, `mcpRepo` using `productRepoSlotResponseSchema` & `productRepoSummaryResponseSchema`) citing `data-model.md` (`Customer.mcpGithubOwner`, `Customer.mcpTemplateRepo`, `Customer.mcpProductionBranch`, `Customer.mcpIntegrationBranch`, `Customer.mcpSecretRefId`, `Product.customerDisplayName`, `Product.customerSlug`, `Product.productRepo`, `Product.mcpRepo`, `Repository.allowedPaths`, `Repository.secretRefId`) in `packages/contracts/src/clients/index.ts`, and register `PATCH /api/v1/clients/{id}/mcp-config` in `ROUTES` inside `packages/contracts/src/index.ts`
- [X] T005 [P] Add unit tests for all new/extended client & MCP config Zod schemas (valid/invalid GitHub owners, `owner/repo` templates, branch distinctness, null clearing, `ProductView` pair slots, `CustomerView` masking fields — covers `024 AC-01`, `024 AC-02`, `024 AC-03`) in `apps/api/src/modules/clients/clients-contracts.spec.ts`
- [X] T006 Update Prisma models (`Customer` additive columns `mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, `mcpSecretRefId` with `@map` snake_case + `mcpSecretRef` relation + `@@index([mcpSecretRefId])`; inverse `mcpCustomers` relation on `SecretReference`) citing `data-model.md` (`Customer.mcpGithubOwner`, `Customer.mcpTemplateRepo`, `Customer.mcpProductionBranch`, `Customer.mcpIntegrationBranch`, `Customer.mcpSecretRefId`) in `apps/api/prisma/schema/clients.prisma` and `apps/api/prisma/schema/vault.prisma`
- [X] T007 Create forward-only additive Prisma migration adding `customers` MCP columns (`DEFAULT 'master'`/`'testing'`), FK, index, and partial unique index `repositories_active_product_role_key` on `(product_id, repo_role) WHERE deleted_at IS NULL` citing `data-model.md` (`Repository.(productId, repoRole)` active uniqueness) in `apps/api/prisma/migrations/20261223160000_org_mcp_repo_settings/migration.sql` and run `pnpm db:generate`
- [X] T008 [P] Add `ConflictProblem` (`409` carrying RFC 9457 `fieldErrors` + `reason`/`customerId`) in `apps/api/src/http/problem.ts`, extend `fieldErrorsOf` + `denialOf`, add constraint-aware `rethrowPrismaConflict` helper in `apps/api/src/http/page.ts`, and add unit tests in `apps/api/src/http/problem.spec.ts`
- [X] T009 [P] Extend `AuditOptions`, `AuditInterceptor`, and `AuditDetailsResolver` (keeping all callable signatures `<= 3` params via typed context objects) to support `presentFields`, `stripFields`, and error-carried `reason`/`customerId` metadata on `onFailure` (recording `result: "denied"`, never containing `secret` in metadata keys), plus unit tests in `apps/api/src/modules/audit/audit.decorators.ts`, `apps/api/src/modules/audit/audit.interceptor.ts`, `apps/api/src/modules/audit/audit-details.service.ts`, and `apps/api/src/modules/audit/audit.spec.ts`
- [X] T010 [P] Extend `SecretBindingCheck` with optional `bindingReason?(secretRefId: string): Promise<string | null>` and add `findBindingReason(secretRefId: string)` to `SecretBindingRegistry` (re-exported via `apps/api/src/modules/vault/index.ts`) in `apps/api/src/modules/vault/secret-bindings.service.ts`
- [X] T011 Update `VaultRepository.revokeUnbound` to return structured binding reason (`"bound_to_repository"` vs registry reason), update `VaultService.revoke` to throw `ConflictProblem` (`bound_to_customer_mcp_config` / `bound_to_repository` / `secret_bound`), add `VaultService.isSecretActiveForBinding(secretRefId, customerId)` (under `FOR SHARE`) and `VaultService.assertCustomerMcpSecret`, set `onFailure: "vault.secret_revoked"` on `VaultController.revoke`, and update existing `vault.spec.ts` mocks/assertions in `apps/api/src/modules/vault/vault.repository.ts`, `apps/api/src/modules/vault/vault.service.ts`, `apps/api/src/modules/vault/vault.controller.ts`, and `apps/api/src/modules/vault/vault.spec.ts`
- [X] T012 [P] Add shared Phase 2 `es-CL` strings (audit catalog key, contract validation/conflict messages, `toast.updated.customerMcpConfig`) to `apps/web/src/locales/es-CL.json`, register `customerMcpConfig` in `apps/web/src/shared/hooks/use-success-toast.ts`, and extend `problemKey` in `apps/web/src/shared/components/problem-message.tsx` to map RFC 9457 conflict codes (`repo_role_taken`, `repo_git_url_taken`, `bound_to_customer_mcp_config`, `bound_to_repository`) to localized keys

**Checkpoint**: Contracts build cleanly (`pnpm --filter @agentlab/contracts build`), migration applies cleanly on local Postgres (`DATABASE_URL` + `TEST_DATABASE_URL`), and conflict/audit/vault infrastructure passes unit tests.

---

## Phase 3: User Story 1 - Organization MCP Repository Defaults & Vault Revocation Protection (Priority: P1)

**Goal**: Administrators can set optional MCP defaults when creating an organization, update or clear them (including binding a same-organization `github_pat` Vault credential) via a dedicated modal and `PATCH /api/v1/clients/:id/mcp-config`, see MCP status in the Clients table, and have Vault credential revocation blocked with `denied` audit logging while referenced by any non-deleted organization.

**Independent Test**: Create an organization with MCP defaults, bind an active `github_pat` secret via `PATCH /api/v1/clients/:id/mcp-config`, verify `mcpSecretRefId` masking when lacking `secretos:ver`, verify non-secret edits preserve bound credentials, verify Vault revoke is blocked (`bound_to_customer_mcp_config`, `result: "denied"`), soft-delete + revoke + restore organization and confirm `mcpSecretRefId` clears atomically.

### Backend Implementation [US1]

- [X] T013 [US1] Extend `CustomersRepository` to select/write `Customer.mcpGithubOwner`, `Customer.mcpTemplateRepo`, `Customer.mcpProductionBranch`, `Customer.mcpIntegrationBranch`, `Customer.mcpSecretRefId` (`data-model.md`) and add `isSecretBoundByCustomer(secretRefId: string)` checking `deletedAt: null` in `apps/api/src/modules/clients/customers.repository.ts`
- [X] T014 [P] [US1] Create `CustomerMcpSecretBindings` implementing `SecretBindingCheck` (`bindingReason` returning `"bound_to_customer_mcp_config"`) registered on `SecretBindingRegistry` during `OnModuleInit` in `apps/api/src/modules/clients/customer-mcp-bindings.service.ts` and register it in `apps/api/src/modules/clients/clients.module.ts`
- [X] T015 [US1] Extend `CustomersService` (`list`, `create`, new `updateMcpConfig`, `restore`) with `secretos:ver`-aware `mcpSecretRefId` read masking + `hasMcpSecretRef`, prospective-only updates, merged-branch distinctness validation, `github_pat` + `github.com` Vault validation, `secretos:ver` gate on any `mcpSecretRefId` mutation, and atomic `FOR SHARE` revoked-secret cleanup on restore (returning `hasClearedRevokedMcpCredential` for audit stripping) citing `data-model.md` (`Customer.mcpGithubOwner`, `Customer.mcpTemplateRepo`, `Customer.mcpProductionBranch`, `Customer.mcpIntegrationBranch`, `Customer.mcpSecretRefId`) in `apps/api/src/modules/clients/customers.service.ts`
- [X] T016 [US1] Add `PATCH /api/v1/clients/:id/mcp-config` (`@Can("clients:editar")`, `@Audit("clients.customer_mcp_config_updated", { entity: "Customer", fields: { mcpGithubOwner: "mcpGithubOwner", mcpTemplateRepo: "mcpTemplateRepo", mcpProductionBranch: "mcpProductionBranch", mcpIntegrationBranch: "mcpIntegrationBranch", hasMcpCredential: "hasMcpSecretRef" } })`) and update `@Audit` options on `create` (`presentFields: { hasMcpDefaults: "mcpGithubOwner" }`) and `restore` (`hasClearedRevokedMcpCredential` with `stripFields`) in `apps/api/src/modules/clients/clients.controller.ts`

### Frontend Implementation [US1]

- [X] T017 [P] [US1] Add `useUpdateCustomerMcpConfig` and `useCustomerSecrets` API hooks in `apps/web/src/features/clients/api/clients.ts` and add US1 `es-CL` keys (`clients.fields.mcpConfig`, `clients.actions.configureMcp`, `clients.mcpConfig.*`) in `apps/web/src/locales/es-CL.json`
- [X] T018 [P] [US1] Extend `CustomerForm` with programmatic `<fieldset>`/`<legend>` (using solid `border-border`) optional MCP defaults section (`mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`) and per-field `aria-invalid`/`aria-describedby` errors in `apps/web/src/features/clients/components/customer-form.tsx`
- [X] T019 [P] [US1] Create `CustomerMcpConfigForm` modal form (handling optional/null clearing, `secretos:ver` unavailable notice omitting `mcpSecretRefId`, zero-secrets helper, explicit none option, and per-field `aria-invalid`/`aria-describedby` errors) in `apps/web/src/features/clients/components/customer-mcp-config-form.tsx`
- [X] T020 [US1] Wire `size="md"` `CustomerForm` dialog, new `size="md"` `CustomerMcpConfigForm` dialog, `"Configurar MCP"` row action placed **second** after `"Nuevo producto"` (`Can clients:editar`), and secondary responsive `"Configuración MCP"` column (`priority: "secondary"`) into `apps/web/src/features/clients/components/clients-page.tsx`, update `apps/web/src/features/vault/components/vault-page.tsx` to display conflict-specific revoke errors via `problemKey`, and update existing `CustomerView` fixtures across `apps/web/src/**/*.test.tsx` and `apps/web/e2e/api-mock.ts` + `form-dialog-fixtures.ts` (`F1.width: MD`)

### Tests [US1]

- [X] T021 [P] [US1] Add unit tests for `CustomersService` (`create` with defaults, `updateMcpConfig` validation/clearing/prospective scope/masking/`secretos:ver` denial, `restore` atomic cleanup), `CustomerMcpSecretBindings`, and `VaultService.revoke` (`bound_to_customer_mcp_config` + `denied` audit) covering `024 AC-01`, `024 AC-02`, `024 AC-03`, `024 AC-04`, `024 AC-09` in `apps/api/src/modules/clients/clients.spec.ts` and `apps/api/src/modules/vault/vault.spec.ts`
- [X] T022 [P] [US1] Add sibling Testing Library tests for `CustomerForm` (`customer-form.test.tsx`), `CustomerMcpConfigForm` (`customer-mcp-config-form.test.tsx`), and `VaultPage` customer-MCP revoke conflict message (`vault-page.test.tsx`) covering `024 AC-01`, `024 AC-02`, `024 AC-03`, `024 AC-04`, `024 AC-09`, `024 AC-10` in `apps/web/src/features/clients/components/customer-form.test.tsx`, `apps/web/src/features/clients/components/customer-mcp-config-form.test.tsx`, and `apps/web/src/features/vault/components/vault-page.test.tsx`

---

## Phase 4: User Story 2 - Explicit Product Repository Pair Visibility & Single Active Role Uniqueness (Priority: P1)

**Goal**: Every product row on the Clients and Repositories screen displays connected/pending status for both `product_app` and `mcp_server` loaded in a single paginated query, withholds repository details when lacking `repositorios:ver`, exposes contextual pending-slot actions in `RowActions`, and enforces active `(productId, repoRole)` uniqueness on both registration and soft-delete restore.

**Independent Test**: Load `GET /api/v1/products` for products with 0, 1, and 2 active repos under users with and without `repositorios:ver`; attempt duplicate active `product_app` / `mcp_server` registration and restore (`409 repo_role_taken`) vs duplicate Git URL (`409 repo_git_url_taken`); soft-delete and register a replacement successfully.

### Backend Implementation [US2]

- [X] T023 [US2] Extend shared `PRODUCT_SELECT` in `ProductsRepository` (used by `page`, `findById`, `create`, `update`, `setDeleted`) to join `customer` (`slug`, `displayName`, filtering `customer: { deletedAt: null }` on `page` unless `includeDeleted`) and active `repositories` (`deletedAt: null`) in a single Prisma query, and update all `ProductsService` methods (`list`, `create`, `update`, `remove`, `restore`) to project `ProductView` pair slots (`productRepo`, `mcpRepo` with `isConnected` under `productos:ver` and `repository` details gated by `repositorios:ver`) citing `data-model.md` (`Product.customerDisplayName`, `Product.customerSlug`, `Product.productRepo`, `Product.mcpRepo`) in `apps/api/src/modules/clients/products.repository.ts` and `apps/api/src/modules/clients/products.service.ts`
- [X] T024 [US2] Update `RepositoriesService.register`, `update`, and `restore` to map Prisma `P2002` violations deterministically to `ConflictProblem` (`repo_role_taken` for `repositories_active_product_role_key` vs `repo_git_url_taken` for URL uniqueness) and update `RepositoriesController.register` `@Audit` with `presentFields: { hasGitCredential: "secretRefId" }` citing `data-model.md` (`Repository.(productId, repoRole)` active uniqueness) in `apps/api/src/modules/clients/repositories.service.ts` and `apps/api/src/modules/clients/repositories.controller.ts`

### Frontend Implementation [US2]

- [X] T025 [P] [US2] Add paginated `useProductsPage` query hook in `apps/web/src/features/clients/api/clients.ts` and add US2 `es-CL` keys (`products.title`, `products.emptyTitle`, `products.empty`, `products.filterCustomer`, `products.fields.*`, `products.repoStatus.*`, `products.actions.*`) in `apps/web/src/locales/es-CL.json`
- [X] T026 [US2] Create `ProductsSection` component (flat `PageSection` between Clients and Repositories, customer `FilterBar`, `ListState`/`EmptyState`/`FilteredEmptyState`, `Pager`, `StatusBadge` connected/pending non-color badges for `productRepo` & `mcpRepo`, and `RowActions` pending-slot connect actions gated by `repositorios:crear`) in `apps/web/src/features/clients/components/products-section.tsx`, mount it in `apps/web/src/features/clients/components/clients-page.tsx`, and update `ProductView` + `/api/v1/products` stubs across existing web tests (`clients-page.test.tsx`, `repository-form.test.tsx`, `integrations-page.test.tsx`, `mcp-factory-page.test.tsx`, `apps/web/e2e/`)

### Tests [US2]

- [X] T027 [P] [US2] Add unit tests for `ProductsService` (single-query pair projection across list/mutations, `productos:ver` vs `repositorios:ver` visibility boundary) and `RepositoriesService` (`repo_role_taken` vs `repo_git_url_taken` on register and restore, replacement after soft-delete) covering `024 AC-05`, `024 AC-06` in `apps/api/src/modules/clients/clients.spec.ts`
- [X] T028 [P] [US2] Add sibling Testing Library tests for `ProductsSection` (connected/pending badges, empty & filtered-empty states, customer filter, pending-slot row actions, focus return and fallback when final slot connects) covering `024 AC-06`, `024 AC-10` in `apps/web/src/features/clients/components/products-section.test.tsx`

---

## Phase 5: User Story 3 - Repository Registration Modal Pre-Fill, `allowedPaths` & Credential Controls (Priority: P2)

**Goal**: Opening `RepositoryForm` from a product's pending-slot action pre-selects organization, product, and missing role (focus on `gitUrl`), pre-fills org MCP defaults on `mcp_server` (branches + `secretRefId` only when holding `secretos:ver`), handles organization/role switches without `useEffect`, conditionally renders/clears `allowedPaths` for `product_app`, enforces `secretos:ver` parity on both `POST /repositories` and `PATCH /repositories/:id`, and wires per-field accessible errors.

**Independent Test**: Open `RepositoryForm` from a pending MCP slot on a configured org, verify pre-filled branches & credential and `allowedPaths` hidden; switch to `product_app` and verify `allowedPaths` appears; switch customer and verify resets; verify server rejects non-null `secretRefId` binding on both register and update when caller lacks `secretos:ver`.

### Backend Implementation [US3]

- [X] T029 [US3] Enforce `ensureCustomer(tenant, "secretos:ver", customerId)` in `RepositoriesService.register` when `input.secretRefId !== null` and in `RepositoriesService.update` when setting or changing `secretRefId` to a non-null UUID (preserving `secretos:rotar` when `gitUrl` also changes, allowing `secretos:rotar` to satisfy rebind on move) citing `data-model.md` (`Repository.secretRefId`, `Repository.allowedPaths`) in `apps/api/src/modules/clients/repositories.service.ts`

### Frontend Implementation [US3]

- [X] T030 [US3] Add US3 `es-CL` keys (`repos.fields.allowedPaths`, `repos.fields.allowedPathsHint`, `repos.fields.secretRef`, `repos.fields.noSecret`) in `apps/web/src/locales/es-CL.json`, and update `RepositoryForm` to accept optional prefill (`customerId`, `productId`, `repoRole`) with clean initial `isDirty: false`, `data-autofocus` on `gitUrl` when prefilled, `onChange`-driven customer reset and role-switch untouched-default sync (zero `useEffect`), conditional `allowedPaths` input for `product_app` only (cleared to `[]` on `mcp_server`), organization-scoped Vault credential `<NativeSelect>` placed **after** `forbiddenPaths` (preserving existing `patterns-forms.spec.ts` Tab order, with none option, host-aware filtering, empty/no-permission helpers), and per-field `aria-invalid`/`aria-describedby` errors citing `data-model.md` (`Repository.allowedPaths`, `Repository.secretRefId`) in `apps/web/src/features/clients/components/repository-form.tsx`, wiring prefill state + deterministic focus fallback in `apps/web/src/features/clients/components/clients-page.tsx`

### Tests [US3]

- [X] T031 [P] [US3] Update existing `clients.spec.ts` repository secret-binding test actors to include `secretos:ver` and add unit tests for `RepositoriesService.register` and `RepositoriesService.update` `secretos:ver` 403 denial, `secretos:rotar` on URL move, and host-matched credential binding covering `024 AC-08` in `apps/api/src/modules/clients/clients.spec.ts`
- [X] T032 [P] [US3] Update/extend `RepositoryForm` Testing Library tests for pre-fill defaults, `data-autofocus`, organization reset, role switch preserving dirty fields and clearing `allowedPaths`, Vault credential select + no-permission notice, and per-field `aria-describedby` errors covering `024 AC-07`, `024 AC-08`, `024 AC-10` in `apps/web/src/features/clients/components/repository-form.test.tsx`

---

## Phase 6: OpenAPI, Integration E2E, Playwright + Axe, and Quality Loop Convergence

**Purpose**: Regenerate deterministic OpenAPI spec & typed client, execute full supertest API e2e against real Postgres, Playwright + axe-core (`@critical`, `screenshot`/`video`/`trace` `'off'`, split under 300 lines/file), verify existing MCP e2e + auth refresh/throttle suites remain green, and converge all quality gates (`pnpm verify`).

- [X] T033 Regenerate deterministic OpenAPI spec and typed client (`node scripts/generate-openapi.mjs`) and verify `pnpm openapi:check`, `node scripts/check-api-contract.mjs`, and `pnpm casl` pass in `apps/api/openapi.json` and `packages/contracts/src/client.ts`
- [X] T034 Add supertest API e2e tests against real Postgres + SWC build (<300 lines/file) covering `GET /clients` (with & without `secretos:ver` masking), `POST /clients` (with MCP defaults + `clients.customer_created`), `PATCH /clients/:id/mcp-config` (200/401/403/422, non-secret preservation, `clients.customer_mcp_config_updated`), `POST /clients/:id/restore` (atomic cleanup), `GET /products` (pair slots with/without `repositorios:ver`), `POST /repositories` & `PATCH /repositories/:id` & `POST /repositories/:id/restore` (`secretos:ver` 403, `409 repo_role_taken` vs `repo_git_url_taken`), and `DELETE /secrets/:id` (`409 bound_to_customer_mcp_config` + `vault.secret_revoked` `denied` audit row) covering `024 AC-01`..`024 AC-09` in `apps/api/test/clients-mcp-settings.e2e.ts`
- [X] T035 Add modular Playwright + `@axe-core/playwright` E2E specs (each <300 lines, `@critical` on main flow, `screenshot`/`video`/`trace` `'off'`) covering organization MCP defaults creation & edit, Vault revoke conflict, product repository pair badges & pending-slot connect flow, pre-filled `RepositoryForm`, focus return/fallback, dirty-state discard, and light/dark + desktop/mobile WCAG 2.2 AA 0 violations covering `024 AC-01`..`024 AC-10` in `apps/web/e2e/clients-mcp-settings.spec.ts` and `apps/web/e2e/clients-mcp-settings-a11y.spec.ts`
- [X] T036 Run full quality loop & convergence gates (`pnpm lint:fast`, `pnpm lint` including `lint-migrations.mjs` + `depcruise` + `knip` + `check-colors` + `check-design-policy` + `check-i18n` + `check-diff-quality` + `check-component-tests`, `pnpm typecheck`, `pnpm test`, `node scripts/check-diff-coverage.mjs --gate`, `node scripts/check-spec-traceability.mjs --spec specs/024-org-mcp-repo-settings`, `pnpm test:e2e:api`, `pnpm test:e2e:mcp`, `pnpm verify`), update `quality-baseline.json` if any count drops, and confirm zero unchecked tasks remain

## Dependencies & Execution Order

- **Phase 1 → Phase 2**: Must complete first (contracts + `ROUTES`, Prisma migration, `ConflictProblem`, `AuditInterceptor`, `SecretBindingRegistry`, shared i18n keys).
- **Phase 3 (US1) & Phase 4 (US2)**: Can run in parallel after Phase 2 completes (US1 touches `Customers*` + `CustomerMcpConfigForm` + `VaultPage`; US2 touches `Products*` + `Repositories*` conflict mapping + `ProductsSection`).
- **Phase 5 (US3)**: Depends on Phase 3 (org MCP defaults in `CustomerView`) and Phase 4 (`ProductsSection` pending-slot trigger).
- **Phase 6**: Runs after Phases 3–5 complete; converges all gates until `pnpm verify` exits `0`.

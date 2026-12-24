# Implementation Plan: Automated GitHub MCP Server Repository Provisioning

**Branch**: `025-mcp-repo-provisioning` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `/specs/025-mcp-repo-provisioning/spec.md` (Clarify Pass 1 & Pass 2 completed)

## Summary

Deliver governed, fail-closed automated creation and initialization of private client MCP server repositories in GitHub (`POST /api/v1/products/:productId/mcp-repository/provision` + `GET /api/v1/products/:productId/mcp-provisioning-jobs`) built cleanly atop `024-org-mcp-repo-settings`. Uses an injectable pure GitHub REST API service (`GitHubProvisioningPort` / `GitHubProvisioningService`, zero `git` subprocesses, zero `force: true`), supports both the versioned built-in MAS starter (`templates/mcp-mas-starter/` loading `tools/secure-tool-wrapper.ts` directly from `templates/mcp-mas-secure-tool/secure-tool-wrapper.ts`) and pre-flight + post-create SHA-256 verified external GitHub templates, enforces DB-level single-flight concurrency and active-job Vault revocation protection, automatically registers the paired `mcp_server` repository with `DEFAULT_MCP_FORBIDDEN_PATHS`, and integrates a `022-form-modals`-compliant provisioning modal with seamless conflict/partial-failure handoff to `RepositoryForm`.

## Technical Context

- **Language/Version**: TypeScript (Node 26 LTS)
- **Primary Dependencies**: NestJS 12, Prisma 7, Zod 4, `@casl/ability` 7.1.3, React 19, Vite, TanStack Router/Query/Table v9, React Hook Form (zero new npm dependencies)
- **Storage**: PostgreSQL (`apps/api/prisma/schema/mcp-provisioning.prisma` + forward-only additive migration; `PrismaService.mcpRepoProvisioningJob` getter in `apps/api/src/modules/prisma/prisma.service.ts`)
- **Testing**: Vitest (API unit, Web Testing Library, API E2E against real Postgres + local HTTP GitHub double), Playwright + `@axe-core/playwright` (`@critical`, `screenshot`/`video`/`trace` `'off'`)
- **Target Platform**: Linux / Docker Compose (API + Web SPA)
- **Constraints**: `<= 300` non-blank/non-comment lines per new file, `<= 60` lines per function, `<= 3` callable params, `>= 80%` diff line & branch coverage, `0` ESLint/oxlint errors, `0` orphan/missing `es-CL` i18n keys, `0` forbidden audit metadata keys.

## MAS Stack Validation

| Gate | Status | Notes |
| --- | --- | --- |
| Fixed stack (`nestjs-react`) | PASS | Zero new npm dependencies |
| Modularity (`apps/api/src/modules/mcp-provisioning/`) | PASS | One-way DAG importing `ClientsModule`, `VaultModule`, `AuditModule`, `AuthzModule`, `PrismaModule`, `PlatformModule`; registered in `eslint/model-ownership.js`; strict `mas/module-layout` file suffixes (`*.service.ts`, `*.repository.ts`, `*.controller.ts`, `*.module.ts`, `*.token.ts`, `*.spec.ts`) |
| Authorization (`@casl/ability` `@Can()`) | PASS | `repositorios:provisionar` added to `repositoriesPermissions` (auto-synced via `permission-catalog.ts` & `seed.ts`); `secretos:ver` parity enforced on explicit `secretRefId` and job read masking |
| Audit (`AuditService`) | PASS | `mcp_provisioning.{started,succeeded,conflict_blocked,failed}` registered in `AUDIT_CATALOG`; `@NoAudit(...)` on `provision` controller with manual per-phase `AuditService.record`; zero forbidden metadata keys |
| Locale (`es-CL` only) | PASS | Phased additions to `apps/web/src/locales/es-CL.json`, 0 orphan keys |
| Public API Snapshots (`check-public-api.mjs`) | PASS | Updated via `node scripts/check-public-api.mjs --write` and documented in `api-snapshots/JUSTIFICATION.md` |
| Golden Secure Wrapper & Branch Invariants | PASS | `wrapperDigest === GOLDEN_WRAPPER_SHA256`, zero `force: true`, `private: true` enforced by schema + service |

## Reutilización

- **Shared Contracts (`@agentlab/contracts`)**: Reuses `GITHUB_OWNER_PATTERN`, `mcpGithubOwnerSchema`, `mcpTemplateRepoSchema`, `BRANCH_PATTERN`, `branchesDiffer`, `isSafeGitUrl` from `@agentlab/contracts/clients`; `GOLDEN_WRAPPER_PATH`, `GOLDEN_WRAPPER_SHA256` from `@agentlab/contracts/mcp-factory`; `problemResponseSchema` / `ProblemInput` from `@agentlab/contracts/problem` (extended additively with `meta` + `502`/`504`).
- **Backend Modules**: Reuses `VaultService.assertCustomerMcpSecret`, `VaultService.revealBound`, `SecretBindingRegistry` (`VaultModule`); `CustomersService.requireActive`, `ProductsService.requireLive` (new thin facade), `RepositoriesService.registerProvisioned` (new thin facade) (`ClientsModule`); `AuditService` (`AuditModule`); `ensureRecord`, `ensureCustomer`, `hasCustomerPermission` (`AuthzModule`); `secretFindings` (`RepoScannerModule` public barrel); `configString(config, "GITHUB_API_BASE_URL")` pattern from `GitHubHosting`.
- **Frontend Components & Hooks**: Reuses `FormDialog`, `useFormDialog` (with 1-line `returnFocus` modal guard), `useModalSubmit`, `useSuccessToast`, `FormBody`, `ModalForm`, `FormActions`, `SubmitButton`, `Input`, `Label`, `NativeSelect`, `StatusBadge`, `RowActions`, `fieldAriaProps`, `FieldError`, `errMsg`, `problemKey`, `useCustomerSecrets`, and a new shared `filterGithubPatSecrets` helper shared between `CustomerMcpConfigForm` and `McpProvisioningForm` to prevent `jscpd` duplication.
- **Templates**: Reuses `templates/mcp-mas-secure-tool/secure-tool-wrapper.ts` directly as the single source of truth for `tools/secure-tool-wrapper.ts` inside the built-in starter (`templates/mcp-mas-starter/`), resolved via walk-up directory search compatible with both `src/` and SWC `dist/src/`.

## Safe Migration Checklist

- [x] Forward-only additive SQL migration (`apps/api/prisma/migrations/20261223190000_mcp_repo_provisioning/migration.sql`) creating new table `mcp_repo_provisioning_jobs` and its indexes (`mcp_repo_provisioning_jobs_active_product_key` partial unique index on new table — zero `ALTER`/`DROP` on existing tables).
- [x] Nullable foreign keys (`repository_id`, `secret_ref_id`) use `ON DELETE SET NULL`; non-null `customer_id`, `product_id` reference `customers(id)` and `products(id)`.
- [x] Verified against `node scripts/lint-migrations.mjs` and applied to both `agentlab_dev` and `agentlab_test`.
- [x] `PrismaService` (`apps/api/src/modules/prisma/prisma.service.ts`) exposes `get mcpRepoProvisioningJob()`.

## Auth & Session Baseline

- Reuses existing cookie-based JWT + CSRF + TOTP + CASL `@Can()` baseline (`AuthModule`, `AuthzModule`, `PermissionsGuard`).
- Adds `repositorios:provisionar` to `repositoriesPermissions` in `apps/api/src/modules/clients/clients.permissions.ts` (auto-discovered by `permission-catalog.ts`, `seed.ts`, and `pnpm casl`; also added to `ALL_PERMISSIONS` in `apps/api/test/support/harness.e2e.ts`).
- `POST /api/v1/products/:productId/mcp-repository/provision` requires `@Can("repositorios:provisionar")` + `ensureRecord(..., product.customerId)` (404 on missing/soft-deleted/foreign); explicit `secretRefId` requires `ensureCustomer(..., "secretos:ver", product.customerId)`.
- `GET /api/v1/products/:productId/mcp-provisioning-jobs` requires `@Can("repositorios:ver")` + `ensureRecord(..., product.customerId)`, masking `secretRefId` to `null` when lacking `secretos:ver`.

## Eventos de bitácora

- `mcp_provisioning.started` (`neutral`, `result: "success"`): `customerId`, `productId`, `jobId`, `githubOwner`, `repoName`, `templateMode`
- `mcp_provisioning.succeeded` (`success`, `result: "success"`): `customerId`, `productId`, `jobId`, `repositoryId`, `gitUrl`, `productionBranch`, `integrationBranch`, `templateMode`
- `mcp_provisioning.conflict_blocked` (`warning`, `result: "denied"`): `customerId`, `productId`, `jobId`, `githubOwner`, `repoName`, `reason`
- `mcp_provisioning.failed` (`danger`, `result: "failure"`): `customerId`, `productId`, `jobId`, `githubOwner`, `repoName`, `errorCode`
- `clients.repository_registered` (existing, `success`): `customerId`, `productId`, `repositoryId`, `repoRole`, `hasGitCredential`
- `authz.access_denied` (existing, `danger`, `result: "denied"`): `requiredPermission`, `route`, `reason`, `customerId`
- All emitted manually via `AuditService` outside remote HTTP transactions (`@NoAudit("emits per-phase mcp_provisioning.* AuditService lifecycle events outside a request transaction")` on `McpProvisioningController.provision`), carrying `correlationId` and zero forbidden metadata keys (`AuditService.publicAuditMetadata()`).

## Project Structure

```text
templates/mcp-mas-starter/                     # Built-in MAS Node 26 MCP server starter files (zero secrets, zero tools/custom/*.ts)
packages/contracts/src/
  problem/index.ts                             # Additive meta + 502/504 PROBLEM_TITLES
  audit/index.ts                               # 4 mcp_provisioning.* events in AUDIT_CATALOG
  vault/index.ts                               # revokeBlockedByProvisioning message
  mcp-provisioning/index.ts                    # Schemas, productIdParamSchema, MCP_REPO_NAME_PATTERN, suggestMcpRepoName, DEFAULT_MCP_FORBIDDEN_PATHS, messages
  index.ts                                     # ROUTES registration + 502/504 PROBLEM_STATUSES
apps/api/prisma/
  schema/mcp-provisioning.prisma               # McpRepoProvisioningJob model + indexes
  schema/clients.prisma & vault.prisma         # Inverse provisioningJobs relations
  migrations/20261223190000_mcp_repo_provisioning/migration.sql
apps/api/src/
  http/{problem,problem.filter}.ts             # meta on ValidationProblem/ConflictProblem + new RemoteProblem (502/504)
  modules/prisma/prisma.service.ts             # get mcpRepoProvisioningJob()
  modules/vault/vault.service.ts               # Map bound_to_provisioning_job -> VAULT_MESSAGES.revokeBlockedByProvisioning
  modules/clients/                             # repositorios:provisionar, CustomersService export, ProductsService.requireLive, RepositoriesService.registerProvisioned
  modules/mcp-provisioning/                    # Dedicated Nest module (strict mas/module-layout suffixes):
    mcp-provisioning.token.ts                  # GITHUB_PROVISIONING_PORT, GitHubProvisioningPort, ProvisioningRemoteError, timing constants
    starter-blueprint.service.ts               # Walk-up loader for templates/mcp-mas-starter/ + golden wrapper verified vs GOLDEN_WRAPPER_SHA256
    github-provisioning.service.ts             # Pure GitHub REST service (redirect: error, 15s timeout, zero force: true)
    mcp-provisioning.repository.ts             # Prisma McpRepoProvisioningJob repository + stale sweep
    mcp-provisioning-bindings.service.ts       # SecretBindingCheck (blocks revoke ONLY while status='provisioning')
    mcp-provisioning.service.ts                # Orchestration, pre-flight, concurrency, auto-register, audit
    mcp-provisioning.controller.ts             # POST provision (@NoAudit) + GET jobs
    mcp-provisioning.module.ts                 # Registered in AppModule
    index.ts                                   # Public barrel (McpProvisioningModule, McpProvisioningService, GITHUB_PROVISIONING_PORT, GitHubProvisioningPort ONLY)
apps/web/src/
  shared/hooks/use-form-dialog.ts              # 1-line returnFocus guard when another modal dialog is open
  shared/hooks/use-success-toast.ts            # mcpRepositoryProvisioned entity
  shared/components/problem-message.tsx        # BY_CODE mappings for all 025 codes (incl. remote_init_failed, bound_to_provisioning_job)
  features/clients/
    api/mcp-provisioning.ts                    # useProvisionMcpRepository + filterGithubPatSecrets helper
    components/
      mcp-provisioning-form.tsx                # Modal form (<=300 lines) + sibling test
      mcp-provisioning-dialog.tsx              # Extracted FormDialog wrapper + afterClose handoff (keeps ClientsPage <= 60 lines)
      products-section.tsx                     # 3-item RowActions (connect product, create MCP, connect MCP)
      repository-form.tsx                      # RepositoryPrefill.gitUrl support + autofocus forbiddenPaths
      clients-page.tsx                         # Mounts McpProvisioningDialog
```

## Complexity Tracking

No constitution violations or architectural exceptions required.

# Implementation Plan: Organization MCP Repository Settings and Product Repository Pairing

**Branch**: `024-org-mcp-repo-settings` | **Date**: 2026-12-23 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/024-org-mcp-repo-settings/spec.md`

## Summary

Extend the `clients` domain (`Customer`, `Product`, `Repository`), `vault` secret revocation binding port, `audit` failure/denial capture, shared `@agentlab/contracts/clients` & `@agentlab/contracts/audit`, and the `apps/web` Clients & Repositories console so every organization can configure prospective MCP repository defaults (target GitHub owner, optional template repository, default branches, and GitHub PAT Vault credential) in separate modals, every product explicitly displays its connected/pending repository pair (`product_app` + `mcp_server`) in a single paginated query, active `(product, role)` uniqueness is enforced at the database layer on both registration and restore, and the repository registration modal pre-fills organization defaults and exposes Vault credential and conditional `allowedPaths` fields with full WCAG 2.2 AA accessibility.

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)
**Node.js Active LTS**: `26.15.0` (exact pin in `.nvmrc`, major `26` in `engines.node: ">=26"`, `@types/node`, CI, Docker, and README; Corepack via `npm i -g corepack@latest && corepack enable`, `packageManager: pnpm@12.18.0`)
**Language/Version**: TypeScript strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, zero `any`), Node.js `26.15.0` ESM + SWC (`nest-cli.json` `builder: "swc"`, `typeCheck: true`)
**Primary Dependencies**: NestJS 12, Prisma 7 (`prisma-client` + `@prisma/adapter-pg`, `apps/api/prisma.config.ts` at API root), Zod 4 (`nestjs-zod`), `@casl/ability` 7.1.3 + `@casl/prisma`, `nestjs-pino`, React 19, Vite, Tailwind CSS 4 (`packages/ui` source-only), TanStack Router (`queryClient.query` in loaders), TanStack Query 5, TanStack Table 9, React Hook Form + `@hookform/resolvers/zod`, `react-i18next` (`es-CL` only — no `en.json` or language switcher)
**Storage**: PostgreSQL 16 (Prisma 7 migrations under `apps/api/prisma/migrations`, per-domain schemas under `apps/api/prisma/schema/`)
**Testing**: Vitest (unit + Testing Library + supertest API e2e + MCP e2e against real PostgreSQL) and Playwright + `@axe-core/playwright` (`screenshot`/`video`/`trace` `'off'`, `@critical` tag on primary flow)
**Target Platform**: Linux EC2 + Docker Compose (API + SPA) with RDS PostgreSQL and AWS SSM / Secrets Manager or local encrypted dev vault
**Project Type**: pnpm monorepo (`apps/api`, `apps/web`, `packages/contracts`, `packages/ui`, `packages/knowledge-mcp`)
**Performance Goals**: p95 < 300 ms on `GET /api/v1/clients`, `GET /api/v1/products`, `PATCH /api/v1/clients/:id/mcp-config`, and `POST /api/v1/repositories`; single Prisma query per paginated page (zero N+1 queries)
**Constraints**: Strict modularity (`apps/api/src/modules/<domain>/`, Prisma only in `*.repository.ts`, thin controllers, `Clock`/`IdGenerator` DI from `modules/platform`, no `useEffect` outside `apps/web/src/shared/hooks/**`, zero new npm dependencies, diff coverage >= 80% on new lines and branches, `quality-baseline.json` never increases)
**Scale/Scope**: Multi-tenant B2B control plane (tens to hundreds of organizations, hundreds to low thousands of products and repositories); paginated server-side lists (`pageSize` default 20, max 100)

## Auth & Session Baseline

Although this feature assumes an already authenticated session, the project's existing `AuthModule` + `AuthzModule` baseline applies unconditionally to all routes added or extended here: short-lived JWT access tokens + rotating refresh tokens in HttpOnly/Secure/SameSite cookies with reuse detection, Argon2id password hashing, signed double-submit CSRF protection (`csrf-csrf`), global `JwtAuthGuard` + `PermissionsGuard` (`@Can('category:action')`, deny by default), TOTP MFA for admin roles, and `ProblemFilter` auditing `401`/`403`/tenant `404` as `authz.access_denied`.

Authentication security checklist (not introducing new auth flows):
- [x] One-time passwords/tokens, account recovery, login lockout, password change, SMTP TLS, guard bypasses: **Not applicable** — this feature adds no authentication, login, password recovery, or session-issuance flows; all routes inherit existing `AuthModule`/`AuthzModule` guards and throttling unchanged.

## Constitution Check

- **Principle I (Security & Access Control)**: PASS — Server-side `@Can()` guards + customer-scope checks on every route; `mcpSecretRefId` masked on read and gated by `secretos:ver` on mutation; `providerType === "github_pat"` + `allowedHost === "github.com"` enforced on org MCP credentials; `secretos:ver` parity enforced on both `POST /repositories` and `PATCH /repositories/:id`; no credentials ever logged or returned.
- **Principle II (Traceability & Auditability)**: PASS — Append-only audit trail in the same `UnitOfWork` transaction (`clients.customer_created`, new `clients.customer_mcp_config_updated`, `clients.repository_registered`, `clients.customer_restored`, explicit `denied` path for `vault.secret_revoked`, and `authz.access_denied`).
- **Principle III (Explicit Data Models & Integrity)**: PASS — Explicit schema in `data-model.md`, additive forward-only migration, partial unique index `repositories_active_product_role_key` on `(product_id, repo_role) WHERE deleted_at IS NULL`, `FOR UPDATE`/`FOR SHARE` lock serialization between Vault revoke and customer restore/binding.
- **Principle IV (Operational Performance & Reliability)**: PASS — Single-query product+customer+repositories pagination (zero N+1), indexed FK `customers_mcp_secret_ref_id_idx`, bounded pagination.
- **Principle V (Unit Testing)**: PASS — Unit tests for contracts/schemas, `CustomersService`, `ProductsService`, `RepositoriesService`, `VaultService`, `ProblemFilter`/`AuditInterceptor`, and Testing Library tests for `CustomerForm`, `CustomerMcpConfigForm`, `ProductsSection`, `RepositoryForm`, and `VaultPage`.
- **Principle VI & VII (Administrative Usability & Failure Management)**: PASS — Separate accessible modals (`022-form-modals`), explicit empty/filtered-empty states, non-blocking no-secret/no-permission helpers, structured RFC 9457 conflict codes mapped to localized `es-CL` messages.
- **Principle VIII–XIII (Stack-Constrained Design, Clean Code, Commits, Hygiene)**: PASS — Zero new dependencies, zero `any`, `Clock`/`IdGenerator` injection, `pnpm lint` + `pnpm verify` + quality loop enforced.

## Safe Migration Checklist

- [x] New SQL lives in a new `apps/api/prisma/migrations/<timestamp>_org_mcp_repo_settings/migration.sql`. No edits to any migration already on `master`.
- [x] `NOT NULL` columns on existing `customers` table (`mcp_production_branch`, `mcp_integration_branch`) declare explicit `DEFAULT` values (`'master'`, `'testing'`). No `UPDATE` assigns `NULL` before `DROP NOT NULL`.
- [x] No `DROP COLUMN`, `DROP TABLE`, or renames (purely additive schema + partial unique index); `-- mas:allow-destructive` not required.
- [x] `tasks.md` includes `pnpm lint` (running `scripts/lint-migrations.mjs` and `scripts/check-migration-fixtures.mjs`) and verifies the existing `.github/workflows/upgrade-on-data.yml` job stays green.

## Reutilización

Review of existing common and domain modules before writing code:
- **Tabular import / File upload / Mail**: Not used by this feature (`tabular-import.md`, `file-upload.md`, `mail.md` reviewed — not applicable).
- **Modal infrastructure (`apps/web/src/shared/`)**: Reuses `FormDialog`, `useFormDialog`, `FormDialogTrigger`, `ModalForm`, `FormBody`, `FormActions`, `SubmitButton`, `useFormDialogBinding`, `useModalSubmit`, `useSuccessToast`, `StatusBadge`, `RowActions`, `DataTable`, `FilterBar`, `ListState`, `EmptyState`, `FilteredEmptyState`, and `Pager` without creating parallel abstractions.
- **Backend cross-cutting modules**: Reuses `VaultService` + `SecretBindingRegistry` (`modules/vault`), `AuditInterceptor` + `AuditService` (`modules/audit`), `UnitOfWork` (`modules/prisma`), `SystemClock` / `SystemIdGenerator` (`modules/platform`), `ValidationProblem` + `ProblemFilter` (`http/`), and `ensureCustomer`/`ensureRecord`/`scopeWhere` (`modules/authz`).
- **Generic extension justified**: Extending `ProblemFilter` / `http/problem.ts` with a reusable `ConflictProblem` (409 carrying RFC 9457 `errors`) and extending `SecretBindingRegistry` with `findBindingReason` are generic cross-domain capabilities shared by `clients`, `vault`, and upcoming `025-mcp-repo-provisioning`, so they belong in `http/` and `modules/vault` rather than ad hoc per-controller hacks.

## Failure Modes & Error Handling

- **Empty states**: No clients → `EmptyState` (`clients.emptyTitle`); no products → `EmptyState` (`products.emptyTitle` / `products.empty`); filtered products with no matches → `FilteredEmptyState`; zero eligible GitHub PAT secrets for a customer → credential selector remains usable with `"Sin credencial (ninguna)"` and non-blocking helper text (`clients.mcpConfig.fields.noEligibleSecrets`).
- **Validation errors**: Invalid GitHub owner, invalid `owner/repo` template, invalid branch name, identical effective branches, or cross-tenant/wrong-provider secret → RFC 9457 `422` with per-field `errors`, rendered inline adjacent to each field with `aria-invalid` + `aria-describedby`, keeping modal open and user input intact.
- **Conflict errors (`409`)**: Duplicate active `(productId, repoRole)` → `ConflictProblem` (`repo_role_taken` → `repos.validation.duplicateRole`); duplicate Git URL → `ConflictProblem` (`repo_git_url_taken` → `repos.validation.duplicateGitUrl`); Vault revoke blocked by customer MCP config → `ConflictProblem` (`bound_to_customer_mcp_config` → `vault.revokeBlockedByCustomerMcp`) + `denied` audit row; Vault revoke blocked by repository/integration → `ConflictProblem` (`bound_to_repository` → `vault.revokeBlocked`).
- **Permission errors**: Missing `clients:editar` → action hidden in UI, server returns `403` + `authz.access_denied`; missing `secretos:ver` while holding `clients:editar`/`repositorios:crear` → `mcpSecretRefId` masked (`null`) on read, credential dropdown displays localized unavailable notice (`clients.mcpConfig.fields.secretPermissionRequired`), non-secret updates omit `mcpSecretRefId` and succeed, direct attempts to mutate `mcpSecretRefId` or bind a non-null `secretRefId` return `403` + `authz.access_denied`; missing `repositorios:ver` while holding `productos:ver` → product pair shows `isConnected` without `repository` URL/branches.
- **Unexpected errors**: Controlled RFC 9457 `500` without stack traces or internal details; modal stays open with inline `role="alert"` and correlationId logged via `nestjs-pino`.

## Eventos de bitácora

Every mutating event in `spec.md` is recorded in the same `UnitOfWork` transaction as the business write (and on failure/denial via `AuditInterceptor` / `ProblemFilter`), with zero secrets, passwords, or tokens in metadata:

| Event Key | Nest Handler & Decorator | Catalog Entry (`packages/contracts/src/audit/index.ts`) | Safe Metadata Recorded | Transaction & Result |
| --- | --- | --- | --- | --- |
| `clients.customer_created` | `ClientsController.create` — `@Audit("clients.customer_created", { entity: "Customer", fields: { slug: "slug", mcpGithubOwner: "mcpGithubOwner" }, presentFields: { hasMcpDefaults: "mcpGithubOwner" } })` | Existing (`tone: "success"`) | `customerId`, `slug`, `mcpGithubOwner`, `hasMcpDefaults` | Same `UnitOfWork` tx (`success`) |
| `clients.customer_mcp_config_updated` | `ClientsController.updateMcpConfig` — `@Audit("clients.customer_mcp_config_updated", { entity: "Customer", fields: { mcpGithubOwner: "mcpGithubOwner", mcpTemplateRepo: "mcpTemplateRepo", mcpProductionBranch: "mcpProductionBranch", mcpIntegrationBranch: "mcpIntegrationBranch", hasMcpCredential: "hasMcpSecretRef" } })` | **New** (`i18nKey: "activity.events.clients.customer_mcp_config_updated"`, `tone: "neutral"`) | `customerId`, `mcpGithubOwner`, `mcpTemplateRepo`, `mcpProductionBranch`, `mcpIntegrationBranch`, `hasMcpCredential` | Same `UnitOfWork` tx (`success`) |
| `clients.repository_registered` | `RepositoriesController.register` — `@Audit("clients.repository_registered", { entity: "Repository", fields: { repoRole: "repoRole", productId: "productId" }, presentFields: { hasGitCredential: "secretRefId" } })` | Existing (`tone: "success"`) | `customerId`, `productId`, `repositoryId`, `repoRole`, `hasGitCredential` | Same `UnitOfWork` tx (`success`) |
| `clients.customer_restored` | `ClientsController.restore` — `@Audit("clients.customer_restored", { entity: "Customer", fields: { slug: "slug", hasClearedRevokedMcpCredential: "hasClearedRevokedMcpCredential" }, stripFields: ["hasClearedRevokedMcpCredential"] })` | Existing (`tone: "neutral"`) | `customerId`, `slug`, `hasClearedRevokedMcpCredential` *(stripped before HTTP JSON serialization)* | Same `UnitOfWork` tx (`success`) |
| `vault.secret_revoked` | `VaultController.revoke` — `@Audit("vault.secret_revoked", { entity: "SecretReference", onFailure: "vault.secret_revoked" })` | Existing (`tone: "warning"`) | `customerId`, `reason` (`bound_to_customer_mcp_config` / `bound_to_repository`); `subjectId` = credential ID | Same tx on `success`; explicit `denied` row on `ConflictProblem` throw |
| `authz.access_denied` | `ProblemFilter.recordDenial` (global) | Existing (`tone: "danger"`) | `requiredPermission`, `route`, `reason`, `customerId`, `status` | Recorded on 401/403/tenant 404 (`denied`) |

Pure reads (`GET /clients`, `GET /products`, `GET /repositories`) are not audited.

## Language Strings & User-Facing Copy

**Product Locale**: `es-CL` (only declared locale in this project; no `en.json` or language switcher).

### Spec Cross-Reference
- All product-locale strings map 1:1 to `specs/024-org-mcp-repo-settings/spec.md` (`## User-Facing Copy`) and are stored in `apps/web/src/locales/es-CL.json`, verified by `scripts/check-i18n.mjs`.

### New or Changed Strings (summary — full table in `spec.md#user-facing-copy`)
- `clients.fields.mcpConfig` ("Configuración MCP"), `clients.actions.configureMcp` ("Configurar MCP"), `clients.mcpConfig.*` (modal title, section title/hint, field labels, `"Sin configurar"`, `"Sin credencial (ninguna)"`, empty/no-permission helpers, validation errors), `toast.updated.customerMcpConfig` ("Configuración MCP actualizada").
- `products.title` ("Productos y pares de repositorios"), `products.emptyTitle`, `products.empty`, `products.filterCustomer`, `products.fields.customer`, `products.fields.product`, `products.fields.productRepo`, `products.fields.mcpRepo`, `products.repoStatus.connected` ("Conectado"), `products.repoStatus.pending` ("Pendiente"), `products.actions.connectProductRepo`, `products.actions.connectMcpRepo`.
- `repos.fields.allowedPaths`, `repos.fields.allowedPathsHint`, `repos.fields.secretRef`, `repos.fields.noSecret`, `repos.validation.duplicateRole`, `repos.validation.duplicateGitUrl`.
- `vault.revokeBlockedByCustomerMcp`, `activity.events.clients.customer_mcp_config_updated`.

## Native Capability Reuse Review

- **Native APIs/modules/tables reviewed**: Existing `Customer`, `Product`, `Repository`, `SecretReference` Prisma models; `ClientsModule`, `VaultModule` (`SecretBindingRegistry`), `AuditModule`, `AuthzModule`; `FormDialog`, `DataTable`, `StatusBadge`, `RowActions`.
- **Existing capability reused**: Extending existing `Customer` table and `ClientsModule` / `VaultModule` / `clients` web feature directly rather than creating redundant tables or duplicate modules.
- **Custom implementation required**: Yes — additive columns on `Customer`, partial unique index on `Repository`, `CustomerMcpSecretBindingCheck`, `ConflictProblem`, `PATCH /clients/:id/mcp-config`, `CustomerMcpConfigForm`, and `ProductsSection`.
- **Justification**: Native entities already own these domains; additive extensions avoid parallel sources of truth.
- **Risks introduced**: Pre-existing duplicate active `(product_id, repo_role)` rows would fail the partial unique index migration (mitigated by fail-fast policy and `upgrade-on-data` verification); additive `CustomerView`/`ProductView` fields are backward-compatible once `apps/api/openapi.json` and `packages/contracts/src/client.ts` are regenerated from `packages/contracts/src/index.ts#ROUTES`; upgrading F1 ("Nuevo cliente") from `sm` (480 px) to `md` (560 px) supersedes 022 FR-019 sizing and updates `form-dialog-fixtures.ts` (`F1.width: MD`) while flagging 3 weekly visual baselines (`form-dialog-light`, `toast-light`, `empty-state-light`) for owner review.

## MAS Stack Validation

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)

### Stack Alignment
- **PASS** — Strictly stays inside `packages/contracts`, `apps/api`, and `apps/web` with zero new npm dependencies.

### Stack Constraints
- **PASS** — `apps/api/prisma.config.ts` at package root, English PascalCase Prisma models with `@@map`/`@map`, compiled `@agentlab/contracts` exports, source-only `packages/ui`, `queryClient.query` in loaders, no `useEffect` outside `apps/web/src/shared/hooks/**`, `Clock`/`IdGenerator` DI in services, thin controllers, Prisma confined to `*.repository.ts`.
- **PASS (Locale resolution)** — Spec requires only `es-CL` (matching the existing project); only `apps/web/src/locales/es-CL.json` is updated, with no `en.json` or language switcher added.

### Security Guideline Alignment
- **PASS** — Global `JwtAuthGuard` + `PermissionsGuard` (`@Can`), customer-scope isolation, `secretos:ver` gating on secret read/write/bind, `github_pat` + `github.com` validation on org MCP credentials, `FOR UPDATE`/`FOR SHARE` serialization, append-only `AuditModule`, RFC 9457 errors without sensitive leakage, WCAG 2.2 AA + axe-core.

### Expected Artifact Coverage
- **PASS** — Covers Prisma migration + `upgrade-on-data`, OpenAPI snapshot regeneration (`scripts/generate-openapi.mjs`), `packages/contracts` schema tests, API unit + supertest e2e tests against real Postgres (401, 403, 409, 422, 200/201), Testing Library component tests, Playwright + axe-core (`@critical`, `screenshot`/`video`/`trace` `'off'`), and `check-spec-traceability` (`024 AC-01`..`AC-10`).

### Compatibility And Anti-Patterns
- **PASS** — Zero `any`, zero `console.*` in `src/`, zero `no-magic-numbers` violations, zero `useEffect` in feature code, zero literal colors/copy, zero circular imports (`madge` + `depcruise`).

### Deviations
| Rule | Severity | Reason | Mitigation | Approval |
| --- | --- | --- | --- | --- |
| N/A | N/A | No deviations from `nestjs-react` stack or constitution | — | — |

## Quality Loop & Verification Plan

- Fast loop during edits: `pnpm lint:fast` (`oxlint --deny-warnings`), `pnpm typecheck`, targeted Vitest specs.
- Full quality loop (`docs/quality-loop.md`, up to 3 rounds until 0 findings): `pnpm lint` (ESLint, `depcruise`, `knip`, `check-colors`, `check-design-policy`, `check-i18n`, `lint-migrations`, `check-diff-quality`, `check-component-tests`), `pnpm verify` (including `check-diff-coverage.mjs` >= 80% new lines & branches, `check-api-contract.mjs`, `check-spec-traceability.mjs --spec specs/024-org-mcp-repo-settings`, and `verify:e2e`).
- Update `package.json#scripts.verify` to include `node scripts/check-spec-traceability.mjs --spec specs/024-org-mcp-repo-settings` and update `quality-baseline.json` if any baseline count drops.

## Project Structure

### Documentation (this feature)

```text
specs/024-org-mcp-repo-settings/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── clients-api.md
├── checklists/
│   └── requirements.md
└── tasks.md
```

### Source Code (files added or modified)

```text
packages/contracts/src/
├── index.ts                                        # Register PATCH /api/v1/clients/{id}/mcp-config in ROUTES
├── client.ts                                       # Regenerated typed API client
├── audit/index.ts                                  # Add clients.customer_mcp_config_updated
├── vault/index.ts                                  # Add VAULT_MESSAGES.revokeBlockedByCustomerMcp i18nKey
└── clients/index.ts                                # MCP schemas, CLIENT_MESSAGES i18nKeys, CustomerView & ProductView extensions

apps/api/
├── openapi.json                                    # Deterministically regenerated OpenAPI spec
├── prisma/
│   ├── schema/clients.prisma                       # Customer MCP columns & FK index
│   ├── schema/vault.prisma                         # Inverse mcpCustomers relation
│   └── migrations/<ts>_org_mcp_repo_settings/
│       └── migration.sql                           # Additive columns + partial unique index
└── src/
    ├── http/problem.ts                             # Add ConflictProblem (409 + RFC 9457 errors)
    ├── http/page.ts                                # Constraint-aware conflict helper
    ├── modules/audit/audit.interceptor.ts          # Capture safe denial reason/customerId & strip audit-only fields
    ├── modules/audit/audit-details.service.ts      # Support presentFields & error-carried reason/customerId metadata
    ├── modules/vault/secret-bindings.service.ts    # Add bindingReason / findBindingReason
    ├── modules/vault/vault.repository.ts           # Return structured binding reason in revokeUnbound
    ├── modules/vault/vault.service.ts              # Throw ConflictProblem + isSecretActiveForBinding helper
    ├── modules/vault/vault.controller.ts           # onFailure: "vault.secret_revoked"
    ├── modules/clients/clients-contracts.spec.ts   # Unit tests for new Zod schemas & validators
    ├── modules/clients/customers.repository.ts     # Select/write MCP columns + isSecretBoundByCustomer
    ├── modules/clients/customers.service.ts        # updateMcpConfig, read masking, atomic restore cleanup
    ├── modules/clients/clients.controller.ts       # PATCH /clients/:id/mcp-config + extended audit metadata
    ├── modules/clients/customer-mcp-bindings.service.ts  # SecretBindingCheck registered on init
    ├── modules/clients/products.repository.ts      # Shared PRODUCT_SELECT joining customer + active repo pair
    ├── modules/clients/products.service.ts         # Permission-aware ProductView pair slot mapping across all methods
    ├── modules/clients/repositories.service.ts     # secretos:ver parity + repo_role_taken vs repo_git_url_taken
    ├── modules/clients/repositories.controller.ts  # hasGitCredential audit metadata via presentFields
    └── modules/clients/clients.module.ts           # Register CustomerMcpSecretBindings

apps/web/src/
├── locales/es-CL.json                              # All new es-CL strings from spec
├── shared/components/problem-message.tsx           # Map RFC 9457 conflict codes to i18n keys
├── shared/hooks/use-success-toast.ts               # Add customerMcpConfig toast key
├── features/vault/components/vault-page.tsx        # Use problemKey for revoke conflict alert/toast
└── features/clients/
    ├── api/clients.ts                              # useUpdateCustomerMcpConfig, useProductsPage, useCustomerSecrets
    └── components/
        ├── clients-page.tsx                        # MCP overview column, ProductsSection, Configurar MCP modal (2nd menu item), prefilled RepositoryForm
        ├── customer-form.tsx                       # Optional MCP defaults fieldset + per-field aria errors
        ├── customer-form.test.tsx                  # Sibling Testing Library test for CustomerForm
        ├── customer-mcp-config-form.tsx            # New modal form for organization MCP configuration
        ├── customer-mcp-config-form.test.tsx       # Sibling Testing Library test
        ├── products-section.tsx                    # Dedicated products & repository pairs section
        ├── products-section.test.tsx               # Sibling Testing Library test
        ├── repository-form.tsx                     # Prefill defaults, conditional allowedPaths, secret select after forbiddenPaths, per-field aria errors
        └── repository-form.test.tsx                # Updated & extended Testing Library tests

apps/web/e2e/
├── api-mock.ts                                     # Updated CustomerView / ProductView fixtures
├── form-dialog-fixtures.ts                         # Update F1 width to MD (560 px) & fixtures
├── clients-mcp-settings.spec.ts                    # Playwright (@critical) core flows (<300 lines)
└── clients-mcp-settings-a11y.spec.ts               # Playwright + axe-core light/dark/mobile matrix (<300 lines)

package.json                                        # Add --spec specs/024-org-mcp-repo-settings to verify
```

**Structure Decision**: Extends the existing `clients`, `vault`, and `audit` domain modules in place without introducing unnecessary new top-level domains, keeping strict barrel exports, repository-only Prisma access, and `packages/contracts` as the single schema source of truth.

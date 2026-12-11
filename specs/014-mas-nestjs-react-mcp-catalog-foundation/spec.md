# Feature Specification: MAS NestJS + React Foundation and Client MCP Tool Catalog

**Feature Branch**: `014-mas-nestjs-react-mcp-catalog-foundation`
**Created**: 2026-12-10
**Status**: Draft
**Stack**: `nestjs-react` (`mas-core` + `mas-stack-nestjs-react`)
**Input**: Migrate AgentLab's surviving core to the official MAS-Consultores `nestjs-react` monorepo stack and establish the MCP-first multi-tenant catalog of clients, products, repositories, secrets, static repository/tool scanner, and client MCP tool inventory.

## Architecture & Modularity Contract

- **Monorepo Layout**:
  - `apps/api`: NestJS backend with Prisma/PostgreSQL, `nestjs-zod` + `ZodValidationPipe`, `@nestjs/swagger` (versioned `openapi.json`), `nestjs-pino` structured JSON logging with `correlationId` and PII masking, global deny-by-default `AuthGuard` (HttpOnly session cookies + CSRF validation), CASL `AuthzModule` (`@Can()` + `@casl/prisma` `accessibleBy()`), and append-only `AuditModule`.
  - `apps/web`: React + TypeScript SPA with TanStack Router (lazy feature routes + Zod `validateSearch`), TanStack Query, TanStack Table (server-side pagination/sorting/filtering), React Hook Form + `zodResolver`, and `@casl/react` for UI visibility only.
  - `packages/contracts`: Single shared coupling between `apps/api` and `apps/web` containing Zod v4.2+ DTO/query/response schemas and the audit event catalog (`packages/contracts/src/audit/index.ts`).
- **New NestJS Modules** (`apps/api/src/modules/`):
  - `auth` (session authentication, CSRF, OIDC/local dev login)
  - `authz` (CASL abilities, permission manifests, `pnpm permissions:sync`)
  - `audit` (append-only `AuditLog`, PII masking, paginated query + CSV/JSONL export)
  - `vault` (tenant-scoped secret references, encrypted local dev backend, port ready for AWS SSM/Secrets Manager in `016`)
  - `clients` (multi-tenant customers, products, and linked `mcp_server` / `product_app` Git repositories with `productionBranch` default `master` and `integrationBranch` default `testing`)
  - `repo-scanner` (zero-execution static TypeScript repository scanner porting the legacy mapper for `tools/core/*.ts`, `tools/custom/*.ts`, and PHP/TS/JS/Python endpoints)
  - `mcp-catalog` (client MCP tool inventory, lifecycle states, contract compliance metadata, and ownership tracking)
- **New Web Features** (`apps/web/src/features/`):
  - `auth`, `clients`, `mcp-catalog`, `vault`, `audit` — each with a barrel `index.ts` and zero cross-feature deep imports.
- **No Prototype Port**: Greenfield MAS console UI built on the `nestjs-react` stack conventions using `lucide-react` icons (fallback per stack constitution when no external HTML prototype is supplied).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Manage Clients, Products, and Linked Git Repositories (Priority: P1)

As a platform administrator, I want to register MAS clients, their products (e.g., `masclientadmin`, `sgdhabitat`), and their linked Git repositories (both the client's MCP server repository and product application repository) with explicit branch and path guardrails so AgentLab knows where to read product endpoints and where to publish MCP tools.

**Why this priority**: Every downstream workflow—static scanning, MCP tool generation, and PR governance—depends on accurate multi-tenant client, product, and repository registration.

**Independent Test**: Authenticate as an admin with `clients:crear` and `repositorios:crear`, register client `enaex_brasil` and product `sgdhabitat`, attach a `product_app` repo (`https://github.com/MAS-Consultores/SGDHabitat.git`) and an `mcp_server` repo with `productionBranch="master"`, `integrationBranch="testing"`, `allowedPaths`, and `forbiddenPaths`, then query the paginated list and verify soft-delete and restore work with audit entries.

### User Story 2 - Scan Client Repositories and Populate the MCP Tool Inventory (Priority: P1)

As a platform engineer, I want AgentLab to statically scan a registered client's MCP server repository (`tools/core/*.ts`, `tools/custom/*.ts`) and product repository (CakePHP/Moodle/TS/JS/Python routes and services) without executing target repository code, and automatically populate the client's MCP Tool Inventory with lifecycle status and MAS contract compliance indicators.

**Why this priority**: Knowing what tools already exist per client and which endpoints are exposed in the product repository is the core value of the MCP-first control plane.

**Independent Test**: Trigger a scan against a fixture MCP repository and a CakePHP/Moodle fixture repository; verify `tools/core/` and `tools/custom/` tools are discovered, named against `plataforma_recurso_accion`, checked for MAS contract metadata (Zod schema, timeout, max-50 bound, PII-masked audit), stored in the client MCP Tool Inventory without executing any file from the scanned repo, and returned via paginated API and UI table.

### User Story 3 - Govern Secrets, RBAC Permissions, and ISO 27001 Audit Activity (Priority: P1)

As a security/operations administrator, I want tenant-scoped secret references (GitHub PAT, LiteLLM API key, client service tokens) managed with zero raw-secret exposure, strict CASL `category:action` RBAC on every endpoint, and an append-only Audit Activity (`Actividad`) view with server-side filters and CSV/JSONL exports.

**Why this priority**: MAS constitution and ISO 27001 compliance require deny-by-default authorization, secret hygiene, and immutable audit trails before any code generation or PR workflow is enabled.

**Independent Test**: Create/rotate/revoke a secret reference and verify raw values never appear in HTTP responses, logs, or audit payloads; verify unauthorized users receive `403` on protected endpoints; verify every mutation writes an append-only `AuditLog` record visible in paginated `Actividad` and exportable as CSV/JSONL, while `PUT`/`PATCH`/`DELETE` on audit endpoints are rejected.

### Edge Cases

- A repository registration attempts to set `productionBranch` and `integrationBranch` to the same branch, or leaves `forbiddenPaths` empty -> rejected with RFC 9457 `422` validation error.
- A repository scan encounters binary files, symlinks pointing outside the checkout directory, or >5,000 files -> symlinks escaping workspace are skipped, binaries are ignored, and scan bounds fail safely with a structured diagnostic.
- A user from Client A attempts to read, scan, or modify Client B's repositories, secrets, or MCP tool inventory -> denied by `@casl/prisma` `accessibleBy()` (`403`/`404`) with a logged authorization denial event.
- A secret reference still bound to an active repository is soft-deleted -> blocked with RFC 9457 `409` unless rotated or detached first.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST establish a pnpm monorepo conforming to `mas-stack-nestjs-react` with `apps/api`, `apps/web`, and `packages/contracts`, PostgreSQL + Prisma migrations (including `deletedAt` soft-delete extension and partial unique indexes), and `pnpm verify` passing locally.
- **FR-002**: All HTTP request/response bodies, query parameters, and route params MUST be validated using Zod v4.2+ schemas defined exclusively in `packages/contracts` via `nestjs-zod` (`ZodValidationPipe`) on the backend and React Hook Form + `zodResolver` / TanStack Router `validateSearch` on the frontend.
- **FR-003**: Authentication MUST use signed `HttpOnly`, `Secure` (in production), `SameSite=Lax` cookies with double-submit CSRF token validation on all state-changing requests (`POST`/`PUT`/`PATCH`/`DELETE`), plus a global deny-by-default `AuthGuard` where only explicit `@Public()` routes (`GET /healthz`, login, CSRF bootstrap) bypass auth.
- **FR-004**: Authorization MUST be enforced via CASL (`AuthzModule` + `@Can('<category>:<action>')` + `@casl/prisma` `accessibleBy()`) with per-module `<domain>.permissions.ts` manifests synced by `pnpm permissions:sync` and CI verification ensuring 100% alignment between `@Can()` decorators and manifests.
- **FR-005**: The `clients` module MUST support CRUD + soft-delete/restore for Clients (`Customer`), Products (`Product`), and Repositories (`Repository`) classified by `repoRole` (`mcp_server` | `product_app`), storing `gitUrl`, `productionBranch` (default `master`), `integrationBranch` (default `testing`), `allowedPaths`, `forbiddenPaths`, `stackType` (`mcp-node26` | `cakephp2-mysql` | `moodle3` | `moodle5-plugin` | `moodle5-portal` | `laravel-inertia-react` | `nestjs-react`), and `secretRefId`.
- **FR-006**: The `vault` module MUST store secret references scoped by `customerId` behind a `SecretVaultPort` interface (using AES-256-GCM encrypted persistence in PostgreSQL for local/staging dev, ready for AWS SSM/Secrets Manager in `016`), supporting create, rotate, connection test, and revoke while guaranteeing raw secret values are never returned by any API endpoint or written to logs/audit trails.
- **FR-007**: The `repo-scanner` module MUST clone repositories ephemerally at `productionBranch` (or requested ref) using the bound secret reference without executing any code from the inspected repository, statically index files respecting `allowedPaths`/`forbiddenPaths`, detect product endpoints/controllers/web-services (CakePHP 2, Moodle PHP, TypeScript/NestJS, Python), and parse `tools/core/*.ts` and `tools/custom/*.ts` in `mcp_server` repositories.
- **FR-008**: The `mcp-catalog` module MUST maintain a per-client inventory of MCP tools (`McpToolRecord`) to eliminate shadow MCP tools, capturing `toolName` (validated against `plataforma_recurso_accion`), `category` (`core` | `custom`), `riskTier` (`read_only` | `write_reversible` | `write_high_risk`), `lifecycleStatus` (`draft` | `pr_open` | `testing` | `approved` | `production` | `deprecated`), `templateVersion`, `contractChecks` (Golden wrapper `defineSecureMasMcpTool`, Zod schema present, timeout <= 10s, max records <= 50, PII-masked audit, dry-run flag for writes, dependency allowlist / SAST / secret-scan status), `sourceFilePath`, `prUrl`, and owning `customerId`/`productId`.
- **FR-009**: Every list endpoint (`clients`, `products`, `repositories`, `mcp-tools`, `secrets`, `audit-logs`) MUST enforce server-side pagination, whitelisted sorting, and filtering using standard pagination Zod schemas in `packages/contracts`, with no unbounded queries.
- **FR-010**: The `audit` module MUST provide an append-only `AuditLog` table (no update/delete endpoints or repository mutations), structured `nestjs-pino` logging with `correlationId` and automatic PII/secret masking, paginated filtering by date range/actor/event key/customer, and CSV/JSONL export protected by `auditoria:exportar`.
- **FR-011**: The `apps/web` SPA MUST implement Spanish (`es-CL`) views for Login, Onboarding/Dashboard overview, Clients & Repositories (with live "Probar Escaneo" action), Client MCP Tool Inventory (filterable by client, status, and contract compliance), Secret Vault, and Audit Activity (`Actividad`), with zero `localStorage`/`sessionStorage` token storage and zero `dangerouslySetInnerHTML`.
- **FR-012**: `@nestjs/swagger` MUST publish a versioned `openapi.json` documenting all endpoints and error responses (`400`/`401`/`403`/`404`/`409`/`422` RFC 9457), checked in CI with `openapi-diff`, `madge --circular`, and `eslint-plugin-boundaries`.

### Key Entities

- **Customer**: Tenant isolation root (`id`, `slug`, `displayName`, `status`, `deletedAt`).
- **Product**: Client product (`id`, `customerId`, `slug`, `displayName`, `stackType`, `deletedAt`).
- **Repository**: Git repository attached to a product (`id`, `customerId`, `productId`, `repoRole`, `gitUrl`, `productionBranch`, `integrationBranch`, `allowedPaths`, `forbiddenPaths`, `secretRefId`, `lastScannedCommitSha`, `lastScannedFileCount`, `deletedAt`).
- **SecretReference**: Tenant-scoped secret pointer (`id`, `customerId`, `name`, `providerType`, `secretKeyPath`, `version`, `status`, `lastRotatedAt`, `deletedAt`).
- **RepoScanSnapshot**: Static scan result (`id`, `customerId`, `repositoryId`, `commitSha`, `branch`, `scannedFileCount`, `discoveredEndpointsJson`, `discoveredToolsCount`, `status`, `createdAt`).
- **McpToolRecord**: Cataloged MCP tool per client (`id`, `customerId`, `productId`, `repositoryId`, `toolName`, `category`, `riskTier`, `lifecycleStatus`, `sourceFilePath`, `contractComplianceJson`, `prUrl`, `approvedById`, `deletedAt`).
- **AuditLog**: Append-only immutable record (`id`, `customerId`, `actorId`, `eventKey`, `entityType`, `recordId`, `result`, `correlationId`, `metadataJson`, `createdAt`).

## Criterios de aceptación

- **AC-01**: Given an unauthenticated client, when calling any non-`@Public()` `/api/v1/*` endpoint or calling a mutation without a valid CSRF token, then the API responds with `401` or `403` RFC 9457 error and logs a security audit event.
- **AC-02**: Given an authenticated admin with `clients:crear` and `repositorios:crear`, when creating a client, product, and linked `mcp_server` + `product_app` repositories with `productionBranch="master"` and `integrationBranch="testing"`, then the records persist in PostgreSQL with `deletedAt = null`, appear in server-side paginated lists, and reject identical production/integration branches with `422`.
- **AC-03**: Given a user scoped to Client A, when requesting Client B's repositories, secrets, MCP tools, or audit logs, then CASL `@Can()` and `@casl/prisma` `accessibleBy()` deny access (`403`/`404`) and zero Client B records are leaked.
- **AC-04**: Given a registered secret reference created or rotated via `/api/v1/secrets`, when inspecting HTTP responses, `nestjs-pino` logs, and `AuditLog` entries, then the raw secret plaintext never appears anywhere and only masked metadata and `secretRefId` are stored/returned.
- **AC-05**: Given a registered `mcp_server` repository containing `tools/core/` and `tools/custom/*.ts` files and a `product_app` repository containing PHP/TS endpoints, when triggering a static scan, then AgentLab parses files without executing target repo code, skips forbidden/symlink-escaping paths, persists a `RepoScanSnapshot`, and upserts accurate `McpToolRecord` rows with MAS contract compliance flags.
- **AC-06**: Given state changes across clients, repositories, secrets, scans, and MCP tool records, when querying `/api/v1/audit-logs` with filters or exporting CSV/JSONL with `auditoria:exportar`, then every mutation appears with masked metadata and `correlationId`, and `PUT`/`PATCH`/`DELETE` on `/api/v1/audit-logs` are rejected (`405`).
- **AC-07**: Given the `apps/web` SPA, when running the verification suite (`pnpm verify`: lint, typecheck, `eslint-plugin-boundaries`, `madge --circular`, unit + Supertest E2E + MCP E2E + Playwright/axe + frontend tests, `check-spec-traceability`), then all gates pass with zero `localStorage` token usage and zero `dangerouslySetInnerHTML`.

## Eventos de bitácora

All keys MUST be registered in `packages/contracts/src/audit/index.ts` with `es-CL` i18n keys and a UI tone from the stack set (`success`, `neutral`, `warning`, `danger`). Every mutation is written in the same transaction as the audit row; a failed mutation is recorded with `result: failure` after rollback.

| Event Key | Actor | Affected Person / Subject | Result | Safe Metadata | Tone |
| --- | --- | --- | --- | --- | --- |
| `auth.login_succeeded` | Authenticated user | User | `success` | `authMethod`, `ipHash`, `userAgent` | `success` |
| `auth.login_failed` | Anonymous / user | Attempted email (masked) | `denied` | `reason`, `ipHash` | `warning` |
| `auth.refresh` | Authenticated user | Session | `success` | `sessionIdHash` | `neutral` |
| `auth.logout` | Authenticated user | User | `success` | `sessionIdHash` | `neutral` |
| `authz.access_denied` | Authenticated user | Target entity | `denied` | `requiredPermission`, `route`, `customerId` | `danger` |
| `clients.customer_created` | Admin | Customer | `success` | `customerId`, `slug` | `success` |
| `clients.customer_updated` | Admin | Customer | `success` | `customerId`, `changedFields` | `neutral` |
| `clients.customer_deleted` | Admin | Customer | `success` | `customerId`, `softDelete: true` | `warning` |
| `clients.customer_restored` | Admin | Customer | `success` | `customerId` | `neutral` |
| `clients.product_created` | Admin | Product | `success` | `customerId`, `productId`, `stackType` | `success` |
| `clients.product_updated` | Admin | Product | `success` | `customerId`, `productId`, `changedFields` | `neutral` |
| `clients.product_deleted` | Admin | Product | `success` | `customerId`, `productId`, `softDelete: true` | `warning` |
| `clients.product_restored` | Admin | Product | `success` | `customerId`, `productId` | `neutral` |
| `clients.repository_registered` | Admin | Repository | `success` | `customerId`, `repositoryId`, `repoRole`, `productionBranch`, `integrationBranch` | `success` |
| `clients.repository_updated` | Admin | Repository | `success` | `customerId`, `repositoryId`, `changedFields` | `neutral` |
| `clients.repository_deleted` | Admin | Repository | `success` | `customerId`, `repositoryId`, `softDelete: true` | `warning` |
| `clients.repository_restored` | Admin | Repository | `success` | `customerId`, `repositoryId` | `neutral` |
| `vault.secret_created` | Admin | SecretReference | `success` | `customerId`, `secretRefId`, `providerType`, `allowedHost`, `version` (NO raw value) | `success` |
| `vault.secret_rotated` | Admin | SecretReference | `success` | `customerId`, `secretRefId`, `previousVersion`, `newVersion` (NO raw value) | `neutral` |
| `vault.secret_tested` | Admin | SecretReference | `success` / `error` | `customerId`, `secretRefId`, `providerType`, `latencyMs` | `neutral` |
| `vault.secret_revoked` | Admin | SecretReference | `success` | `customerId`, `secretRefId` | `warning` |
| `scanner.repository_scanned` | Engineer / Admin | Repository | `success` / `error` | `customerId`, `repositoryId`, `commitSha`, `scannedFileCount`, `discoveredToolsCount` | `neutral` |
| `mcp.tool_registered` | Engineer / System | McpToolRecord | `success` | `customerId`, `toolId`, `toolName`, `category`, `riskTier` | `success` |
| `mcp.tool_status_changed` | Engineer / Approver | McpToolRecord | `success` | `customerId`, `toolId`, `toolName`, `fromStatus`, `toStatus` | `neutral` |
| `audit.logs_exported` | Auditor / Admin | AuditLog query | `success` | `customerId`, `format`, `rowCount`, `filterHash` | `neutral` |

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Main navigation: MCP Tool Inventory | `nav.mcpCatalog` | "Herramientas MCP" |
| Main navigation: Clients & Repositories | `nav.clientsRepos` | "Clientes y Repositorios" |
| Main navigation: Secret Vault | `nav.vault` | "Bóveda de Secretos" |
| Main navigation: Audit Activity | `nav.audit` | "Actividad" |
| Button: Trigger static repo scan | `repos.actions.scan` | "Probar escaneo estático" |
| Button: Register repository | `repos.actions.register` | "Registrar repositorio" |
| Button: Export audit CSV | `audit.actions.exportCsv` | "Exportar CSV" |
| Validation: same production and integration branch | `repos.validation.sameBranch` | "La rama de producción (master) y la rama de integración (testing) deben ser distintas." |
| Validation: invalid MCP tool name | `mcpCatalog.validation.toolName` | "El nombre debe seguir el formato plataforma_recurso_accion (solo minúsculas y guion bajo)." |
| Empty state: no MCP tools for client | `mcpCatalog.empty` | "Este cliente aún no tiene herramientas MCP catalogadas. Ejecuta un escaneo o genera la primera herramienta." |

## Success Criteria *(mandatory)*

- **SC-001**: `pnpm verify` passes 100% locally (`eslint`, `tsc --noEmit`, `eslint-plugin-boundaries`, `madge --circular`, `openapi-diff`, permission manifest sync test, unit + Supertest E2E + MCP E2E + Playwright/axe + frontend tests, `check-spec-traceability`). In CI the e2e stage runs in the `integration` job, drafts included.
- **SC-002**: Live scan against a real MAS repository (such as `MAS-Consultores/SGDHabitat`) completes without executing target code and populates endpoints/files within 15 seconds.
- **SC-003**: Zero cross-tenant data leaks and zero raw secret leaks verified across all negative authorization and audit tests.
- **SC-004**: Common paginated API endpoints achieve p95 latency < 300 ms on local PostgreSQL with explicit Prisma `select` and indexed filters.

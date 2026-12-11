# Implementation Plan: MAS NestJS + React Foundation and Client MCP Tool Catalog

**Branch**: `014-mas-nestjs-react-mcp-catalog-foundation` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/014-mas-nestjs-react-mcp-catalog-foundation/spec.md`

## Summary

Adopt the canonical MAS `nestjs-react` skeleton (`.specify/reference/`, copied verbatim with its `package.json` files and `pnpm-lock.yaml`, workspace scope renamed from `@demo/*` to `@agentlab/*`) as the AgentLab monorepo root, then add the multi-tenant MCP-first catalog domains: `authz`, `clients`, `vault`, `scanner` (repo-scanner), `catalog` (mcp-catalog) and the audit query/export surface on top of the skeleton's existing `auth`, `audit`, `throttle`, `platform`, `prisma`, `health` modules. The SPA gets `auth`, `clients`, `catalog`, `vault` and `audit` features in `es-CL`. All data access is tenant-scoped via CASL (`@Can()` + `@casl/prisma` `accessibleBy()`), every mutation writes an append-only audit row, secrets are AES-256-GCM encrypted behind a `SecretVaultPort`, and the scanner statically indexes ephemeral Git clones without executing any target code. The legacy Python prototype (`backend/`, `frontend/`) stays untouched until spec `015`.

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)

**Language/Version**: TypeScript 6.0.3 (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), Node.js 26.15.0 Active LTS (`.nvmrc`), pnpm 12.18.0.

**Primary Dependencies**: NestJS 12.5 (Express), Prisma 7.10.1 + `@prisma/adapter-pg`, `@casl/ability` 7.1.3 + `@casl/prisma` 2.2.0, `nestjs-pino` 5.3.2, `zod` 4.6.7, `argon2`, `helmet`; React 19.3, Vite 8, TanStack Router/Query/Table, i18next. New (approved library list, >= 30 days old, MIT/ISC): `react-hook-form` 7.91.0 + `@hookform/resolvers` 7.0.5, `lucide-react` 1.70.0 (declared fallback in `apps/web/ui.icons.json`), `@casl/react` 7.1.0, `@testing-library/react` 16.3.3 + `@testing-library/dom` 10.4.2 + `jsdom` 31.0.0 (component tests).

**Storage**: PostgreSQL 16 (`docker-compose.yml`, databases `agentlab_dev` and `agentlab_test`), Prisma multi-file schema under `apps/api/prisma/schema/`, new migration `apps/api/prisma/migrations/20261210000000_mcp_catalog_foundation/migration.sql`.

**Testing**: Vitest unit tests per service/guard/policy (`apps/api/src/**/*.spec.ts`), Supertest E2E against real Postgres (`TEST_DATABASE_URL` exported as `SEED_DATABASE_URL`) in `apps/api/test/*.e2e.ts`, local Git fixture repositories built at test time (no network), deterministic fakes for GitHub/LiteLLM/Jira/AWS (not called in 014), web unit + Testing Library tests (`apps/web/src/**/*.spec.ts|*.test.tsx`), Playwright critical spec (`@critical`).

**Target Platform**: Linux containers (API `node dist/main.js`, SPA static build behind the Vite `/api` proxy in dev).

**Project Type**: pnpm monorepo — `apps/api`, `apps/web`, `packages/contracts`, `packages/ui`, `scripts`.

**Performance Goals**: paginated list endpoints p95 < 300 ms on local Postgres (explicit `select`, indexes on `customer_id` + `deleted_at` + sort columns, default page size 20, max 100); scan of a real MAS repository < 15 s (shallow clone `--depth 1`, 5,000-file bound, 1 MiB per-file read bound).

**Constraints**: env only through `apps/api/src/config` (`readAppEnv`); Prisma only in `*.repository.ts`; thin controllers; no module state; no `useEffect` outside `apps/web/src/shared/hooks/**`; no `localStorage`/`sessionStorage`; no `dangerouslySetInnerHTML`; 300 lines/file, 60 lines/function.

**Scale/Scope**: tens of customers, hundreds of repositories, thousands of MCP tool records and audit rows per month.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How |
| --- | --- | --- |
| I. Security & access control | PASS | Global `JwtAuthGuard` + `CsrfGuard` + `PermissionsGuard` (deny-by-default, `@Public()` only for health/login/refresh), CASL `@Can()`, tenant `accessibleBy()`, Argon2id, HttpOnly cookies, helmet, `SensitiveThrottle` on login. |
| II. Traceability & auditability | PASS | `@Audit('<key>')` on every mutation, keys in `packages/contracts/src/audit/index.ts`, `correlationId` from pino `request-id`, append-only trigger on `audit_logs`. |
| III. Explicit data models | PASS | Prisma models per domain, partial unique indexes on live rows, `deletedAt`/`deletedBy`. |
| IV. Performance | PASS | Server-side pagination schema (default 20/max 100), whitelisted sort, indexed filters. |
| V. Unit testing | PASS | One unit spec per domain service, guard and CASL policy; E2E per endpoint (401/403/CSRF). |
| VI/VII. Usability & error handling | PASS | RFC 9457 problem details (`application/problem+json`), es-CL copy, empty states. |
| VIII. Stack-constrained design | PASS | Skeleton reused; no second auth/Prisma/MCP layout. |
| XI. Conventional Commits | PASS | commitlint hook + `.specify/scripts/bash/check-commit-msg.sh`. |
| XII/XIII. Hygiene & clean code | PASS | `pnpm lint` (oxlint, ESLint, dependency-cruiser, knip, jscpd, diff-quality). |
| Domain A–E (MCP-first, tenant isolation, zero raw secrets, Salt Security) | PASS | Scanner computes Golden-template compliance flags for every cataloged tool; raw secrets never leave `vault` encrypted storage. |

## Failure Modes & Error Handling

- **Empty states**: catalog without tools shows `mcpCatalog.empty` ("Este cliente aún no tiene herramientas MCP catalogadas. Ejecuta un escaneo o genera la primera herramienta."); other tables show a neutral empty row.
- **Validation errors**: Zod failures map to RFC 9457 `422` with `errors[]` (path + code); same production/integration branch -> `repos.validation.sameBranch`; empty `forbiddenPaths` -> `422`; malformed tool name -> `mcpCatalog.validation.toolName`.
- **Permission errors**: missing session -> `401`; missing CSRF or permission -> `403` and `authz.access_denied` audit row (`requiredPermission`, `route`); foreign tenant record -> `404` (record not visible through `accessibleBy`) with the same audit row.
- **External dependencies**: Git clone failure/timeout (60 s) -> snapshot `status=failed` + `scanner.repository_scanned` with `result=failure` and a structured diagnostic code (`clone_failed`, `file_limit_exceeded`); secret decrypt failure -> `vault.secret_tested` `result=failure`.
- **Unexpected errors**: global problem-details filter returns `500` with `correlationId` only; stack traces stay in pino logs (redacted).
- **Conflicts**: revoking a secret still bound to an active repository -> `409`; duplicate live slug/gitUrl -> `409`.

## Language Strings & User-Facing Copy

**Product Locale**: `es-CL` (only locale; no `en.json`, no language switcher — spec requires es-CL only).

### Spec Cross-Reference

- [spec.md `## User-Facing Copy`](./spec.md#user-facing-copy) and `## Eventos de bitácora` (activity event labels).

### New or Changed Strings

| String Key | English (en) | Product Locale (es-CL) | Used In |
| --- | --- | --- | --- |
| `nav.mcpCatalog` | MCP Tool Inventory | "Herramientas MCP" | shell navigation |
| `nav.clientsRepos` | Clients & Repositories | "Clientes y Repositorios" | shell navigation |
| `nav.vault` | Secret Vault | "Bóveda de Secretos" | shell navigation |
| `nav.audit` | Audit Activity | "Actividad" | shell navigation |
| `repos.actions.scan` | Trigger static repo scan | "Probar escaneo estático" | clients feature |
| `repos.actions.register` | Register repository | "Registrar repositorio" | clients feature |
| `audit.actions.exportCsv` | Export audit CSV | "Exportar CSV" | audit feature |
| `repos.validation.sameBranch` | Same branch | "La rama de producción (master) y la rama de integración (testing) deben ser distintas." | repository form |
| `mcpCatalog.validation.toolName` | Invalid tool name | "El nombre debe seguir el formato plataforma_recurso_accion (solo minúsculas y guion bajo)." | catalog form |
| `mcpCatalog.empty` | Empty catalog | "Este cliente aún no tiene herramientas MCP catalogadas. Ejecuta un escaneo o genera la primera herramienta." | catalog table |
| `activity.events.<key>` | one per audit catalog key | es-CL label per event | Actividad filter |

## Native Capability Reuse Review

- **Native APIs/modules/tables reviewed**: skeleton `auth` (JWT access/refresh in HttpOnly cookies, CSRF double submit, Argon2id, refresh rotation with reuse detection), `audit` (`AuditLog`, `@Audit`, `AuditInterceptor`), `throttle` (Postgres buckets), `platform` (`Clock`, `IdGenerator`), `logging` (`nestjs-pino`, redaction, request id), contracts-generated OpenAPI (`scripts/generate-openapi.mjs`), `scripts/check-casl.ts`.
- **Existing capability reused**: all of the above. `audit_logs` is extended (nullable `customer_id`, `correlation_id`) instead of a second audit table; tenant filters reuse `@casl/prisma`; ids/time via `IdGenerator`/`Clock`.
- **Custom implementation required**: Yes — tables `customers`, `products`, `repositories`, `secret_references`, `secret_versions`, `repo_scan_snapshots`, `mcp_tool_records`, `user_customer_scopes`; services for vault crypto, static scanning and catalog upsert.
- **Justification**: the skeleton has no tenant, repository or catalog concepts; these are the feature's core entities.
- **Risks introduced**: Git binary dependency for scanning (mitigated by `execFile` without shell, hooks disabled, `--depth 1`, timeout); vault master key rotation is out of scope (documented for 016 AWS adapters).

## Reutilización

| Capability | Generic or specific | Decision |
| --- | --- | --- |
| Pagination/sort/filter schemas | Generic | `packages/contracts/src/pagination/index.ts`, reused by every list endpoint. |
| RFC 9457 problem details | Generic | `apps/api/src/http/problem.filter.ts` (global filter, outside business modules). |
| Zod request validation | Generic | `apps/api/src/http/zod.ts` (`parseInput`) used by controllers/services. |
| Tabular import / file upload / mail | Not used | The feature imports no files, uploads nothing and sends no mail (`tabular-import.md`, `file-upload.md`, `mail.md` reviewed: N/A). |
| CSV/JSONL export | Specific (audit) | Built from rows in `audit` with escaped CSV writer (export only, no parsing; `csv-parse` is for import and not needed). |
| Static code indexing | Specific (`repo-scanner`) | Domain module; read-only line scanning of source files (not a data-format parser). |

## Quality loop

Diff coverage >= 80% lines/branches via `vitest --coverage` + `scripts/check-diff-coverage.mjs`; Testing Library tests for components with >= 3 conditionals (`scripts/check-component-tests.mjs`); services take `Clock`/`IdGenerator` from `modules/platform`; `pnpm verify` is the closing gate, with `speckit-converge` rounds (oxlint -> ESLint -> knip/jscpd/depcruise).

## Migration checklist (Migraciones seguras sobre datos existentes)

- [x] New SQL lives in a new `prisma/migrations/20261210000000_mcp_catalog_foundation/migration.sql`. No edits to the skeleton migrations already on the base branch.
- [x] Review hardening adds `prisma/migrations/20261211000000_review_hardening/migration.sql`: nullable `secret_references.allowed_host` with a `github.com` backfill for `github_pat`, and the `audit_logs_no_truncate` statement trigger. Additive only.
- [x] `NOT NULL` on an existing table has a `DEFAULT`: `audit_logs` only gains nullable columns (`customer_id`, `correlation_id`, `entity_type` default `'activity'`).
- [x] No `DROP COLUMN`/`DROP TABLE`/rename in this migration (not applicable; additive only).
- [x] `tasks.md` includes `pnpm lint` (migration lint + negative fixtures) and keeps the copied `.github/workflows/upgrade-on-data.yml` job.

## Authentication checklist

- [x] One-time passwords/tokens single-use: N/A (no OTP in 014); refresh tokens rotate and reuse revokes the family (skeleton).
- [x] Login never reveals account existence: skeleton `AuthService` pays the Argon2 cost with a dummy hash on every rejection path.
- [x] Lockout/rate-limit counters atomic: skeleton `throttle` upsert-increment in one transaction.
- [x] Session cookies HttpOnly, `SameSite=Lax`, `Secure` in production; CSRF double-submit bound to the access token claim.
- [x] OIDC: N/A in 014 (local dev login only; OIDC adapters arrive with 016 AWS/IdP work). Recorded as WARNING below.

## MAS Stack Validation

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)

### Stack Alignment

- PASS — Monorepo copied from `.specify/reference/` with its lockfile; no versions re-resolved for existing packages.
- PASS — Locale: spec requires es-CL only; plan ships only `apps/web/src/locales/es-CL.json`, no switcher.

### Stack Constraints

- PASS — Prisma exclusive data layer, reviewed migrations, REST under `/api/v1`, HttpOnly cookies + CSRF, CORS allowlist.
- WARNING — Spec text names `nestjs-zod`/`ZodValidationPipe` and `@nestjs/swagger`; the canonical skeleton validates with Zod from `packages/contracts` and generates `apps/api/openapi.json` from the contracts' `openApiDocument` (`scripts/generate-openapi.mjs --check` is the `openapi-diff` drift gate). Resolution: follow the skeleton (single validation source in contracts, deterministic OpenAPI), do not add a second OpenAPI layer.
- WARNING — Spec says "signed session cookies"; skeleton issues signed JWT access/refresh tokens in HttpOnly cookies (same security properties, rotation + reuse detection). Resolution: keep skeleton auth. `SESSION_SECRET` from `.env.local` derives the access/refresh signing keys with HKDF-SHA256 when `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` are absent.

### Security Guideline Alignment

- PASS — Zero raw secrets in responses/logs/audit (vault returns metadata only, pino redaction, `publicAuditMetadata` rejects secret-like keys), AES-256-GCM with random 96-bit IV and auth tag, tenant isolation via `accessibleBy`, scanner executes nothing (no `npm install`, no hooks, `execFile` without shell, symlink escape checks).

### Expected Artifact Coverage

- PASS — plan, research, data-model, contracts, quickstart, tasks; `openapi.json`; permission manifests per domain; audit catalog entries; migrations; unit/E2E/web tests; `@critical` Playwright spec.
- WARNING — OIDC login deferred (local dev login only) — spec lists "OIDC/local dev login"; OIDC needs IdP config that does not exist in the repo.

### Compatibility And Anti-Patterns

- PASS — No `localStorage`, no `dangerouslySetInnerHTML`, no module state, no raw `process.env` outside config, no Prisma in controllers, no `console.log`.

### Deviations

| Rule | Severity | Reason | Mitigation | Approval |
| --- | --- | --- | --- | --- |
| Module dir names `repo-scanner` / `mcp-catalog` | DEVIATION_REQUIRED | `pnpm gen:module` accepts single lowercase domain words only (`^[a-z][a-z0-9]*$`) | Domains are `scanner` and `catalog`; routes keep spec names (`/api/v1/repositories/:id/scans`, `/api/v1/mcp-tools`); docs map names 1:1 | Pending spec reviewer |
| `permissions:sync` script | WARNING | Skeleton has `pnpm casl` (`scripts/check-casl.ts`), no sync script | Add `pnpm permissions:sync` that upserts manifest codes into `permissions`, run by seed/`db:setup`; `pnpm casl` keeps CI alignment | Pending spec reviewer |
| Legacy prototype excluded from TS lint/knip | WARNING | `frontend/`, `backend/` and other Python-era folders are not part of the TS monorepo and are retired in 015 | Ignore patterns limited to those folders; all new code is linted | Pending spec reviewer |

## Project Structure

### Documentation (this feature)

```text
specs/014-mas-nestjs-react-mcp-catalog-foundation/
|-- spec.md
|-- plan.md
|-- research.md
|-- data-model.md
|-- quickstart.md
|-- contracts/
|   |-- rest-api.md
|   `-- permissions.md
`-- tasks.md
```

### Source Code (repository root)

```text
apps/api/
  prisma/schema/{base,auth,audit,throttle,authz,clients,vault,repo-scanner,mcp-catalog}.prisma
  prisma/migrations/20261210000000_mcp_catalog_foundation/migration.sql
  src/http/{problem.filter.ts,zod.ts}
  src/modules/authz/      tenant ability factory, AccessDenied audit, manifests sync
  src/modules/clients/    customers, products, repositories (controller/service/repository/permissions)
  src/modules/vault/      SecretVaultPort, LocalEncryptedVault (AES-256-GCM), secrets API
  src/modules/repo-scanner/  GitCheckout port, static indexer, endpoint + tool analyzers, scans API
  src/modules/mcp-catalog/   McpToolRecord inventory, lifecycle transitions, mcp-tools API
  src/modules/audit/      + query/export controller (GET only), 405 for PUT/PATCH/DELETE
  test/{api,security,tenancy,clients,vault,scanner,audit}.e2e.ts + test/support/
apps/web/src/features/{auth,clients,mcp-catalog,vault,audit}/ (components, api, index.ts)
packages/contracts/src/{pagination,problem,clients,vault,scanner,catalog,audit,auth}/index.ts
apps/api/prisma/seed.ts --permissions-only (via pnpm permissions:sync), scripts/with-env-local.sh
```

**Structure Decision**: canonical skeleton layout; one Nest module + one web feature + one contracts folder per domain.

## Complexity Tracking

| Violation | Severity | Why Needed | Simpler / Compliant Alternative Rejected Because |
| --- | --- | --- | --- |
| `repo-scanner`/`mcp-catalog` module names (spec names kept) | RESOLVED | Hyphenated module and feature dirs work with `eslint/model-ownership.js`, depcruise and boundaries; contracts keep the short `scanner`/`catalog` subpaths | Audit keys use `mcp.*` instead of `mcp_catalog.*` because the audit lint rule only accepts `[a-z]+` as the first segment |

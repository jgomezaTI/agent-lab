---
description: "Task list for 014 MAS NestJS + React foundation and client MCP tool catalog"
---

# Tasks: MAS NestJS + React Foundation and Client MCP Tool Catalog

**Input**: `specs/014-mas-nestjs-react-mcp-catalog-foundation/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md)

**Required MAS Inputs**: `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md`, `.specify/memory/stack-context.md`, `plan.md` (`MAS Stack Validation`: PASS with WARNING/DEVIATION items handled in T004–T006).

**Tests**: Required by the constitution (Real Tests and Hard Gates) and AC-07.

**Traceability**: each AC is cited in at least one test file (`scripts/check-spec-traceability.mjs`, run by `pnpm verify`).

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T010, T011, T012, T013, T020 | `apps/api/test/security.e2e.ts`, `apps/api/src/modules/authz/authz.ability.spec.ts` |
| AC-02 | T021–T026 | `apps/api/test/clients.e2e.ts`, `apps/api/src/modules/clients/clients.service.spec.ts`, `apps/web/src/features/clients/components/repository-form.test.tsx` |
| AC-03 | T014, T027, T044, T052 | `apps/api/test/tenancy.e2e.ts` |
| AC-04 | T040–T045 | `apps/api/test/vault.e2e.ts`, `apps/api/src/modules/vault/local-encrypted.vault.spec.ts` |
| AC-05 | T030–T036 | `apps/api/test/scanner.e2e.ts`, `apps/api/src/modules/scanner/*.spec.ts` |
| AC-06 | T050–T054 | `apps/api/test/audit.e2e.ts`, `apps/api/src/modules/audit/audit-query.service.spec.ts` |
| AC-07 | T060–T066 | `apps/web/src/features/**/*.test.tsx`, `apps/web/src/web-hygiene.spec.ts`, `pnpm verify` |

## Phase 1: Setup (shared infrastructure)

- [x] T001 Create branch `014-mas-nestjs-react-mcp-catalog-foundation` from `main`; `.specify/feature.json` points to `specs/014-mas-nestjs-react-mcp-catalog-foundation`.
- [x] T002 Copy `.specify/reference/` to the repository root with `package.json` files and `pnpm-lock.yaml`; merge `.gitignore`, `AGENTS.md`, `README.md` (legacy README moved to `docs/legacy/README-python-prototype.md`); rename scope `@demo/*` -> `@agentlab/*`.
- [x] T003 Pin toolchain: Node.js 26.15.0 (`.nvmrc`) + pnpm 12.18.0; `pnpm install --frozen-lockfile`.
- [ ] T004 [P] Scope TS gates to the monorepo: ignore legacy Python-era folders in `.oxlintrc.json`, `eslint.config.js`, `knip.product.json` (WARNING item; no rule relaxed for new code). Cap ESLint `--concurrency=4`.
- [ ] T005 [P] `scripts/with-env-local.sh` (exports `.env.local` without printing; maps `TEST_DATABASE_URL` -> `SEED_DATABASE_URL`) and `.env.example` listing every variable read by the app (`pnpm env:check`).
- [ ] T006 [P] `apps/api/src/config/env.ts`: derive JWT signing keys from `SESSION_SECRET` with HKDF-SHA256 when `JWT_*` are absent; add `VAULT_MASTER_KEY` (64 hex) validation; unit test in `apps/api/src/config/env.spec.ts`.
- [ ] T007 Add approved web dependencies (`react-hook-form`, `@hookform/resolvers`, `lucide-react`, `@casl/ability`, `@casl/react`, `@testing-library/react`, `@testing-library/dom`, `jsdom`) pinned to versions >= 30 days old.

## Phase 2: Foundational (blocks all stories)

- [ ] T010 `packages/contracts/src/problem/index.ts` + `apps/api/src/http/problem.filter.ts`: RFC 9457 problem details for 400/401/403/404/405/409/422/500 with `correlationId`, registered as `APP_FILTER`.
- [ ] T011 `apps/api/src/http/zod.ts` `parseInput()` -> 422 with `errors[]`; `packages/contracts/src/pagination/index.ts` shared pagination/sort schemas (default 20, max 100).
- [ ] T012 Audit catalog: add every spec event key (+ `clients.repository_restored`, `clients.product_*`, `authz.access_denied`, `auth.refresh`) to `packages/contracts/src/audit/index.ts` with es-CL i18n keys and tones; rename `auth.login` -> `auth.login_succeeded` with failure key `auth.login_failed`.
- [ ] T013 `apps/api/src/modules/audit`: `AuditContext` (customerId, recordId, entityType, safe metadata, correlationId) consumed by `AuditInterceptor`; masking of PII/secret-like metadata; unit tests.
- [ ] T014 `apps/api/src/modules/authz`: `UserCustomerScope` model, `TenantAbilityFactory` (`@casl/prisma/runtime` `createPrismaAbility` + `accessibleBy`), `AccessDeniedRecorder` writing `authz.access_denied` on 403/foreign-tenant 404, manifests sync service; `authz.ability.spec.ts`.
- [ ] T015 Prisma: schema files `authz.prisma`, `clients.prisma`, `vault.prisma`, `scanner.prisma`, `catalog.prisma`, audit columns; migration `20261210000000_mcp_catalog_foundation` with partial unique indexes and the append-only trigger; update `eslint/model-ownership.js`.
- [ ] T016 `scripts/permissions-sync.ts` + root script `pnpm permissions:sync`; seed (`apps/api/prisma/seed.ts`) creates the local admin only when `SEED_ADMIN_PASSWORD` is set.
- [ ] T017 OpenAPI: build `openApiDocument` from contracts (`z.toJSONSchema`) for every route; regenerate `apps/api/openapi.json` + `packages/contracts/src/client.ts`.
- [ ] T018 `pino` redaction covers `value`, `secret`, `token`, `authorization`, `cookie`, emails/RUT masked (`apps/api/src/logging/redact.ts`); unit test.

## Phase 3: User Story 1 — Clients, products, repositories (P1)

- [ ] T020 [US1] `apps/api/test/security.e2e.ts`: unauthenticated -> 401 problem, missing CSRF -> 403, both audited (AC-01).
- [ ] T021 [P] [US1] Contracts `packages/contracts/src/clients/index.ts` (customer/product/repository create/update/list schemas, same-branch refinement, non-empty `forbiddenPaths`, https gitUrl).
- [ ] T022 [US1] `apps/api/src/modules/clients/` repositories (Prisma, explicit `select`, `accessibleBy`), services (soft delete/restore, 409 on duplicates, Clock/IdGenerator), thin controllers with `@Can`/`@Audit`, `clients.permissions.ts`.
- [ ] T023 [US1] Unit tests `clients.service.spec.ts` (validation, soft delete/restore, 409) (AC-02).
- [ ] T024 [US1] `apps/api/test/clients.e2e.ts`: create client/product/mcp_server + product_app repos, paginated list, 422 same branch, soft delete/restore with audit rows (AC-02).
- [ ] T025 [P] [US1] Web `apps/web/src/features/clients/` (clients table, repository form with RHF + zodResolver, register action) + `repository-form.test.tsx` (AC-02).
- [ ] T026 [US1] es-CL strings for clients/repos in `apps/web/src/locales/es-CL.json`.
- [ ] T027 [US1] `apps/api/test/tenancy.e2e.ts`: Client A user cannot read/modify Client B repositories, secrets, tools, audit logs (403/404, zero leaks, denial audited) (AC-03).

## Phase 4: User Story 2 — Static scan and MCP tool inventory (P1)

- [ ] T030 [P] [US2] Contracts `packages/contracts/src/scanner/index.ts` and `packages/contracts/src/catalog/index.ts` (tool name regex, lifecycle, risk tiers, compliance flags).
- [ ] T031 [US2] `apps/api/src/modules/scanner/git-checkout.ts` (`GitCheckoutPort`, `execFile` git clone, hooks disabled, credential header via env, timeout, cleanup).
- [ ] T032 [US2] `apps/api/src/modules/scanner/file-index.ts` (lstat walk, symlink escape skip, binary skip, 1 MiB/5,000-file bounds, allowed/forbidden prefixes) + spec.
- [ ] T033 [US2] `endpoint-analyzer.ts` (CakePHP 2, Moodle services, NestJS, Express, FastAPI) and `tool-analyzer.ts` (Golden wrapper, Zod, timeout, max 50, dry-run, allowlist, SAST, secret scan) + specs with fixtures.
- [ ] T034 [US2] `scanner.service.ts` persisting `RepoScanSnapshot`, updating repository scan fields, upserting catalog records through `CatalogService` (public barrel), auditing `scanner.repository_scanned` and `mcp.tool_registered`.
- [ ] T035 [US2] `apps/api/src/modules/catalog/` list/filter/register/status transitions (`approvedById`), `catalog.permissions.ts`; `catalog.service.spec.ts`.
- [ ] T036 [US2] `apps/api/test/scanner.e2e.ts` with local Git fixture repos (mcp_server + CakePHP/Moodle/TS product_app, forbidden path, escaping symlink): no code executed (canary file), snapshot persisted, records upserted with flags (AC-05).
- [ ] T037 [P] [US2] Web `apps/web/src/features/catalog/` inventory table (filters client/status/compliance, empty state) and scan action in clients feature + tests.

## Phase 5: User Story 3 — Secrets, RBAC, audit activity (P1)

- [ ] T040 [P] [US3] Contracts `packages/contracts/src/vault/index.ts` (write-only `value`, metadata response).
- [ ] T041 [US3] `apps/api/src/modules/vault/secret-vault.port.ts` + `local-encrypted.vault.ts` (AES-256-GCM, AAD) + spec.
- [ ] T042 [US3] `vault.service.ts`/controller/repository/permissions (create, rotate, test, revoke with 409 when bound).
- [ ] T043 [US3] `apps/api/test/vault.e2e.ts`: plaintext absent from responses, captured pino logs and `audit_logs` rows (AC-04).
- [ ] T044 [US3] Tenancy cases for secrets and audit logs in `tenancy.e2e.ts` (AC-03).
- [ ] T045 [P] [US3] Web `apps/web/src/features/vault/` (list, create/rotate/test/revoke, value input never re-rendered) + test.
- [ ] T050 [US3] Audit query/export: `audit-query.service.ts`, controller `GET /audit-logs`, `GET /audit-logs/export` (CSV escaped, JSONL), `405` handlers, `audit.permissions.ts`.
- [ ] T051 [US3] `audit-query.service.spec.ts` (filters, CSV escaping, masking).
- [ ] T052 [US3] `apps/api/test/audit.e2e.ts`: mutations listed with `correlationId`, export with permission, 405 on PUT/PATCH/DELETE, DB trigger blocks UPDATE/DELETE (AC-06).
- [ ] T053 [P] [US3] Web `apps/web/src/features/audit/` Actividad table + filters + export button + test.
- [ ] T054 [US3] Pino log capture helper for E2E (`apps/api/test/support/`).

## Phase 6: Web shell and polish

- [ ] T060 Web `apps/web/src/features/auth/` login page (RHF), session context (CSRF in memory), logout; shell navigation keys `nav.*`; dashboard overview.
- [ ] T061 `apps/web/src/web-hygiene.spec.ts`: no `localStorage`/`sessionStorage`/`dangerouslySetInnerHTML` in `apps/web/src` (AC-07).
- [ ] T062 Playwright + axe-core, `screenshot`/`video`/`trace` `'off'`, one spec per user story: `apps/web/e2e/critical/clients.spec.ts` (US1, `@critical`), `apps/web/e2e/catalog.spec.ts` (US2), `apps/web/e2e/vault-audit.spec.ts` (US3); every new route (`/login`, `/clients`, `/mcp-tools`, `/vault`, `/activity`) gets an axe check.
- [ ] T063 `pnpm verify` adds `node scripts/check-spec-traceability.mjs` and `pnpm test:e2e:api`.
- [ ] T064 `pnpm lint` green (migration lint, negative fixtures, knip, jscpd, depcruise, diff quality) and `pnpm casl` green.
- [ ] T065 speckit-converge loop until `pnpm verify` passes; record rounds in the PR notes.
- [ ] T066 Keep `.github/workflows/ci.yml` Postgres job (`prisma migrate deploy`, seed, `node dist/main.js` health, `pnpm test:e2e:api`) and `upgrade-on-data.yml`; update env names.

- [ ] T067 [P] Performance smoke (non-gating): `apps/api/test/clients.e2e.ts` seeds 500 repositories and asserts the paginated list p95 < 300 ms on local Postgres (SC-004); SC-002 live scan against `MAS-Consultores/SGDHabitat` is a manual quickstart step (needs a real PAT in the vault).

## E2E coverage matrix (one supertest case per REST endpoint, real Postgres)

| Endpoint group | File | Cases |
| --- | --- | --- |
| auth (login/refresh/logout/me), health | `apps/api/test/api.e2e.ts`, `apps/api/test/throttle.e2e.ts` (skeleton) | 201 login, refresh rotation + reuse rejection, 401, throttling 429 |
| security baseline | `apps/api/test/security.e2e.ts` | 401 problem on every protected group, 403 missing CSRF, 403 missing permission (CASL) + `authz.access_denied` |
| clients/products/repositories (incl. restore) | `apps/api/test/clients.e2e.ts` | 201/200/422/409/soft delete/restore |
| scans | `apps/api/test/scanner.e2e.ts` | POST + GET scans, forbidden/symlink/binary skipped, canary never executed |
| secrets | `apps/api/test/vault.e2e.ts` | create/rotate/test/revoke, 409 bound, no plaintext anywhere |
| mcp-tools | `apps/api/test/catalog.e2e.ts` | list filters, manual register 422 bad name, status transition 409 |
| audit-logs | `apps/api/test/audit.e2e.ts` | list filters, export csv/jsonl, 403 without `auditoria:exportar`, 405 |
| cross-tenant | `apps/api/test/tenancy.e2e.ts` | 403/404 + zero leaks for repositories, secrets, tools, audit logs |

MCP e2e: not applicable in 014 — AgentLab exposes no MCP tools yet (`MCP_ENABLED=false`, skeleton `apps/api/test/mcp.e2e.ts` keeps covering the transport). Generated client tools are cataloged, not served.

## Audit event coverage (implementation + test)

| Event key | Implemented in | Tested in |
| --- | --- | --- |
| `auth.login_succeeded`, `auth.login_failed`, `auth.logout` | `auth.controller.ts` | `apps/api/test/audit.e2e.ts` |
| `authz.access_denied` | `authz` access-denied recorder | `apps/api/test/security.e2e.ts`, `tenancy.e2e.ts` |
| `clients.customer_*`, `clients.product_created`, `clients.repository_*` | `clients` controllers | `apps/api/test/clients.e2e.ts` |
| `vault.secret_created/rotated/tested/revoked` | `vault.controller.ts` | `apps/api/test/vault.e2e.ts` |
| `scanner.repository_scanned` | `scanner.controller.ts` | `apps/api/test/scanner.e2e.ts` |
| `mcp.tool_registered`, `mcp.tool_status_changed` | `catalog` service/controller | `scanner.e2e.ts`, `catalog.e2e.ts` |
| `audit.logs_exported` | `audit-query.controller.ts` | `apps/api/test/audit.e2e.ts` |

## Unit test coverage (each service, guard, CASL policy)

`clients.service.spec.ts`, `vault.service.spec.ts`, `local-encrypted.vault.spec.ts`, `scanner.service.spec.ts`, `file-index.spec.ts`, `endpoint-analyzer.spec.ts`, `tool-analyzer.spec.ts`, `catalog.service.spec.ts`, `audit-query.service.spec.ts`, `authz.ability.spec.ts` (CASL tenant policy), skeleton guard specs (`jwt-auth.guard.spec.ts`, `auth.ability.spec.ts`), `problem.filter.spec.ts`, `env.spec.ts`.

## speckit-analyze remediation log (2026-12-10)

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| A1 | CRITICAL | Playwright + axe was a single spec, not one per user story | T062 split into three specs with axe on every new route |
| A2 | CRITICAL | No explicit supertest case per REST endpoint (401/403/429/rotation) | E2E coverage matrix above; `catalog.e2e.ts` added |
| A3 | CRITICAL | Audit events lacked an implementation + test mapping | Audit event coverage table above |
| A4 | CRITICAL | MCP e2e requirement unaddressed | Marked not applicable with reason (no MCP tools served in 014) |
| A5 | HIGH | `.nvmrc` pinned 26.13.1 while the index Active LTS is 26.15.0 | `.nvmrc` -> `26.15.0` (major 26 everywhere) |
| A6 | HIGH | Unit test per service/guard/policy not enumerated | Unit test coverage list above |
| A7 | MEDIUM | SC-002/SC-004 had no task | T067 (perf smoke + manual live scan) |
| A8 | MEDIUM | Spec names `repo-scanner`/`mcp-catalog`, `nestjs-zod`, `@nestjs/swagger`, OIDC | Recorded in plan `MAS Stack Validation` (DEVIATION_REQUIRED / WARNING) |

## Dependencies & Execution Order

Phase 1 -> Phase 2 -> (US1, US2, US3 in priority order; US2 depends on US1 repositories and US3 vault for secret binding) -> Phase 6. Legacy `backend/` and `frontend/` are NOT removed in 014 (spec 015).

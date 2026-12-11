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
| AC-01 | T010, T011, T012, T013, T020 | `apps/api/test/security.e2e.ts`, `apps/api/src/modules/auth/guards.spec.ts`, `apps/api/src/modules/authz/authz.spec.ts` |
| AC-02 | T021–T026 | `apps/api/test/clients.e2e.ts`, `apps/api/src/modules/clients/clients.spec.ts`, `apps/web/src/features/clients/components/repository-form.test.tsx`, `apps/web/e2e/clients.spec.ts` |
| AC-03 | T014, T027, T044, T052 | `apps/api/test/tenancy.e2e.ts` |
| AC-04 | T040–T045 | `apps/api/test/vault.e2e.ts`, `apps/api/src/modules/vault/vault.spec.ts`, `apps/web/src/features/vault/components/vault-page.test.tsx` |
| AC-05 | T030–T036 | `apps/api/test/scanner.e2e.ts`, `apps/api/src/modules/repo-scanner/repo-scanner.spec.ts`, `apps/api/src/modules/mcp-catalog/mcp-catalog.spec.ts` |
| AC-06 | T050–T054 | `apps/api/test/audit.e2e.ts`, `apps/api/src/modules/audit-log/audit-log.spec.ts` |
| AC-07 | T060–T066 | `apps/web/src/features/**/*.test.tsx`, `apps/web/src/web-hygiene.spec.ts`, `pnpm verify` |

## Phase 1: Setup (shared infrastructure)

- [x] T001 Create branch `014-mas-nestjs-react-mcp-catalog-foundation` from `main`; `.specify/feature.json` points to `specs/014-mas-nestjs-react-mcp-catalog-foundation`.
- [x] T002 Copy `.specify/reference/` to the repository root with `package.json` files and `pnpm-lock.yaml`; merge `.gitignore`, `AGENTS.md`, `README.md` (legacy README moved to `docs/legacy/README-python-prototype.md`); rename scope `@demo/*` -> `@agentlab/*`.
- [x] T003 Pin toolchain: Node.js 26.15.0 (`.nvmrc`) + pnpm 12.18.0; `pnpm install --frozen-lockfile`.
- [x] T004 [P] Scope TS gates to the monorepo: legacy Python-era folders ignored through `knip.product.json` (also used by `scripts/check-quality-baseline.mjs`, see Deviations) and the existing `.oxlintrc.json`/`eslint.config.js` ignores; `scripts/check-shadcn.mjs` skips the gitignored `.specify/` tooling. No rule relaxed for new code. ESLint `--concurrency=4`.
- [x] T005 [P] `scripts/with-env-local.sh` (exports `.env.local` without printing; maps `TEST_DATABASE_URL` -> `SEED_DATABASE_URL`) and `.env.example` listing every variable read by the app (`pnpm env:check`).
- [x] T006 [P] `apps/api/src/config/env.ts`: derive JWT signing keys from `SESSION_SECRET` with HKDF-SHA256 when `JWT_*` are absent; `VAULT_MASTER_KEY` (64 hex) and `GIT_BINARY` validation; unit test in `apps/api/src/config/env.spec.ts`.
- [x] T007 Add approved web dependencies pinned to versions >= 30 days old: `react-hook-form` 7.91.0, `@hookform/resolvers` 7.0.5, `@testing-library/react` 16.3.3, `@testing-library/dom` 10.4.2, `jsdom` 31.0.0. DEVIATION: `lucide-react`, `@casl/ability` and `@casl/react` not added to the SPA (permission checks use the session `permissions` list via `can()`; no icons needed in 014).

## Phase 2: Foundational (blocks all stories)

- [x] T010 `packages/contracts/src/problem/index.ts` + `apps/api/src/http/problem.filter.ts`: RFC 9457 problem details with `correlationId`, registered as `APP_FILTER`.
- [x] T011 `apps/api/src/http/zod.pipe.ts` (422 with `errors[]`); `packages/contracts/src/pagination/index.ts` shared pagination/sort schemas (default 20, max 100) and `pageResponseSchema`.
- [x] T012 Audit catalog: every spec event key (+ `clients.repository_restored`, `clients.product_*`, `authz.access_denied`, `auth.refresh`) in `packages/contracts/src/audit/index.ts` with es-CL i18n keys and tones; `auth.login` -> `auth.login_succeeded` / `auth.login_failed`. Catalog keys use the `mcp.*` prefix (lint key regex), not `mcp_catalog.*`.
- [x] T013 `apps/api/src/modules/audit`: `AuditTrail` context (customerId, recordId, entityType, safe metadata, correlationId) consumed by `AuditInterceptor`; PII/secret masking in `audit-details.service.ts`; `audit.spec.ts`, `audit-trail.spec.ts`.
- [x] T014 `apps/api/src/modules/authz`: `UserCustomerScope` model, `TenantAbilityFactory` (`@casl/prisma` `accessibleBy`), access-denied recorder writing `authz.access_denied`; `authz.spec.ts`.
- [x] T015 Prisma: schema files `authz.prisma`, `clients.prisma`, `vault.prisma`, `repo-scanner.prisma`, `mcp-catalog.prisma`, audit columns; migration `20261210000000_mcp_catalog_foundation` with partial unique indexes and the append-only trigger; `eslint/model-ownership.js` keys `repo-scanner`/`mcp-catalog`.
- [x] T016 `pnpm permissions:sync` runs `apps/api/prisma/seed.ts --permissions-only` (manifest sync merged into the seed so knip sees one entry point); the seed creates the local admin only when `SEED_ADMIN_PASSWORD` is set.
- [x] T017 OpenAPI: `openApiDocument` from contracts (`z.toJSONSchema`) for every route; `apps/api/openapi.json` + `packages/contracts/src/client.ts` regenerated (`pnpm openapi:check`).
- [x] T018 `pino` redaction covers `value`, `secret`, `token`, `authorization`, `cookie`, emails/RUT masked (`apps/api/src/logging/redact.ts`); `logging.spec.ts`, `pino-http.spec.ts`.

## Phase 3: User Story 1 — Clients, products, repositories (P1)

- [x] T020 [US1] `apps/api/test/security.e2e.ts`: unauthenticated -> 401 problem, missing CSRF -> 403, both audited (AC-01); unit `guards.spec.ts`, `session-token.spec.ts`.
- [x] T021 [P] [US1] Contracts `packages/contracts/src/clients/index.ts` (customer/product/repository schemas, same-branch refinement, non-empty `forbiddenPaths`, https gitUrl; message keys as `{ i18nKey }`).
- [x] T022 [US1] `apps/api/src/modules/clients/` repositories (Prisma, explicit `select`, `accessibleBy`), services (soft delete/restore, 409 on duplicates, Clock/IdGenerator), thin controllers with `@Can`/`@Audit`, `clients.permissions.ts`.
- [x] T023 [US1] Unit tests `apps/api/src/modules/clients/clients.spec.ts` (validation, soft delete/restore, 409) (AC-02).
- [x] T024 [US1] `apps/api/test/clients.e2e.ts`: create client/product/mcp_server + product_app repos, paginated list, 422 same branch, soft delete/restore with audit rows (AC-02).
- [x] T025 [P] [US1] Web `apps/web/src/features/clients/` (clients list, repository form with RHF + zodResolver, scan action) + `repository-form.test.tsx`, `clients-page.test.tsx` (AC-02, AC-03).
- [x] T026 [US1] es-CL strings for clients/repos in `apps/web/src/locales/es-CL.json` (enum labels through typed `{ i18nKey }` maps so `check-i18n` sees every key).
- [x] T027 [US1] `apps/api/test/tenancy.e2e.ts`: Client A user cannot read/modify Client B repositories, secrets, tools, audit logs (403/404, zero leaks, denial audited) (AC-03).

## Phase 4: User Story 2 — Static scan and MCP tool inventory (P1)

- [x] T030 [P] [US2] Contracts `packages/contracts/src/scanner/index.ts` and `packages/contracts/src/catalog/index.ts` (tool name regex, lifecycle, risk tiers, compliance flags).
- [x] T031 [US2] `apps/api/src/modules/repo-scanner/git-checkout.service.ts` + `repo-scanner.token.ts` (`GitCheckoutPort`, `execFile` git clone, hooks disabled, credential header via env, timeout, cleanup).
- [x] T032 [US2] `apps/api/src/modules/repo-scanner/repo-index.service.ts` (lstat walk, symlink escape skip, binary skip, 1 MiB/5,000-file bounds, allowed/forbidden prefixes); `repo-scanner.spec.ts`.
- [x] T033 [US2] `endpoint-analyzers.service.ts` (CakePHP 2, Moodle services, NestJS, Express, FastAPI) and `tool-contract.service.ts` (Golden wrapper, Zod, timeout, max 50, dry-run, allowlist, SAST, secret scan); `repo-scanner.spec.ts`.
- [x] T034 [US2] `repo-scanner.service.ts` persisting `RepoScanSnapshot`, updating repository scan fields, upserting catalog records through the `mcp-catalog` public barrel, auditing `scanner.repository_scanned` and `mcp.tool_registered`.
- [x] T035 [US2] `apps/api/src/modules/mcp-catalog/` list/filter/register/status transitions (`approvedById`), `mcp-catalog.permissions.ts`; `mcp-catalog.spec.ts`.
- [x] T036 [US2] `apps/api/test/scanner.e2e.ts` with local Git fixture repos (`test/support/git-fixtures.e2e.ts`; mcp_server + CakePHP/Moodle/TS product_app, forbidden path, escaping symlink): no code executed (canary file), snapshot persisted, records upserted with flags (AC-05).
- [x] T037 [P] [US2] Web `apps/web/src/features/mcp-catalog/` inventory table (filters client/status/compliance, empty state) + `mcp-tools-page.test.tsx`, `tool-filters.test.tsx`; scan action in the clients feature.

## Phase 5: User Story 3 — Secrets, RBAC, audit activity (P1)

- [x] T040 [P] [US3] Contracts `packages/contracts/src/vault/index.ts` (write-only `value`, metadata response).
- [x] T041 [US3] `apps/api/src/modules/vault/vault.token.ts` (`SECRET_VAULT_PORT`) + `LocalEncryptedVault` / `vault-cipher.service.ts` (AES-256-GCM, AAD); `vault.spec.ts`. The port is the seam for AWS SSM/Secrets Manager in 016.
- [x] T042 [US3] `vault.service.ts`/controller/repository/permissions (create, rotate, test, revoke with 409 when bound).
- [x] T043 [US3] `apps/api/test/vault.e2e.ts`: plaintext absent from responses, captured pino logs and `audit_logs` rows (AC-04).
- [x] T044 [US3] Tenancy cases for secrets and audit logs in `tenancy.e2e.ts` (AC-03).
- [x] T045 [P] [US3] Web `apps/web/src/features/vault/` (list, create/rotate/test/revoke, value input reset and never re-rendered) + `vault-page.test.tsx`.
- [x] T050 [US3] Audit query/export: `apps/api/src/modules/audit-log/` (`GET /audit-logs`, `GET /audit-logs/export` CSV escaped + JSONL, `405` handlers, `audit-log.permissions.ts`).
- [x] T051 [US3] `audit-log.spec.ts` (filters, CSV escaping, masking).
- [x] T052 [US3] `apps/api/test/audit.e2e.ts`: mutations listed with `correlationId`, export with permission, 405 on PUT/PATCH/DELETE, DB trigger blocks UPDATE/DELETE, invalid lifecycle transition 409 (AC-06).
- [x] T053 [P] [US3] Web `apps/web/src/features/audit/` Actividad table + filters + export links + `activity-page.test.tsx`.
- [x] T054 [US3] Pino log capture + harness for E2E in `apps/api/test/support/harness.e2e.ts` (excluded from test discovery in `vitest.e2e.ts`).

## Phase 6: Web shell and polish

- [x] T060 Web `apps/web/src/features/auth/` login page (RHF), session gate/context (CSRF read from the cookie, never web storage), logout; shell navigation keys `nav.*`; `login-page.test.tsx`.
- [x] T061 `apps/web/src/web-hygiene.spec.ts`: no `localStorage`/`sessionStorage`/`dangerouslySetInnerHTML` in `apps/web/src` (AC-07).
- [x] T062 Playwright + axe-core, `screenshot`/`video`/`trace` `'off'`, API mocked with `page.route` (`apps/web/e2e/api-mock.ts`), one `@critical` spec per user story: `apps/web/e2e/clients.spec.ts` (US1), `apps/web/e2e/mcp-tools.spec.ts` (US2), `apps/web/e2e/vault-activity.spec.ts` (US3); axe on `/clients`, `/mcp-tools`, `/vault`, `/activity` (login is covered by `login-page.test.tsx`). Registered in `quality-gates.json` `features`. Specs live next to `home.spec.ts` (the `e2e/critical/` config has no web server).
- [x] T063 `pnpm verify` runs `check-spec-traceability --spec specs/014-mas-nestjs-react-mcp-catalog-foundation`, which now also counts `*.e2e.ts` (L10). Supertest E2E (`vitest.e2e.ts`) and Playwright + axe (`pnpm test:e2e:web`) need PostgreSQL, so they run in the `integration-shard` job of `ci.yml` (Playwright in shard 1), and the required `integration` job gates them. Locally: `scripts/with-env-local.sh pnpm test:e2e:api`, `test:e2e:mcp`, `test:e2e:web`. AC-07/SC-001 are met by `pnpm verify` + the required `integration` job together.
- [x] T064 `pnpm lint` green (migration lint, negative fixtures, knip, jscpd, depcruise, diff quality, quality baseline) and `pnpm casl` green.
- [x] T065 speckit-converge loop until `pnpm verify` passes (rounds recorded in the commit messages).
- [x] T066 `.github/workflows/ci.yml` Postgres job kept (`prisma migrate deploy`, seed, health, sharded `vitest.e2e.ts`) and `upgrade-on-data.yml` unchanged.

- [ ] T067 [P] DEFERRED (non-gating): the 500-repository p95 smoke (SC-004) is not automated because a timing assertion would break the deterministic test rule; the manual procedure is in `quickstart.md` ("SC-004 manual p95 check"). SC-002 live scan against `MAS-Consultores/SGDHabitat` stays a manual quickstart step (needs a real PAT in the vault).
- [ ] T068 [P] FOLLOW-UP (non-gating, review round 2 L8): full soft-delete cascade and restore for Customer → Product → Repository → McpToolRecord (children deleted with the parent share its `deletedAt`, and restore revives only those). 014 already blocks every use of a deleted owner (scan, secret bind/reveal/rotate/create, tool status, lists); the cascade itself is not committed in spec 015 (tool factory and PRs), so it needs its own spec or issue.

## E2E coverage matrix (one supertest case per REST endpoint, real Postgres)

| Endpoint group | File | Cases |
| --- | --- | --- |
| auth (login/refresh/logout/me), health | `apps/api/test/api.e2e.ts`, `apps/api/test/throttle.e2e.ts` (skeleton) | 201 login, refresh rotation + reuse rejection, 401, throttling 429 |
| security baseline | `apps/api/test/security.e2e.ts` | 401 problem on every protected group, 403 missing CSRF, 403 missing permission (CASL) + `authz.access_denied` |
| clients/products/repositories (incl. restore) | `apps/api/test/clients.e2e.ts` | 201/200/422/409/soft delete/restore |
| scans | `apps/api/test/scanner.e2e.ts` | POST + GET scans, forbidden/symlink/binary skipped, canary never executed |
| secrets | `apps/api/test/vault.e2e.ts` | create/rotate/test/revoke, 409 bound, no plaintext anywhere |
| mcp-tools | `apps/api/test/tenancy.e2e.ts`, `apps/api/test/audit.e2e.ts`, `apps/api/test/security.e2e.ts` (no separate `catalog.e2e.ts`) | manual register, status transition + 409, 401, cross-tenant 404; bad-name 422 covered by `mcp-catalog.spec.ts` |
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
| `scanner.repository_scanned` | `repo-scanner.controller.ts` | `apps/api/test/scanner.e2e.ts` |
| `mcp.tool_registered`, `mcp.tool_status_changed` | `mcp-catalog` service/controller | `scanner.e2e.ts`, `audit.e2e.ts` |
| `audit.logs_exported` | `audit-log.controller.ts` | `apps/api/test/audit.e2e.ts` |

## Unit test coverage (each service, guard, CASL policy)

`clients.spec.ts`, `vault.spec.ts` (service + AES-GCM cipher), `repo-scanner.spec.ts` (indexer, analyzers, checkout, orchestration), `mcp-catalog.spec.ts`, `audit.spec.ts`, `audit-trail.spec.ts`, `audit-log.spec.ts`, `authz.spec.ts` (CASL tenant policy), `guards.spec.ts` (CSRF + permissions), `session-token.spec.ts`, skeleton guard specs (`jwt-auth.guard.spec.ts`, `auth.ability.spec.ts`), `http.spec.ts` (problem filter), `env.spec.ts`, `logging.spec.ts`, `pino-http.spec.ts`. Web: one `*.test.tsx` per component with logic (`check-component-tests`).

## speckit-analyze remediation log (2026-12-10)

| ID | Severity | Finding | Fix |
| --- | --- | --- | --- |
| A1 | CRITICAL | Playwright + axe was a single spec, not one per user story | T062 split into three specs with axe on every new route |
| A2 | CRITICAL | No explicit supertest case per REST endpoint (401/403/429/rotation) | E2E coverage matrix above (mcp-tools cases live in tenancy/audit/security e2e) |
| A3 | CRITICAL | Audit events lacked an implementation + test mapping | Audit event coverage table above |
| A4 | CRITICAL | MCP e2e requirement unaddressed | Marked not applicable with reason (no MCP tools served in 014) |
| A5 | HIGH | `.nvmrc` pinned 26.13.1 while the index Active LTS is 26.15.0 | `.nvmrc` -> `26.15.0` (major 26 everywhere) |
| A6 | HIGH | Unit test per service/guard/policy not enumerated | Unit test coverage list above |
| A7 | MEDIUM | SC-002/SC-004 had no task | T067 (perf smoke + manual live scan) |
| A8 | MEDIUM | Spec names `repo-scanner`/`mcp-catalog`, `nestjs-zod`, `@nestjs/swagger`, OIDC | Recorded in plan `MAS Stack Validation` (DEVIATION_REQUIRED / WARNING) |

## Dependencies & Execution Order

Phase 1 -> Phase 2 -> (US1, US2, US3 in priority order; US2 depends on US1 repositories and US3 vault for secret binding) -> Phase 6. Legacy `backend/` and `frontend/` are NOT removed in 014 (spec 015).

## Implementation deviations (recorded at converge, 2026-12-10)

| Item | Decision |
| --- | --- |
| Audit key prefix | `mcp.*` instead of `mcp_catalog.*`: the audit key lint regex allows one lowercase segment before the dot. |
| `eslint/modularity.js` `FEATURE_FILE` | Allows `*.test.tsx`/`*.spec.ts` next to the component, otherwise `mas/module-layout` contradicts `check-component-tests`. |
| `apps/web/e2e/fidelity.ts` | Split into `fidelity-types.ts`, `fidelity-css.ts`, `fidelity-measure.ts` to respect the 300-line budget (behaviour unchanged). |
| `apps/api/vitest.e2e.ts` | Excludes `test/support/**` (helpers renamed `*.e2e.ts` so env/prisma lint exceptions apply). |
| `scripts/check-quality-baseline.mjs` | Knip count uses the same merged `knip.json` + `knip.product.json` config as `scripts/run-knip.mjs`; before, legacy `frontend/` was counted. |
| `scripts/check-shadcn.mjs` | Skips `.git` and the gitignored `.specify/` tooling (reference copies keep the `@demo` scope). |
| SPA libraries | Resolved in review round 1 (A3): file routes + `validateSearch`, TanStack Table v9, `@casl/react`, shadcn primitives. The shadcn primitives use inlined Lucide paths (`packages/ui/src/icons`) because `lucide-react` is reserved to the web icon module. |
| T063 | Done in review round 1 (A2). |
| T067 | Deferred, manual procedure in `quickstart.md`. |


## Review round 1 (OBSERVADO on 474e12c)

| Finding | Status | Fix | Test |
| --- | --- | --- | --- |
| B1 PAT exfiltration via `gitUrl` change | Fixed | `SecretReference.allowedHost` + `hostAllowed` (contracts/vault); `repositories.service.ts` unbinds the secret when `gitUrl` changes, binding needs `secretos:rotar`, `assertBindable` checks the host; `VaultService.revealForGit` re-checks the host at scan time; clone runs with `http.followRedirects=false` | `vault.spec.ts`, `repo-scanner.spec.ts`, `scanner.e2e.ts` (422 foreign host, unbind on move, 403 without `secretos:rotar`, `secret_host_mismatch` without checkout) |
| A1 MCP bypass on any `mcp` segment | Fixed | `session.token.ts`: exact `/api/v1/mcp` or prefix + `/` | `session-token.spec.ts`, `security.e2e.ts` |
| A2 / T063 verify misses E2E, Playwright, traceability | Fixed | traceability in `pnpm verify`; Playwright step in `ci.yml` `integration-shard` (gated by `integration`) | `check-spec-traceability --self-test` (new `e2e` fixture), local `test:e2e:web` 5/5 |
| A3 SPA stack MUSTs | Fixed | file routes `apps/web/src/routes/*` generated by `@tanstack/router-generator` (script + Vite plugin), `validateSearch` with `toolSearchQuery` / `activitySearchQuery` from contracts, URL filters (`use-tool-search.ts`, `use-activity-search.ts`), `DataTable` on `useTable` + `stockFeatures`, `@casl/react` `AbilityProvider`/`Can` from `/me`, `shadcn add` primitives in `packages/ui` | `use-tool-search.spec.ts`, `use-activity-search.spec.ts`, `render.test.tsx`, page tests on a memory router, Playwright |
| M1 audit not atomic | Fixed | `AuditInterceptor` + `UnitOfWork` (ALS transaction in `PrismaService`) | `audit-trail.spec.ts`, `prisma.spec.ts`, `clients.e2e.ts` (trigger forces audit failure → 500 and rollback) |
| M2 soft-delete extension | Fixed | `soft-delete.token.ts` | `prisma.spec.ts` |
| M3 scan default branch | Fixed | default `productionBranch` | `repo-scanner.spec.ts`, `scanner.e2e.ts` |
| M4 CSRF/cookies | Fixed | `timingSafeEqual`, Origin/`Sec-Fetch-Site` check (also on login), `__Host-`/`__Secure-` names in secure deployments, web reads both CSRF names | `guards.spec.ts`, `jwt-auth.guard.spec.ts`, `security.e2e.ts`, `http.spec.ts` |
| M5 guard without `@Can` | Fixed | `PermissionsGuard` → 403 `missing_policy` | `guards.spec.ts` |
| M6 SAST gaps | Fixed | raw-unsafe, SQL concatenation/templates, unencoded URL templates | `repo-scanner.spec.ts` |
| M7 total bytes | Fixed | `maxTotalBytes` 50 MiB, `byte_limit_exceeded` | `repo-scanner.spec.ts` |
| M8 Product FR-005 | Fixed | PATCH/DELETE/restore + permissions + audit keys | `clients.spec.ts`, `clients.e2e.ts` |
| L1 GCM tag length | Fixed | `authTagLength: 16`, IV/tag shape check | `vault.spec.ts` |
| L2 concurrent rotation 500 | Fixed | 409 `concurrent_rotation` | `vault.spec.ts` |
| L3 revoke race | Fixed | `revokeUnbound` with `FOR UPDATE` | `vault.spec.ts`, `vault.e2e.ts` |
| L4 TRUNCATE | Fixed | `audit_logs_no_truncate` trigger; `truncate-e2e.mjs` disables it only inside its own transaction | `audit.e2e.ts` (UPDATE, DELETE and TRUNCATE rejected) |
| L5 demo names in MCP | Fixed | `mcp.module.ts`: server `agentlab`, version `API_VERSION` (also `openapi.json` `info.version`) | configuration only; `pnpm openapi:check` covers the version |
| L6 spec/audit drift | Fixed | `spec.md` table uses `mcp.*`, stack tones and the product and restore keys, matching `AUDIT_CATALOG` | documentation |
| L7 `includeDeleted` with `:ver` | Fixed | needs `*:restaurar` | `clients.spec.ts`, `clients.e2e.ts` |
| L8 customer soft delete does not cascade | Skipped in round 1; reopened in round 2 (see N4 and T068) | FR-001 asks for soft delete and restore per entity; cascading would need restore semantics for children deleted on their own. Lists of children stay reachable for audit, product restore refuses a deleted customer, and spec 015 owns the lifecycle rework | — |
| L9 catalog N+1 | Fixed | `listActive(repositoryId)` + in-memory map | `repo-scanner.spec.ts` |
| L10 traceability ignores `*.e2e.ts` | Fixed | regex counts `e2e` | self-test fixture `scripts/fixtures/spec-trace/e2e` |
| L11 gitleaks fixture | Informational, no change | the synthetic fixture is the gitleaks self-test input | — |
| T067 | Deferred | manual p95 procedure in `quickstart.md` | — |

`scripts/check-new-deps.mjs` now keeps one entry per `name@version` (the `packages:` entry with integrity, not the `snapshots:` one). Before, every new dependency failed with "el lockfile no trae integridad"; the self-test covers the case.


## Review round 2 (OBSERVADO on 98c28cb)

| Finding | Status | Fix | Test |
| --- | --- | --- | --- |
| N1 refresh reuse does not revoke the family (HIGH) | Fixed | `AuditOptions.isTransactional: false` on login, refresh, logout and scans (`handleDirect`); `revokeFamily` runs through `PrismaService.$detached`, outside the request transaction. Other throw-after-write routes checked: login writes nothing when it rejects; rotate conflicts and the rest roll back on purpose | `api.e2e.ts` "AC-01 reusing a rotated refresh token revokes the family…", `audit-trail.spec.ts` "AC-01 a non-transactional handler runs outside the request transaction…", `auth.repository.spec.ts` "revokes a refresh family through the detached client…", `prisma.spec.ts` |
| N2 parser differentials in git URLs | Fixed | `isSafeGitUrl` / `normalizedGitUrl` in contracts: no backslash, whitespace, control character, fragment or `@`; checked on the raw input before `z.url()` normalizes; `hostAllowed` uses it; the scanner hands git `url.href` only and fails closed on an unsafe stored URL | `vault.spec.ts` "N2 …" (3 tests), `clients.e2e.ts` "N2 rejects git URLs…", `scanner.e2e.ts` "N2 a tampered gitUrl with a backslash-@…", `repo-scanner.spec.ts` "N2 a stored URL git could read differently…" |
| N3 clone inside the 180 s transaction | Fixed | clone, index and discovery run with no transaction; one `UnitOfWork.run` (15 s) persists tools, snapshot and `markScanned`; `ScanSlots` caps concurrency at 2 and answers 429 `scan_busy`; the request transaction cap is 15 s | `repo-scanner.spec.ts` "N3 scans beyond the concurrency cap…", "N3 the clone runs before the persistence transaction opens" |
| N4 / L8 deleted customer stays usable | Fixed (minimum) | repositories need a live customer and product (`findLive`, lists hide orphans, restore needs live parents); secrets of a deleted customer cannot be revealed, bound, rotated, tested, created or listed; MCP tools of a deleted customer, product or repository are hidden and frozen. The MCP server endpoint serves no catalog tools in 014, so it needs no guard. Full cascade: T068 | `soft-delete.e2e.ts` (3 tests), `vault.spec.ts` "N4 …", `clients.spec.ts` "N4 …" (2), `mcp-catalog.spec.ts` "N4 …" |
| N5 / A3 `validateSearch`, ui primitives | Fixed | `clientsSearchQuery`, `vaultSearchQuery`; file routes with `validateSearch`; `useClientsPage` / `useVaultPage` replace `useState`; `NativeSelect` added to `packages/ui`; every form, filter bar and the login page use `Input`, `Label`, `NativeSelect` | `use-clients-page.spec.ts`, `use-vault-page.spec.ts`, `clients-page.test.tsx` "N5 …", `vault-page.test.tsx` "N5 …", existing form tests, Playwright |
| N6 / A2 `verify` without e2e; integration skips drafts | Fixed | `pnpm verify` ends with `verify:e2e` (`scripts/verify-e2e.sh`: API, MCP and Playwright + axe against the e2e database, fails if the database is unreachable). In CI the same suites run in `integration-shard`, which now also runs on drafts; the draft exemption in `integration` is removed. AC-07/SC-001 are now literally true | `pnpm verify` run |
| N7 soft-delete coverage | Fixed (partly skipped) | `aggregate`, `groupBy`, `updateMany`, `deleteMany` filter live rows. `findUnique(OrThrow)`, `update`, `delete` and `upsert` stay unfiltered on purpose: by-id loads must see deleted rows for restore and 404 vs 403, and restore is an update of a deleted row. `mentionsDeletedAt` stays (it is how `INCLUDE_DELETED` works) | `prisma.spec.ts` |
| N8a header per URL | Fixed | `http.<origin>/.extraHeader` | `repo-scanner.spec.ts` "N8 the credential header is scoped…" |
| N8b IP / localhost / internal hosts | Fixed | `allowedHostSchema` denies IP literals (dotted, decimal, hex), `localhost`, `.local`, `.internal`, `.home.arpa`. No config allowlist: fixtures use `git.fixture.test` | `vault.spec.ts` "N8 allowedHost…", `scanner.e2e.ts` "N8 a secret cannot be scoped to an IP literal…" |
| N8c followRedirects behaviour | Fixed | real git against two local HTTP servers: the redirect target is never contacted | `repo-scanner.spec.ts` "N8 git does not follow a redirect…" |
| N8d non-standard port in the form | Skipped | needs a new i18n hint; the API contract requires `host:port` and rejects a mismatch (`vault.spec.ts` "N2 hostAllowed…"); low value | — |
| N8e uppercase normalization | Fixed | `allowedHostSchema` trims and lowercases | `vault.spec.ts` |
| N9 SAST URL heuristic | Fixed (documented) | added the `${base}/…${x}` template pattern; the comment states what the heuristic does not detect (multi-statement or concatenated URLs) | `repo-scanner.spec.ts` "AC-05 SAST flags…" |
| N10 deleting a Product vs its repositories | Fixed (minimum) | see N4: orphaned repositories cannot be scanned, edited or restored; cascade is T068 | `soft-delete.e2e.ts` "N10 …" |
| N11 `MCP_PATH` constant | Fixed | `http/routes.ts` owns prefix, version and `McpModule` route; `MCP_PATH` and `MCP_RESOURCE` derive from them; `applyRouting` is shared by `main.ts` and the e2e harnesses | `session-token.spec.ts`, `mcp.e2e.ts`, `security.e2e.ts` |

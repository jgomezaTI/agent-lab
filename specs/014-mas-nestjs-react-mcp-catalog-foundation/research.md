# Research: 014 MAS NestJS + React Foundation and Client MCP Tool Catalog

## R1. Skeleton adoption and toolchain

- **Decision**: Copy `.specify/reference/` to the repository root unchanged (lockfile included), rename the workspace scope `@demo/*` -> `@agentlab/*`, and run it on Node.js 26.15.0 + pnpm 12.18.0 (the versions pinned by `.nvmrc` and `packageManager`).
- **Rationale**: `speckit-plan` for `nestjs-react` requires the reference skeleton and forbids re-resolving versions. The laptop ships Node 22 and pnpm 10, so the pinned toolchain is installed per user under `~/.local/opt/` (no sudo, no global change); `pnpm install --frozen-lockfile` succeeds against the copied lockfile.
- **Alternatives rejected**: running on Node 22 (violates `engines.node >=26` and the Active LTS rule); re-generating the lockfile (forbidden).

## R2. Validation and OpenAPI

- **Decision**: Zod 4.6.7 schemas in `packages/contracts` are the single source; controllers parse input through `parseInput(schema, value)` which throws an RFC 9457 `422`. `packages/contracts` exports `openApiDocument` built with `z.toJSONSchema`; `scripts/generate-openapi.mjs --check` fails on drift (the `openapi-diff` gate).
- **Rationale**: identical behaviour to `nestjs-zod` without a second validation/OpenAPI stack; it is what the skeleton already enforces in `pnpm verify`.

## R3. Authentication

- **Decision**: Keep skeleton JWT-in-HttpOnly-cookie sessions (access 15 min, refresh 7 d rotating with family reuse detection) and CSRF double submit (`csrf_token` cookie == `x-csrf-token` header == token claim).
- **Secrets**: `.env.local` provides `SESSION_SECRET`; `readAppEnv` derives `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` through HKDF-SHA256 (`info` = `agentlab/jwt-access/v1`, `agentlab/jwt-refresh/v1`) when they are not set explicitly. No new secret has to be added to `.env.local`.

## R4. Tenant isolation with CASL

- **Decision**: Users get permission codes (`category:action`) plus `user_customer_scopes` rows. `authz` builds a `@casl/prisma/runtime` ability: for each granted action, a rule on the domain subject with `{ customerId: { in: scopedIds } }`; a user holding `plataforma:global` gets unconditioned rules. Repositories call `accessibleBy(ability, action)[Subject]` and merge it into every `where` (`deletedAt: null` too).
- **Outcome**: foreign-tenant records are invisible (`404`), missing permission is `403`; both write `authz.access_denied`.

## R5. Vault

- **Decision**: `SecretVaultPort` with `LocalEncryptedVault`: AES-256-GCM (`node:crypto`), 32-byte key from `VAULT_MASTER_KEY` (64 hex chars), random 12-byte IV per version, auth tag stored, AAD = `customerId:secretRefId:version`. Ciphertext rows live in `secret_versions`; `secret_references` holds metadata only. The API never returns plaintext; `test` decrypts in memory and reports `ok` + `latencyMs`.
- **016 readiness**: `SECRET_VAULT_PORT` injection token; AWS SSM/Secrets Manager adapters plug in later via `VAULT_BACKEND`.

## R6. Static repository scanner

- **Decision**: `GitCheckoutPort` implemented with the system `git` through `execFile` (no shell): `git -c core.hooksPath=/dev/null -c protocol.ext.allow=never clone --depth 1 --single-branch --branch <ref> --no-tags <url> <tmpdir>`; credentials via `GIT_CONFIG_COUNT`/`http.extraHeader` env (never argv, never logged); 60 s timeout; temp dir removed in `finally`. Production accepts only `https://` URLs. E2E tests bind a fixture checkout that clones local fixture repositories created at test time with `git init` (deterministic, offline).
- **Indexing**: walk with `lstat`; symlinks are resolved with `realpath` and skipped when they leave the checkout; binary files (NUL byte in the first 8 KiB) ignored; files > 1 MiB skipped; more than 5,000 indexed files aborts with diagnostic `file_limit_exceeded`. `allowedPaths`/`forbiddenPaths` are POSIX path prefixes (forbidden wins).
- **Analyzers** (ported from legacy `packages/repository-mapper`): CakePHP 2 controller actions, Moodle `db/services.php` functions, NestJS decorators, Express routers, FastAPI/Flask decorators; MCP tools in `tools/core/*.ts` and `tools/custom/*.ts`.
- **Contract checks per tool**: `usesGoldenWrapper` (`defineSecureMasMcpTool(`), `zodSchema`, `timeoutWithinLimit` (<= 10,000 ms or wrapper default), `maxRecordsWithinLimit` (<= 50), `piiMaskedAudit` (wrapper), `dryRunForWrites`, `dependencyAllowlist` (`@modelcontextprotocol/sdk`, `zod`, `pino`, relative imports), `sastClean` (no `eval`, `new Function`, `child_process`, `console.log`, raw `fetch(`, `fs` writes), `secretScanClean` (GitHub/AWS/OpenAI-style token and private-key patterns). Name validation: `^[a-z0-9]+_[a-z0-9]+_[a-z0-9_]+$`.

## R7. Audit

- **Decision**: extend `audit_logs` (nullable `customer_id`, `correlation_id`, `entity_type`), keep `AuditInterceptor` and add `AuditContext` metadata set by services (customer, record id, safe metadata). A Postgres trigger rejects `UPDATE`/`DELETE` on `audit_logs`. Query `GET /api/v1/audit-logs` (filters: from/to/actor/eventKey/customerId), export `GET /api/v1/audit-logs/export?format=csv|jsonl` (`auditoria:exportar`, capped at 10,000 rows, audited as `audit.logs_exported`). `PUT`/`PATCH`/`DELETE` routes answer `405`.

## R8. Frontend

- **Decision**: lazy feature routes registered in `apps/web/src/feature-routes.ts`, TanStack Query for server state, TanStack Table with manual pagination/sorting, React Hook Form + `zodResolver` with contracts schemas, `@casl/react` only to hide actions, `lucide-react` through `apps/web/src/icons/index.ts`. Session CSRF token kept in memory (React context) and the `csrf_token` cookie; nothing in Web Storage.

## R9. Determinism

- No test touches the network: Git fixtures are local repositories; GitHub, LiteLLM, Jira and AWS are not called by 014 code paths (the vault `test` action only decrypts locally). Time and ids come from `Clock`/`IdGenerator` fakes in unit tests.

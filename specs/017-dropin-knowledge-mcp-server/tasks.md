---
description: "Task list for 017 drop-in knowledge MCP server"
---

# Tasks: Drop-In Knowledge MCP Server (`packages/knowledge-mcp`)

**Input**: `specs/017-dropin-knowledge-mcp-server/` (spec.md, plan.md)

**Required MAS Inputs**: `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md` (wins on conflict), `.specify/memory/language-policy.md`.

**Tests**: required. Deterministic only: corpus fixtures under `packages/knowledge-mcp/test/fixtures/`, in-process servers on `127.0.0.1` (`startTestServer`, `startFakeKnowledge`), a fixed clock and synthetic tokens built at runtime. No LiteLLM, OpenAI, AWS, Jira or GitHub call. The Docker build and the compose smoke are local evidence, not part of `pnpm verify`.

**Traceability**: every AC is cited (`// covers: AC-0X`, describe or test title `AC-0X` / `017/AC-0X`) in at least one test; `pnpm verify` runs `check-spec-traceability.mjs` for 014, 015, 016 and 017.

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T020, T021 | `packages/knowledge-mcp/test/server.e2e.ts`, `packages/knowledge-mcp/test/config-auth-audit.test.ts` |
| AC-02 | T030–T034 | `packages/knowledge-mcp/test/server.e2e.ts` (SDK client over Streamable HTTP), `packages/knowledge-mcp/test/tools.test.ts`, `packages/knowledge-mcp/test/knowledge.test.ts` |
| AC-03 | T022, T033 | `packages/knowledge-mcp/test/tools.test.ts`, `packages/knowledge-mcp/test/server.e2e.ts` |
| AC-04 | T040–T042 | `packages/knowledge-mcp/test/quarantine.test.ts`, `packages/knowledge-mcp/test/knowledge.test.ts`, `packages/knowledge-mcp/test/server.e2e.ts` |
| AC-05 | T023, T024 | `packages/knowledge-mcp/test/runtime.test.ts`, `packages/knowledge-mcp/test/config-auth-audit.test.ts` |
| AC-06 | T050–T052, T060–T068, T070–T074 | `packages/knowledge-mcp/test/dockerfile.test.ts`, `apps/api/src/modules/knowledge-mcp/knowledge-probe.spec.ts`, `knowledge-mcp.service.spec.ts`, `knowledge-mcp.controller.spec.ts`, `apps/api/test/knowledge-mcp.e2e.ts`, `apps/web/src/features/mcp-catalog/components/knowledge-servers.test.tsx`, `apps/web/e2e/mcp-tools.spec.ts`; docker build + smoke logs |

| SC | Evidence |
| --- | --- |
| SC-001 | `runtime.test.ts` (10 s timeout), `dockerfile.test.ts` (no NestJS), Slide 10 matrix in `plan.md` |
| SC-002 | `quarantine.test.ts` (100% of `fixtures/injection`), `knowledge.test.ts` (recall@3 ≥ 95% over 22 queries, 0 fabricated citations) |
| SC-003 | `docker build` (`agentlab-knowledge-mcp:017-local`) + `deploy/knowledge-mcp-smoke/docker-compose.smoke.yml` with the mock Support Agent (10 checks, exit 0) |

## Phase 1: Setup

- [x] T001 Merge 016 into local `main` with `--no-ff` (main not pushed); branch `017-dropin-knowledge-mcp-server` from it.
- [x] T002 Workspace `packages/knowledge-mcp` (private, ESM, `engines.node >= 26`); deps `@modelcontextprotocol/sdk` 1.32.2 (owner-approved), `zod` 4.6.7, `pino` 10.4.0; lockfile committed; `check-new-deps --base main`.
- [x] T003 Root scripts: `test` and `test:e2e:mcp` run the package suites; `verify` runs `check-spec-traceability --spec specs/017-...`.
- [x] T004 Gates: knip workspace entry, depcruise `knowledge-mcp-standalone` + `nobody-imports-knowledge-mcp`, eslint `envAllowFiles` (`src/config.ts` only), `check-env-example` scans the package, `check-compose-mas` checks the knowledge compose and Dockerfile (self-test +10 broken variants).

## Phase 2: Foundation

- [x] T010 `src/config.ts`: the six env vars (`PORT`, `CLIENT_ID`, `CORPUS_DIR`, `MCP_BEARER_TOKEN` ≥ 32 chars, `LOG_LEVEL`, `UPSTREAM_TIMEOUT_MS` ≤ 10 000); `.env.example` with placeholders only.
- [x] T011 `src/limits.ts` named limits; `src/errors.ts` envelope (`INVALID_INPUT`, `NOT_FOUND`, `UPSTREAM_TIMEOUT`, `INTERNAL_ERROR`).
- [x] T012 `src/tool-contract.ts` `defineKnowledgeTool` (strict input, 50-record cap, result byte cap) and `src/tools/registry.ts` (naming, duplicates).

## Phase 3: US1 drop-in server (P1)

- [x] T020 `src/server.ts`: `GET /healthz` (no corpus access), `POST /mcp` with Bearer (constant time), 401 + `WWW-Authenticate`, 405/415/413, `Origin` → 403, rate windows → 429. AC-01.
- [x] T021 `src/mcp-server.ts`: SDK `McpServer` + stateless `StreamableHTTPServerTransport` with JSON responses. AC-01, AC-02.
- [x] T022 Zod input schemas: `limit ≤ 50`, `sourceId`/`sectionId` patterns (no traversal), bounded `query`, opaque cursor. AC-03.
- [x] T023 `src/audit.ts` + `src/pii.ts`: one pino line per call `{ timestamp, clientId, actor, tool, ticketId, result, durationMs, recordCount }` and per auth rejection; RUT, email, phone, Bearer and secret masking; query never logged. AC-05.
- [x] T024 `src/tool-runtime.ts`: hard timeout, normalized failures, audit on every path. AC-05, SC-001.
- [x] T030 `src/corpus/loader.ts`: Markdown only, realpath inside `CORPUS_DIR`, symlinks skipped, file/size/depth caps. FR-005.
- [x] T031 `src/corpus/chunker.ts`: heading sections with stable `sectionId`s and version hashes.
- [x] T032 `src/corpus/search-index.ts`: BM25 with heading boost, accent folding, ES/EN stopwords.
- [x] T033 Core tools `knowledge_manual_search`, `knowledge_section_get`, `knowledge_source_list` (corpus summary, cursor beyond the end → `INVALID_INPUT`). AC-02, AC-03.
- [x] T034 `src/knowledge.ts`: verified citations (`sourceId#sectionId` must exist), recall fixture. AC-02, SC-002.

## Phase 4: US2 quarantine (P1)

- [x] T040 `src/corpus/quarantine.ts`: drop HTML comments and invisible/bidi characters; replace directive sentences (EN/ES patterns from the legacy sanitizer) with `[quarantined directive]`. AC-04.
- [x] T041 `untrustedReferenceData: true` on every result; per-section and corpus `quarantinedDirectives` counts. AC-04.
- [x] T042 Injection fixtures (100% quarantined) and clean-manual false-positive checks. SC-002.

## Phase 5: US3 isolation, container and catalog (P2)

- [x] T050 `Dockerfile`: multi-stage `node:26-alpine`, `pnpm@12.18.0` via npm, `pnpm deploy --prod`, uid/gid 10001, `EXPOSE 8080`, `HEALTHCHECK` on `/healthz`. AC-06, SC-003.
- [x] T051 `deploy/knowledge-mcp-smoke/docker-compose.smoke.yml` + `support-agent.mjs` (internal network, read-only corpus, random token never printed). SC-003.
- [x] T052 `deploy/docker-compose.knowledge-mcp.yml`: per-client project/container, external `agentlab_internal`, no ports, read-only root and corpus, `/tmp` tmpfs.
- [x] T060 Contracts `packages/contracts/src/knowledge-mcp/index.ts` (core tools, `clientId` pattern, seven checks, register/list schemas, view, message keys); audit keys `knowledge_mcp.server_registered`, `knowledge_mcp.corpus_reindexed`; three routes; `API_VERSION` 0.17.0.
- [x] T061 Prisma `knowledge-mcp.prisma` (`KnowledgeMcpServer`, unique `(customer_id, client_id)`, soft delete) + migration `20261215000000_knowledge_mcp_servers`; `PrismaService` delegate; `eslint/model-ownership.js`.
- [x] T062 CASL `servidores_mcp` (`ver`, `registrar`, `sincronizar`), `SUBJECT_BY_CATEGORY`, `permission-catalog.ts`, e2e `ALL_PERMISSIONS`.
- [x] T063 Env `KNOWLEDGE_MCP_ALLOWED_HOSTS` (deny by default, host or host:port) in `env.ts`, root `.env.example` and `deploy/docker-compose.mas.yml`; `env.spec.ts`.
- [x] T064 `knowledge-probe-run.service.ts` / `knowledge-probe.service.ts`: seven Slide 10 checks over native `fetch` (no redirects, 256 KiB cap, shared 10 s deadline). AC-06.
- [x] T065 `knowledge-mcp.service.ts`: register (customer, allowlist, vault `client_service_token` of the same customer, probe; 422 unless compliant; 409 `server_exists` on duplicates) and sync (always stores the snapshot). AC-06.
- [x] T066 `knowledge-mcp.controller.ts`: `@Can` + `@Audit` (`isTransactional: false`, sync `resultField: lastSyncStatus`, metadata `corpusVersion`). AC-06.
- [x] T067 API e2e `apps/api/test/knowledge-mcp.e2e.ts` against `startFakeKnowledge`: register 201 + audit, 422 non-compliant / host outside allowlist / foreign secret, sync ok + failed audit, tenant isolation. AC-06.
- [x] T068 OpenAPI + client regenerated; public-API snapshots for the three new barrels + `api-snapshots/JUSTIFICATION.md`.
- [x] T070 Web `features/mcp-catalog/api/knowledge-servers.ts` (list, register, sync, service tokens).
- [x] T071 `KnowledgeServersPanel`: type, Slide 10 and quarantine badges, corpus summary, failing checks, sync action (permission-gated).
- [x] T072 `KnowledgeServerForm`: RHF + contract zod schema, vault reference only, `knowledgeMcp.validation.*` problem keys.
- [x] T073 es-CL copy (`knowledgeMcp.*`, spec strings verbatim, `activity.events.knowledge_mcp.*`); component tests. AC-06.
- [x] T074 Playwright + axe `@critical` scenario in `apps/web/e2e/mcp-tools.spec.ts`. AC-06.

## Phase 6: Polish and verification

- [x] T080 Package `AGENTS.md` (es) and `README.md`.
- [x] T081 `plan.md` decisions Q17-00..Q17-17 and owner confirmations.
- [x] T082 `pnpm verify` under `nice -n 19 ionice -c3` (log `~/.cache/agentlab-017/verify-r1.log`), no regression against the 016 r2 baseline.
- [x] T083 `node scripts/check-gate-gaming.mjs --base main`, `node scripts/check-new-deps.mjs --base main`.
- [x] T084 Sanitized evidence `017-verify-r1.txt`; push `017-dropin-knowledge-mcp-server` (no PR, `main` not pushed).

## Phase 7: Review r1 remediation (CAMBIOS REQUERIDOS: A1, M1–M6, Lows)

- [x] T090 A1: strip hidden code points after NFKC, decode Unicode Tags, quarantine tag-encoded directives; unit + smoke fixtures. AC-04.
- [x] T091 M1: bearer before rate limit, separate windows, rejection logs capped per minute with a suppressed count; e2e. AC-01.
- [x] T092 M2: confusable skeleton for directive detection; remote images neutralized; tests. AC-04.
- [x] T093 M3: `KnowledgeSecretBindings` in the vault `SecretBindingRegistry`; unit + e2e revoke → 409. AC-06.
- [x] T094 M4: `bearer_required` also sends a random bearer; accept-any-token fake; real-server contract e2e. AC-06.
- [x] T095 M5: `agentlab_knowledge` network (`internal: true`); `check-compose-mas` rules and self-test variants.
- [x] T096 M6: `npm install -g pnpm@12.18.0` in `deploy/Dockerfile.api` and `Dockerfile.web`.
- [x] T097 Lows: B2 ticketId validation, B3 placeholder token refused, B4 deps in plan, B6 drained probe bodies, B11 HTTP timeouts.
- [x] T098 `pnpm verify` (log `~/.cache/agentlab-017/verify-r2.log`), gate-gaming, new-deps, image rebuild, smoke, `017-verify-r2.txt`, push.

## Dependencies

Phase 1 → Phase 2 → US1 (T020–T034) → US2 (T040–T042, reuses the loader and index) → US3 (T050–T074; the control plane needs the tool contract and the corpus summary from US1) → Phase 6.

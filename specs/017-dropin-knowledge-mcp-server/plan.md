# Implementation Plan: Drop-In Knowledge MCP Server (`packages/knowledge-mcp`)

**Branch**: `017-dropin-knowledge-mcp-server` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)
**Input**: `spec.md`, pre-plan review (Planificador Specs, 2026-12-10) and the owner decisions of 2026-12-11.

## Summary

A third deployable, `packages/knowledge-mcp`, serves one client's Markdown manuals and PRDs to the Plataformas
Support Agent over MCP Streamable HTTP. It follows the MAS Slide 9/10 contract (Node 26 + TypeScript,
`@modelcontextprotocol/sdk`, zod, pino; no NestJS): `GET /healthz` without a token, `POST /mcp` with a mandatory
Bearer, three read-only core tools, a 10 s hard timeout, at most 50 records per call, normalized errors and one
masked pino audit line per call. Documentation is untrusted: directive sentences are quarantined before indexing
and every result carries `untrustedReferenceData: true`. Retrieval is lexical BM25 with verified citations.

The AgentLab control plane (`apps/api` + `apps/web`) registers each client's server in the MCP catalog only
after an HTTP probe passes all seven Slide 10 checks, stores the corpus summary (version hash, document count,
quarantined count) and lets admins re-sync it. The bearer stays in the vault; AgentLab never imports the package.

## Owner decisions (2026-12-11)

1. `knowledge-mcp` is a separate third deployable with its own catalog entry (approved deviation from the two-app
   boundary; see Complexity Tracking).
2. SDK: only `@modelcontextprotocol/sdk` (1.32.2, pinned) inside the package. The API keeps `@nestjs/mcp` +
   `@modelcontextprotocol/server` from 014 and talks to knowledge servers with native `fetch` JSON-RPC.
3. Approved dependencies: `openai`, `@nestjs/event-emitter`, AWS SDK. 017 adds none of them (BM25 needs no
   embeddings; registration is synchronous; the bearer stays in the existing vault). `check-new-deps --base main`
   reports 7 new packages: the direct `@modelcontextprotocol/sdk` 1.32.2 plus its transitive runtime deps
   `@hono/node-server`, `hono`, `express-rate-limit`, `content-type`, `json-schema-typed` and
   `zod-to-json-schema` (review r1 B4). None reaches the api or web bundles (depcruise
   `nobody-imports-knowledge-mcp`).
4. `security-guidelines.md` wins on any conflict.
5. Most conservative option for every ambiguity, recorded below and in `tasks.md`.
6. Tests 100% deterministic: local fixtures, in-process fake servers on `127.0.0.1`, no LiteLLM, OpenAI, AWS, Jira
   or GitHub call.

## Technical Context

| Item | Value |
| --- | --- |
| Language/Version | TypeScript 6.0.3 strict (`exactOptionalPropertyTypes`), Node 26 LTS |
| Package deps | `@modelcontextprotocol/sdk` 1.32.2, `zod` 4.6.7, `pino` 10.4.0 (zod and pino already in the lockfile) |
| Control plane | NestJS 12 module `knowledge-mcp`, Prisma 7.10.1 model `KnowledgeMcpServer`, React feature panel in `mcp-catalog` |
| Storage | Corpus: read-only volume mounted at `CORPUS_DIR`; control plane: `knowledge_mcp_servers` table |
| Testing | Vitest 5.1.0 (unit + e2e), Playwright 1.65.1 + axe; docker build + compose smoke (local evidence) |
| Target | Linux container, Node 26 Alpine, non-root uid 10001, internal Docker network, no published ports |
| Performance | 10 s hard tool timeout; 256 KiB result cap; 64 KiB request body; corpus ≤ 5 000 files, ≤ 1 MiB each, depth ≤ 8 |
| Constraints | No NestJS in the package; no import from `apps/` or `packages/contracts` (depcruise); nobody imports the package |

## Constitution Check

| Gate | Status | Evidence |
| --- | --- | --- |
| I. Security (deny by default, secrets) | PASS | Bearer compared in constant time (SHA-256 digests); 401 + `WWW-Authenticate: Bearer`; `Origin` requests refused (403); bearer checked before any rate limit, separate windows (1 200 authenticated req/min, 60 auth failures/min → 429), rejection logs capped at 20/min plus a suppressed count; token ≥ 32 chars from env only; API side: `@Can` on every route, bearer only via vault `revealBound`, deny-by-default host allowlist. |
| II. Traceability | PASS | Runtime: one pino line per call and per auth rejection. Control plane: `knowledge_mcp.server_registered` and `knowledge_mcp.corpus_reindexed` via `@Audit` (failure rows on 422 / failed re-probe). |
| III. Explicit data models | PASS | `KnowledgeMcpServer` with unique `(customer_id, client_id)`, soft delete columns, explicit selects. |
| IV. Performance | PASS | In-memory BM25 built once at boot; probes share one 10 s deadline and cap bodies at 256 KiB. |
| V. Unit testing | PASS | Package: 105 unit + 10 e2e; API: 17 unit + 4 e2e; web: 6 component tests + 1 Playwright/axe. |
| VII. Error handling | PASS | MCP: `{ code, message, retryable }`; API: RFC 9457 problems with `knowledgeMcp.validation.*` keys. |
| VIII. Stack-constrained | PASS (deviation recorded) | Third deployable approved by the owner; libraries approved. |
| XI. Conventional Commits | PASS | Every commit checked with `.specify/scripts/bash/check-commit-msg.sh`. |
| B.1–B.5 MCP runtime | PASS | See Slide 10 matrix below. |
| B.6 write tools | N/A | All tools are read-only. |
| D Tenant isolation / zero raw secrets | PASS | One container per client (`CLIENT_ID`, own corpus, own token); control plane scoped by `customerId`; cross-tenant reads 404/403; bearer never stored outside the vault, never logged or returned. |
| E.1 golden template | PARTIAL (recorded) | Knowledge tools have no upstream, so `defineKnowledgeTool` (`src/tool-contract.ts`) mirrors `defineSecureMasMcpTool` (strict zod input, 50-record cap, normalized errors, timeout, audit) without `upstreamFetch`. The template is untouched. |
| E.5 no shadow tools | PASS | Registration lists the server's tools; non-`plataforma_recurso_accion` names fail `tool_names_valid`. |
| Migraciones seguras | PASS | Additive migration `20261215000000_knowledge_mcp_servers` (new table only); `lint-migrations` green. |

### Slide 10 matrix (package)

| Rule | Implementation | Test |
| --- | --- | --- |
| `POST /mcp` Bearer → 401 | `src/server.ts`, `src/auth.ts` | `server.e2e.ts` AC-01, `config-auth-audit.test.ts` |
| `GET /healthz` → 200 without touching the corpus | `src/server.ts` | `server.e2e.ts` AC-01 |
| `plataforma_recurso_accion` | `TOOL_NAME_PATTERN`, registry rejects duplicates | `tools.test.ts` |
| Zod validation, `INVALID_INPUT` | strict schemas per tool | `tools.test.ts`, `server.e2e.ts` AC-03 |
| Max 50 records | `MAX_RECORDS`, zod `max(50)` + output cap | `tools.test.ts`, smoke |
| 10 s timeout | `HARD_TIMEOUT_MS`, `UPSTREAM_TIMEOUT_MS` can only lower it | `runtime.test.ts` SC-001 |
| pino PII masking | `src/pii.ts` (RUT, email, Bearer, secret prefixes, phones) | `runtime.test.ts` AC-05 |
| Zero NestJS | depcruise `knowledge-mcp-standalone`, Dockerfile test | `dockerfile.test.ts` SC-001 |

## Decisions (ambiguities resolved before coding)

Each item is an implementer decision under the "most conservative option" rule and is open to owner confirmation.

| ID | Question (pre-plan) | Decision |
| --- | --- | --- |
| Q17-00 | Package path (`apps/` in the brief vs `packages/` in the spec) | `packages/knowledge-mcp` (spec FR-001/FR-008, already covered by the workspace glob). |
| Q17-01 | Third deployable | Approved by the owner. Wired into `pnpm test`, `test:e2e:mcp`, typecheck, knip, depcruise, eslint, `check-env-example`, `check-compose-mas` (new knowledge compose + Dockerfile checks with 10 broken variants). |
| Q17-02 | SDK and transport | `@modelcontextprotocol/sdk` 1.32.2, `StreamableHTTPServerTransport` in stateless mode with JSON responses (no sessions, no SSE stream); `tools/list` works without a session. |
| Q17-03 | Golden wrapper | Not copied: `defineKnowledgeTool` mirrors it for upstream-less tools and adds `recordCount`, phone masking and `NOT_FOUND`. Template unchanged (no re-versioning). |
| Q17-04 | Catalog representation | New `knowledge_mcp_servers` table owned by the new `knowledge-mcp` API module; no `McpToolRecord` rows (their `repositoryId` is NOT NULL and the scanner path regex does not fit), no `productId` column, no delete endpoint in 017. The tool names are stored on the server row. Corpus comes from a read-only volume. |
| Q17-05 | Corpus summary and "reindex" | Exactly two HTTP routes. `knowledge_source_list` returns a `corpus` summary (`corpusVersionHash`, `documentCount`, `quarantinedDirectivesCount`) besides the page. "Reindex" in the control plane = re-probe and refresh the summary (`POST /{id}/sync`); the server indexes once at boot, a corpus change means a container restart. |
| Q17-06 | Retrieval | Lexical BM25 with heading boost, accent folding and a small ES/EN stopword list; no embeddings (no vector infra; `openai` stays unused). Recall ≥ 95% on `test/fixtures/recall.json` (22 queries), zero fabricated citations. |
| Q17-07 | Unknown source/section | New `NOT_FOUND` code (`retryable: false`). `sectionId` format `s000-slug`. `UPSTREAM_TIMEOUT` is the only retryable code. A list cursor past the end is `INVALID_INPUT` (`cursor`). |
| Q17-08 | Quarantine semantics | Sentence-level: only the directive sentence becomes `[quarantined directive]`, HTML comments and hidden code points are dropped after NFKC (`\p{Cf}`, private use, unassigned, variation selectors, U+034F, Hangul fillers, Mongolian vowel separator); Unicode Tag runs are decoded first and a run that reads as a directive becomes the marker; detection also runs on a Cyrillic/Greek confusable skeleton (returned text is never rewritten); remote Markdown/HTML images become `[imagen externa omitida]` (review r1 A1, M2); the rest stays retrievable; `untrustedReferenceData: true` on every result plus a per-section `quarantinedDirectives` count. No owner-review queue in 017. |
| Q17-09 | Rate limit / Origin / token | Implemented in the package (defense in depth): requests with `Origin` → 403; the bearer is verified first, so unauthenticated traffic only consumes the failure window (60/min → 429 + `Retry-After`) and can never exhaust the authenticated window (1 200/min); `mcp_auth_rejected` lines capped at 20/min with an `mcp_auth_rejected_suppressed` count (review r1 M1). HTTP request/headers/keep-alive timeouts set explicitly (B11). One static token per container (no rotation list; rotation = redeploy with a new vault value). |
| Q17-10 | Targets and file types | Markdown only (`.md`); bounds in `src/limits.ts`; symlinks and paths outside `CORPUS_DIR` skipped (realpath check). No p95 target beyond the 10 s timeout; owner may set one. |
| Q17-11 | Audit actor | Optional `X-Actor-Id` header (masked; defaults to `service:bearer`); `ticketId` optional and masked; the query text is never logged. |
| Q17-12 | Probe transport (API → server) | Native `fetch`, `redirect: "error"`, one shared `AbortSignal.timeout(10_000)` per run, JSON bodies capped at 256 KiB. Seven checks: `healthz_ok`, `client_id_match`, `bearer_required` (`tools/list` with no bearer AND with a random bearer must both be 401, bodies drained; review r1 M4, B6), `tools_listed`, `tool_names_valid`, `limit_enforced` (`limit: 200` must be `INVALID_INPUT`), `corpus_listed` (paged list ≤ 100 pages × 50, hash recomputed and compared). |
| Q17-13 | When to store | Register stores the server only when all seven checks pass (otherwise 422 + failure audit row). Sync always stores the latest snapshot; a failed re-probe flips the row to `non_compliant` / `failed` with an error code (`contract_failed`, `host_not_allowed`, `secret_unavailable`, `unreachable`, `timeout`, `bad_response`). |
| Q17-14 | Bearer and SSRF | Bearer is a vault `client_service_token` of the same customer with `allowedHost` null (the vault host binding requires https and the server lives on internal http). SSRF guard: `KNOWLEDGE_MCP_ALLOWED_HOSTS` (host or host:port list, empty = deny all), checked on register and on every sync; base URL must be an origin (no path, credentials, query). The bearer secret is bound: `KnowledgeSecretBindings` registers with the vault `SecretBindingRegistry` (016 M5 pattern), so revoking a secret that a live server uses returns 409 under the vault row lock (review r1 M3). |
| Q17-15 | Compose | `deploy/docker-compose.knowledge-mcp.yml`, one project per client (`KNOWLEDGE_CLIENT_ID` required, `container_name` per client), joins only the external `agentlab_knowledge` network (declared in `docker-compose.mas.yml` as `knowledge`, `internal: true`, joined by api for the probe, the knowledge containers and the Support Agent; web never joins it; review r1 M5), never `agentlab_internal`; no ports, read-only root + corpus, `/tmp` tmpfs. Egress lock-down (security group / network policy) is a deploy concern for Plataformas. |
| Q17-16 | Permissions | New CASL category `servidores_mcp` (`ver`, `registrar`, `sincronizar`) mapped to `KnowledgeMcpServer`. |
| Q17-17 | Audit metadata | `hash` is a forbidden metadata key in `AuditService`, so the spec's `corpusVersionHash` is recorded as `corpusVersion` (same value). The sync row also records `lastErrorCode`; `result` follows `lastSyncStatus` (`failed` → `failure`). |

## Project Structure

```text
packages/knowledge-mcp/
├── Dockerfile, .env.example, AGENTS.md, README.md
├── (smoke lives in deploy/knowledge-mcp-smoke/: docker-compose.smoke.yml, support-agent.mjs)
├── src/ (main, app, server, auth, audit, pii, config, limits, errors, tool-contract, tool-runtime,
│        mcp-server, knowledge, corpus/{loader,chunker,quarantine,search-index,text},
│        tools/{registry,core/*,custom/index})
└── test/ (unit, server.e2e.ts, fixtures/{corpus,injection,recall.json})
packages/contracts/src/knowledge-mcp/index.ts      # schemas, checks, view, message keys
apps/api/prisma/schema/knowledge-mcp.prisma        # KnowledgeMcpServer
apps/api/src/modules/knowledge-mcp/                # controller, service, repository, probe (+run), permissions
apps/api/test/knowledge-mcp.e2e.ts, test/support/knowledge-doubles.e2e.ts
apps/web/src/features/mcp-catalog/{api/knowledge-servers.ts, components/knowledge-*.tsx}
deploy/docker-compose.knowledge-mcp.yml
```

## Endpoints

| Method | Path | Permission | Audit |
| --- | --- | --- | --- |
| GET | `/api/v1/knowledge-mcp-servers` | `servidores_mcp:ver` | — |
| POST | `/api/v1/knowledge-mcp-servers` | `servidores_mcp:registrar` | `knowledge_mcp.server_registered` |
| POST | `/api/v1/knowledge-mcp-servers/{id}/sync` | `servidores_mcp:sincronizar` | `knowledge_mcp.corpus_reindexed` |

`API_VERSION` 0.17.0; `apps/api/openapi.json` and `packages/contracts/src/client.ts` regenerated.

## Language Strings & User-Facing Copy (es-CL)

The three spec strings are used verbatim (`mcpCatalog.type.knowledge`, `mcpCatalog.compliance.slide10`,
`knowledgeMcp.quarantine.active`). Added: `knowledgeMcp.*` (fields, checks, sync, validation messages) and
`activity.events.knowledge_mcp.{server_registered,corpus_reindexed}`. MCP tool descriptions are LLM-facing English
technical text; error messages are English technical (language policy).

## Owner confirmations needed

1. Third deployable path `packages/knowledge-mcp` (spec) instead of `apps/` (brief).
2. Lexical BM25 only (no embeddings, `openai` unused).
3. Sentence-level quarantine without an owner-review queue.
4. `NOT_FOUND` error code beyond the golden wrapper union.
5. Bearer as `client_service_token` with no vault host binding + `KNOWLEDGE_MCP_ALLOWED_HOSTS` allowlist.
6. Register only when all seven checks pass; no delete endpoint and no `McpToolRecord` rows in 017.
7. Egress lock-down of knowledge containers (security group) by Plataformas.
8. `node:26-alpine` no longer ships corepack: `deploy/Dockerfile.api`, `Dockerfile.web` and the knowledge
   Dockerfile all install `pnpm@12.18.0` with `npm install -g` (review r1 M6 fixed the 016 files in 017).

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Third deployable outside `apps/api` / `apps/web` | Slide 9 requires a standalone Node MCP server per client without NestJS | Hosting it inside the API would mix tenants in one process and pull NestJS into the MCP runtime |
| Package-local tool contract instead of the golden wrapper | Knowledge tools have no upstream fetch | Changing the template would re-version every generated client tool |

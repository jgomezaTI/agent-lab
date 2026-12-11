# Research: 015 MCP Tool Factory and PR Governance

## R1 Background execution
- **Decision**: `@nestjs/event-emitter` 12.0.2, in-process, status persisted per step, boot recovery sweep (`queued|generating` -> `failed`, `interrupted`).
- **Rationale**: security-guidelines default for fire-and-forget async; approved by the product owner; no Redis.
- **Alternatives**: BullMQ/pg-boss (not approved), synchronous request (LLM latency exceeds request budget).

## R2 LLM client
- **Decision**: `openai` 7.55.0 with `baseURL` = LiteLLM proxy; JSON output validated by Zod; key from the customer's `litellm_api_key` vault secret.
- **Rationale**: approved-libraries row "SDK oficial del proveedor"; satisfies `mas/no-direct-llm-fetch`; zero transitive dependencies.
- **Alternatives**: Vercel AI SDK (more packages), raw `fetch` (lint error).

## R3 Import extraction (anti-slopsquatting)
- **Decision**: `typescript` parse-only `createSourceFile` walk (static imports, re-exports, `import()`, `require()`, `import x = require()`).
- **Rationale**: AC-08 asks for an AST import extractor; regex misses re-exports and template specifiers.

## R4 Type verification without executing code
- **Decision**: in-process `ts.createProgram` over the cloned repo (`noEmit`, strict, `moduleResolution: bundler`, `paths` for `zod`/`pino` resolved from `apps/api` dependencies, `skipLibCheck`). Only the generated tool is a root; the wrapper is pulled in by import.
- **Rationale**: SC-001 `tsc --noEmit` evidence without spawning client tooling or running generated tests.

## R5 Git workspace
- **Decision**: system `git` via `execFile` (no shell), 014 `cloneArgs`/`gitEnvironment` (hooks off, no redirects, scrubbed env, origin-scoped credential header), temp dir removed in `finally`, 60 s timeouts. Patches applied with `git apply --check` then `git apply` from a file outside the work tree.
- **Rationale**: git owns diff parsing (`--numstat`, `--name-status`), avoiding a hand-written patch parser.

## R6 GitHub hosting
- **Decision**: native `fetch` to `GITHUB_API_BASE_URL` (default `https://api.github.com`), `POST /repos/{owner}/{repo}/pulls` with `draft: true`, `GET /repos/{owner}/{repo}/pulls?head=owner:branch&state=open` before create, `AbortSignal.timeout(15_000)`.
- **Rationale**: no unapproved SDK; idempotent retries.

## R7 Protected-branch invariant
- **Decision**: pure `assertPushAllowed()` in `@agentlab/contracts/pr-governance`, called by the service (audited) and by the Git adapter (defense in depth). Push refspec fixed to `HEAD:refs/heads/<feature>`.

## R8 Secret scanning
- **Decision**: extend 014 `SECRET_PATTERNS` (GitHub PAT, fine-grained PAT, AWS key id, `sk-` keys, private keys) with Bearer literals, inline password assignments and a Shannon-entropy rule (>= 32 chars, >= 4.0 bits/char) for quoted literals; applied to generated files, patch added lines, prompts and PR bodies.

## R9 Traceability
- **Decision**: `// covers: AC-0X` plus `015/AC-0X` describe names in per-feature specs; verify runs the traceability check for 014 and 015.

## R10 Legacy cutover
- **Decision**: verify/create local tag `legacy-python-v1` on the commit before removal; delete `backend/`, `frontend/`, root Python tooling and Python-only tests/deploy files; clean ignore entries; re-run `pnpm verify`.

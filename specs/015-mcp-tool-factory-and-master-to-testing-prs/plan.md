# Implementation Plan: MCP Tool Factory and Master-to-Testing PR Governance

**Branch**: `015-mcp-tool-factory-and-master-to-testing-prs` | **Date**: 2026-12-11 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/015-mcp-tool-factory-and-master-to-testing-prs/spec.md`

## Summary

Add the MCP-first generation engine (`mcp-factory`) and the Git/PR governance workflow (`pr-governance`) on top of the 014 foundation. A user submits a change request in one of two modes (`mcp_custom_tool` primary, `product_repo_change` secondary). The API answers `202` and an in-process worker (`@nestjs/event-emitter`) asks LiteLLM (official `openai` SDK pointed at the LiteLLM base URL, per-customer `litellm_api_key` vault secret) for the files or patch, applies the output to an ephemeral shallow clone of the repository's `productionBranch` (`master`), and runs a deterministic gate pipeline that extends 014's `contractChecks()` (one implementation, no fork): diff scope (`allowedPaths`/`forbiddenPaths`, forbidden wins), MAS MCP contract (Golden Secure Template), SCA import allowlist via a TypeScript AST, SAST, secret scan (regex + entropy) and an in-process TypeScript type check. Nothing is pushed during generation. A different user with `mcp_factory:aprobar` approves or rejects (mandatory reason, immutable `ApprovalDecision`). `POST /change-proposals/:id/publish` re-runs every gate on the exact tree to be pushed, creates `feature/agentlab-<slug>-<id8>` from `master` HEAD, pushes only that ref (protected-branch guard in the service and in the Git adapter), opens a draft PR with `base = integrationBranch` (`testing`), and upserts the `McpToolRecord` with `lifecycleStatus = 'pr_open'`, `prUrl`, `featureBranch`, compliance flags and `templateVersion`. The SPA gets the `mcp-factory` studio and the `pr-governance` queue in `es-CL`. The legacy Python prototype is retired in the last, separate commit after `pnpm verify` is green (tag `legacy-python-v1`).

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA)

**Language/Version**: TypeScript 6.0.3 strict, Node.js 26 Active LTS, pnpm 12.18.0 (unchanged from 014).

**Primary Dependencies**: 014 stack (NestJS 12.5, Prisma 7.10.1, `@casl/ability` 7.1.3 + `@casl/prisma`, `nestjs-pino`, `zod` 4.6.7, React 19, TanStack Router/Query, react-hook-form). New, approved by the product owner on 2026-12-10 and present in the approved-libraries file categories: `@nestjs/event-emitter` 12.0.2 (security-guidelines default for fire-and-forget async; MIT; 35 days old) and `openai` 7.55.0 ("SDK oficial del proveedor" row of approved-libraries, LiteLLM is OpenAI-compatible; Apache-2.0; 31 days old; zero runtime dependencies). `typescript` 6.0.3 moves from devDependency to dependency of `apps/api` (parse-only AST + in-process type check of generated tools; already in the lockfile, so `check-new-deps` sees no new package). No Octokit: GitHub REST through native `fetch` with `AbortSignal.timeout`. AWS SDK approval is not used by 015 (016 scope).

**Storage**: PostgreSQL; new schema files `apps/api/prisma/schema/{mcp-factory,pr-governance}.prisma`; additive migration `20261212000000_mcp_factory_pr_governance` (new tables, `mcp_tool_records.feature_branch` nullable column, append-only trigger on `approval_decisions`).

**Testing**: Vitest unit tests per guard/service/policy; Supertest e2e against real Postgres with real `git` on local bare fixture repositories where `master` and `testing` point to different commits; deterministic `FakeLlm` (scenario map) and `InMemoryGitHosting` doubles; Playwright + axe per user story with the API mocked (`e2e/api-mock.ts`), US1 tagged `@critical`. No test talks to GitHub, LiteLLM, Jira or AWS.

**Target Platform**: Linux containers (unchanged).

**Project Type**: pnpm monorepo (`apps/api`, `apps/web`, `packages/contracts`, `packages/ui`).

**Performance Goals**: list endpoints p95 < 300 ms (explicit `select`, `diff_text` excluded from list selects, indexes on `customer_id, deleted_at, status, created_at`); generation bounded by LLM timeout 60 s + clone timeout 60 s; publish bounded by clone + push 60 s each + GitHub 15 s.

**Constraints**: no network or IO inside DB transactions; env only through `apps/api/src/config`; Prisma only in `*.repository.ts`; thin controllers; no module state; 300 lines/file, 60 lines/function, <= 3 params; no lint suppression comment added anywhere (`check-gate-gaming`); no generated code is ever executed by the API host.

**Scale/Scope**: tens of proposals per customer per week; diffs <= 512 KiB.

## Constitution Check

*GATE: passed before Phase 0 research; re-checked after Phase 1 design.*

| Gate | Status | Evidence |
| --- | --- | --- |
| I. Security (deny by default, secrets) | PASS | Every endpoint `@Can()`; tenant via `accessibleBy()`; PAT and LiteLLM key only from the vault, only in child env / `Authorization` header, never argv, logs, prompts, diffs, PR bodies or responses; prompt, diff and PR body secret-scanned. |
| II. Traceability | PASS | 10 spec audit keys registered; mutations `@Audit`; worker events written by `AuditService` with actor `system:mcp-factory` and the request `correlationId`. |
| III. Explicit data models | PASS | `ChangeProposal`, `GeneratedFileArtifact`, `ApprovalDecision` with indexes, partial unique index, soft delete on proposals, DB trigger on decisions. |
| IV. Performance | PASS | Async generation (202), explicit selects, bounded diffs and timeouts. |
| V. Unit testing | PASS | One spec per guard/service/policy; table-driven contract and security cases. |
| VII. Error handling | PASS | RFC 9457 for every failure; gate findings returned as `errors[]` with stable rule codes. |
| VIII. Stack-constrained | PASS | `nestjs-react` only; approved libraries only (see Technical Context). |
| XI. Conventional Commits | PASS | Every commit checked with `.specify/scripts/bash/check-commit-msg.sh`; generated commits `feat(tools): add <tool>` / `fix(<product>): <summary>`. |
| Modularidad estricta | PASS | Two new modules with barrels; `pr-governance` depends on the `mcp-factory` barrel, never the reverse (madge clean); model ownership updated. |
| Migraciones seguras | PASS | Additive only (new tables + nullable column); `lint-migrations` and `upgrade-on-data` unchanged and green. |
| Soft delete | PASS | `change_proposals.deleted_at/deleted_by`; artifacts and decisions are append-only. |
| A/B Generated MCP contract | PASS | Golden Secure Template required (`tools/secure-tool-wrapper.ts` in the target repo), naming regex, Zod, `max(50)`, `<= 10 s`, PII-masked audit, write tier `BaseWriteFieldsSchema` + `dryRun` branch. |
| C Branch invariant | PASS | Base = `productionBranch` HEAD only; push refspec restricted to `HEAD:refs/heads/feature/agentlab-*`; PR `base = integrationBranch`; draft PRs; never merge. |
| D Tenant isolation / zero raw secrets | PASS | `customerId` on every row; vault-only credentials. |
| E.1–E.5 Salt Security + Golden Template | PASS | Gate pipeline in the loop and again before push; PR body Security & Risk Summary; catalog upsert at PR open (no shadow tools). |
| E.6 Same gates in repository CI | DEFERRED (tracked) | Client repo CI is owned by each client repository; 015 FRs do not require shipping CI. The gates are pure functions with stable rule codes so a follow-up can package them as a CLI. See Complexity Tracking. |
| Language policy | PASS | Artifacts in English; es-CL copy listed verbatim below. |

## Decisions on open questions (conservative defaults)

| Id | Decision |
| --- | --- |
| Q15-01 | The target MCP repo MUST already contain the golden wrapper at `tools/secure-tool-wrapper.ts`; AgentLab never copies or edits it (missing => `generation_failed`, `errorCode = golden_wrapper_missing`). Generated tools import `../secure-tool-wrapper`. `templateVersion` is the contracts constant `GOLDEN_TEMPLATE_VERSION = "mas-secure-tool@1.0.0"`, stamped into the catalog. |
| Q15-02 | `@nestjs/event-emitter` in-process worker; status persisted on every step; on boot a recovery sweep marks `queued`/`generating` proposals `failed` (`errorCode = interrupted`). No automatic LLM retry. |
| Q15-03 | `openai` SDK with `baseURL = AGENTLAB_LLM_BASE_URL`, `model = AGENTLAB_LLM_MODEL`; API key = newest active `litellm_api_key` secret of the proposal's customer whose `allowedHost` matches the LiteLLM host (missing => `llm_secret_unavailable`). Timeout 60 s, `max_tokens` 8,000, `temperature` 0, JSON output validated by Zod. |
| Q15-04 | The API never executes generated code. Verification = in-process TypeScript type check (`noEmit`, strict) of the generated tool against the cloned repo (wrapper) with `zod`/`pino` types pinned from the API's own `node_modules`; missing toolchain fails closed (`VERIFY-002`). The co-located test is parsed and import-checked, then executed by the client repository CI after the PR. `php -l` is not run (no PHP toolchain in the API image); product patches get the static diff guard and are reported as `syntaxCheck = skipped_no_toolchain`. |
| Q15-05 | Approval is required for every proposal (all risk tiers) before publish; requester != approver (four-eyes, `403 four_eyes`). `write_high_risk` uses the same `mcp_factory:aprobar`. |
| Q15-06 | Without `mcp_factory:publicar` => `403` (CASL). With it but proposal not `approved` => `409 approval_required`. |
| Q15-07 | One category `mcp_factory` with `ver`, `crear`, `aprobar`, `publicar`; subject `ChangeProposal`. No `pr_governance` category. |
| Q15-08 | No GitHub sync endpoint in 015. Catalog `pr_open -> testing -> approved -> production` stays a human action through 014's `PATCH /mcp-tools/:id/status`. |
| Q15-09 | Worker actor id `system:mcp-factory`; spec result `error` is stored as `failure` (catalog enum). The spec metadata key `secretFindingsCount` is stored as `credentialFindingsCount` because `AuditService` rejects metadata keys containing `secret`. |
| Q15-10 | The agent never creates live branches or PRs. SC-003 live verification is an operational step for a human with a real PAT (quickstart.md). |
| Q15-11 | Cutover removes `backend/`, `frontend/`, root Python tooling and Python-only deploy/test files, in its own commit, after `pnpm verify` is green; tag `legacy-python-v1` is verified/created locally first. |
| Q15-12 | Generated tools allowlist `@modelcontextprotocol/sdk` (product-owner decision: single MCP SDK). |
| Q15-13 | See E.6 above (deferred, tracked). |
| Q15-14 | `product_repo_change`: empty `allowedPaths` => blocked (`SCOPE-007`); only additions/modifications (no deletions, renames, binaries, symlinks, mode changes); max 20 files, 1,000 changed lines, 512 KiB diff; added lines scanned for credentials, destructive SQL and shell execution. |
| Q15-15 | es-CL copy completed below. |
| Q15-16 | Background-job mechanism (constitution: BullMQ or pg-boss still undecided): the stale-row sweep is one in-process `setInterval` (5 min, `unref()`, cleared in `onModuleDestroy`) in `GenerationRunner`, next to the existing `@nestjs/event-emitter` worker. It only fails in-flight rows untouched for 15 min and never a job this instance runs, so several instances are safe. It carries no queue or payload: when a queue is approved, the sweep moves into it. `mas/no-timer-scheduling` reports a warning here on purpose. |
| Q15-16 | Risk tier chosen by the requester; the guard reads the tier declared in the generated tool and rejects a mismatch (`MCP-008`). One live proposal per `(repositoryId, toolName)` (`409 proposal_exists`). |
| Q15-17 | Prompt <= 4,000 chars, rejected at intake if it contains a credential, PII-masked before persist; `diff_text` <= 512 KiB; no purge job in 015 (soft delete only). |
| Q15-18 | Per-feature test files; describe names prefixed `015/AC-0X`; `pnpm verify` runs `check-spec-traceability.mjs` for 014 and 015. |
| Q15-19 | `mcp_custom_tool` may only touch `tools/custom/<toolName>.ts` and `tools/custom/<toolName>.(spec|test).ts`; barrel edits are out of scope (`SCOPE-001`). |

## Project Structure

### Documentation (this feature)

```text
specs/015-mcp-tool-factory-and-master-to-testing-prs/
├── spec.md
├── plan.md            # this file
├── research.md        # Phase 0
├── data-model.md      # Phase 1
├── quickstart.md      # Phase 1 (incl. live verification runbook)
├── contracts/
│   ├── rest-api.md
│   └── permissions.md
└── tasks.md           # speckit-tasks
```

### Source Code (repository root)

```text
packages/contracts/src/mcp-factory/index.ts     modes, statuses, rule codes, create/list schemas, views
packages/contracts/src/pr-governance/index.ts   decision schema, branch invariant helpers, publish view
packages/contracts/src/audit/index.ts           + 10 audit keys
apps/api/prisma/schema/{mcp-factory,pr-governance}.prisma
apps/api/prisma/migrations/20261212000000_mcp_factory_pr_governance/migration.sql
apps/api/src/modules/mcp-factory/
  mcp-factory.{module,controller,service,repository,permissions}.ts, index.ts
  {llm.token,litellm.service,generation-prompt.service,generation.service}.ts
  {gates.token,gate-pipeline.service,diff-scope.guard,mcp-contract.guard,dependency-allowlist.guard,content-scan.guard}.ts
  ts-verifier.service.ts
  {git-workspace.token,git-workspace.service,git-changes.service}.ts   (flat: mas/module-layout)
apps/api/src/modules/pr-governance/
  pr-governance.{module,controller,service,repository}.ts, index.ts
  {pr-governance.token,github-hosting.service,pr-body.service}.ts   (namer + hosting port in the token file)
apps/api/src/modules/mcp-catalog/  + registerFromProposal(), feature_branch
apps/api/src/modules/repo-scanner/ + exported sastFindings()/secretFindings() reused by contractChecks()
apps/api/src/modules/vault/        + revealProviderSecret()
apps/api/test/{mcp-factory,pr-governance}.e2e.ts + support/{factory-fixtures,factory-doubles,factory-app}.e2e.ts
apps/web/src/features/mcp-factory/   studio, proposal detail, contract checklist, diff viewer
apps/web/src/features/pr-governance/ queue, decision dialog, provenance, publish
apps/web/e2e/mcp-factory.spec.ts   (both pages; routes /mcp-factory and /approvals)
```

**Structure Decision**: one Nest module + one web feature + one contracts folder per domain, same as 014. The Git workspace port lives in `mcp-factory` (generation needs it first) and is consumed by `pr-governance` through the barrel, which keeps the dependency one-way.

## Phase 0: Research

See [research.md](./research.md) (R1–R10).

## Phase 1: Design

- Data model: [data-model.md](./data-model.md).
- REST contract: [contracts/rest-api.md](./contracts/rest-api.md); permissions: [contracts/permissions.md](./contracts/permissions.md).
- Runbook and live verification: [quickstart.md](./quickstart.md).

### Gate pipeline (single implementation)

1. `diff-scope.guard` (both modes) on `git diff --cached --name-status --numstat --no-renames` of the workspace.
2. `mcp-contract.guard` (`mcp_custom_tool`): 014 `contractChecks()` + name/tier/write-field rules.
3. `dependency-allowlist.guard`: TypeScript AST (`ts.createSourceFile`, parse only) over `import`, `export ... from`, `import()`, `require()`; relative specifiers must resolve to a repo or generated file; manifests/lockfiles in the change set are violations.
4. `content-scan.guard`: 014 `sastFindings()`/`secretFindings()` (extended with Bearer, inline password and entropy rules) for TS files; credential, destructive SQL and shell-execution rules for added lines of product patches.
5. `ts-verifier` (`mcp_custom_tool`): in-process type check.

The report (`contractReportJson`) lists findings `{ rule, category, path }`; categories map to audit keys: `scope` -> `mcp_factory.diff_scope_blocked`, `contract`/`verify` -> `mcp_factory.contract_guard_failed`, `sca`/`sast`/`secret` -> `mcp_factory.security_gate_failed`.

### Branch invariant

- Workspace = `git clone --depth 1 --single-branch --no-tags --branch <productionBranch>` (014 `cloneArgs` flags: hooks off, no ext protocol, no redirects; env from `gitEnvironment`).
- `baseCommitSha = git rev-parse HEAD` of that clone (== `master` HEAD).
- Branch name `feature/agentlab-<slug>-<id8>` (`^feature/agentlab-[a-z0-9-]{1,60}-[a-f0-9]{8}$`).
- `assertPushAllowed(branch, repo)` (contracts `pr-governance`) rejects `productionBranch`, `integrationBranch`, `master|main|testing|production|develop` (case-insensitive, with or without `refs/heads/`), refspec characters (`:`, `+`, `*`, spaces), and anything not matching the feature pattern. The Git adapter re-checks before `git push origin HEAD:refs/heads/<branch>` (no `--force`, `--no-verify`).
- PR: `head = <branch>`, `base = integrationBranch`, `draft = true`; idempotent lookup by `head` before create.

### Language Strings & User-Facing Copy (es-CL)

| Key | Literal |
| --- | --- |
| `nav.mcpFactory` | "Fábrica MCP" |
| `nav.prGovernance` | "Aprobaciones y PR" |
| `factory.title` | "Fábrica MCP" |
| `factory.mode.mcpTool` | "Crear herramienta MCP" |
| `factory.mode.productChange` | "Cambio en repo de producto" |
| `factory.branchPolicy` | "Rama feature creada desde master → Pull Request hacia testing (QA manual en demo.*)." |
| `factory.actions.generate` | "Generar propuesta" |
| `factory.contract.passed` | "Contrato MCP MAS verificado" |
| `factory.contract.failed` | "Incumple contrato MCP MAS" |
| `factory.fields.prompt` | "Describe el cambio" |
| `factory.fields.toolName` | "Nombre de la herramienta" |
| `factory.fields.riskTier` | "Nivel de riesgo" |
| `factory.fields.repository` | "Repositorio" |
| `factory.list.title` | "Propuestas" |
| `factory.list.empty` | "Aún no hay propuestas." |
| `factory.detail.diff` | "Diff propuesto" |
| `factory.detail.findings` | "Hallazgos de los controles" |
| `factory.detail.noFindings` | "Sin hallazgos." |
| `factory.status.*` | "En cola", "Generando", "Generada", "Bloqueada por controles", "Pendiente de aprobación", "Aprobada", "Rechazada", "Publicando", "PR abierto", "Falló" |
| `factory.risk.*` | "Solo lectura", "Escritura reversible", "Escritura de alto riesgo" |
| `prGovernance.title` | "Aprobaciones y PR" |
| `prGovernance.actions.approve` | "Aprobar propuesta" |
| `prGovernance.actions.reject` | "Rechazar propuesta" |
| `prGovernance.actions.openPr` | "Abrir PR hacia testing" |
| `prGovernance.fields.reason` | "Motivo" |
| `prGovernance.validation.reasonRequired` | "Indica el motivo de la decisión." |
| `prGovernance.provenance` | "{{base}} → {{feature}} → PR hacia {{target}}" |
| `prGovernance.viewPr` | "Ver PR en GitHub" |
| `prGovernance.empty` | "No hay propuestas por revisar." |
| `activity.events.mcp_factory.*`, `activity.events.pr_governance.*` | one label per audit key (es-CL), e.g. "Propuesta creada", "PR abierto hacia testing", "Push a rama protegida bloqueado" |

## Complexity Tracking

| Violation | Severity | Why Needed | Simpler / Compliant Alternative Rejected Because |
| --- | --- | --- | --- |
| E.6 gates in client repo CI deferred | MEDIUM (tracked as follow-up T070) | No 015 FR or AC requires shipping CI into client repos; doing so would widen the diff scope beyond `tools/custom/` | Shipping a workflow inside every generated PR breaks Q15-19 (only the tool and its test may change) |
| Audit metadata `credentialFindingsCount` instead of `secretFindingsCount` | LOW | `AuditService` rejects metadata keys matching `secret` (014 hardening) | Weakening the audit key filter would reopen a 014 finding |
| `audit-rules.js` first-segment pattern accepts `_` | LOW | Spec keys `mcp_factory.*` / `pr_governance.*` have an underscore in the first segment | Renaming the spec keys would break spec fidelity; the rule still requires the key to exist in the catalog |
| Generated unit tests not executed by the API | LOW | Executing LLM-written code on the API host is the top risk (pre-plan R1) | A sandbox runner is not in the approved stack; client CI runs the test |

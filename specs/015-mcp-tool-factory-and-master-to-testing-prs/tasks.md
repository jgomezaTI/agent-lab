---
description: "Task list for 015 MCP tool factory and master-to-testing PR governance"
---

# Tasks: MCP Tool Factory and Master-to-Testing PR Governance

**Input**: `specs/015-mcp-tool-factory-and-master-to-testing-prs/` (spec.md, plan.md, research.md, data-model.md, contracts/, quickstart.md)

**Required MAS Inputs**: `.specify/memory/constitution.md` (Sec. E), `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md`, `.specify/memory/language-policy.md`, `templates/mcp-mas-secure-tool/{SECURE_GENERATION_POLICY.md,secure-tool-wrapper.ts}`.

**Tests**: required (constitution V, Real Tests and Hard Gates). Deterministic only: local git fixtures, `FakeLlm`, `InMemoryGitHosting`; no network.

**Traceability**: every AC is cited (`// covers: AC-0X`, describe `015/AC-0X`) in at least one test; `pnpm verify` runs `check-spec-traceability.mjs` for 014 and 015.

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T020–T024, T030–T034, T040 | `apps/api/src/modules/mcp-factory/gates.spec.ts`, `apps/api/src/modules/mcp-factory/ts-verifier.spec.ts`, `apps/api/test/mcp-factory.e2e.ts`, `apps/web/e2e/mcp-factory.spec.ts` |
| AC-02 | T021, T022, T032, T040 | `apps/api/src/modules/mcp-factory/gates.spec.ts`, `apps/api/test/mcp-factory.e2e.ts` |
| AC-03 | T026, T027, T050–T053 | `apps/api/src/modules/mcp-factory/git-workspace.spec.ts`, `apps/api/test/pr-governance.e2e.ts` |
| AC-04 | T028, T052, T054 | `apps/api/src/modules/pr-governance/pr-governance.spec.ts`, `apps/api/test/pr-governance.e2e.ts` |
| AC-05 | T025, T035, T040 | `apps/api/src/modules/mcp-factory/diff-scope.spec.ts`, `apps/api/test/mcp-factory.e2e.ts` |
| AC-06 | T055–T058, T061 | `apps/api/test/pr-governance.e2e.ts`, `apps/api/src/modules/pr-governance/pr-governance.spec.ts`, `apps/web/e2e/mcp-factory.spec.ts` |
| AC-07 | T080–T083 | `apps/web/src/web-hygiene.spec.ts` (legacy dirs absent), `pnpm verify` before and after cutover; live verification deferred by owner decision (Q15-10) |
| AC-08 | T022, T023, T032, T040 | `apps/api/src/modules/mcp-factory/gates.spec.ts`, `apps/api/test/mcp-factory.e2e.ts` |

## Phase 1: Setup

- [x] T001 Branch `015-mcp-tool-factory-and-master-to-testing-prs` from local `main` (014 merged `--no-ff`); `.specify/feature.json` -> `specs/015-mcp-tool-factory-and-master-to-testing-prs`.
- [x] T002 Dependencies (versions >= 30 days, allowed licenses): `@nestjs/event-emitter` 12.0.2, `openai` 7.55.0 in `apps/api`; move `typescript` 6.0.3 to `apps/api` dependencies. `pnpm install`, lockfile committed.
- [x] T003 [P] Env: `AGENTLAB_LLM_BASE_URL`, `AGENTLAB_LLM_MODEL`, `GITHUB_API_BASE_URL` in `apps/api/src/config/env.ts` (zod-validated, empty LiteLLM URL = generation disabled with `llm_not_configured`) and `.env.example`; `env.spec.ts` cases.
- [x] T004 [P] `pnpm verify` runs `check-spec-traceability.mjs --spec` for 014 and 015 (`package.json`).
- [x] T005 [P] 014 review N-R3-1: replace the `no-control-regex` suppression in `packages/contracts/src/clients/index.ts` with a `charCodeAt` loop (same behaviour, unit-tested in `clients.spec.ts`).

## Phase 2: Foundational

- [x] T010 Contracts `packages/contracts/src/mcp-factory/index.ts`: modes, statuses, rule codes, gate categories, `GOLDEN_TEMPLATE_VERSION`, create/list/search schemas, proposal views + response schemas.
- [x] T011 Contracts `packages/contracts/src/pr-governance/index.ts`: decision schema (reason 1..500), `FEATURE_BRANCH_PATTERN`, `featureBranchName()`, `protectedBranchViolation()`/`assertPushAllowed()`, publish view.
- [x] T012 Audit catalog: 10 spec keys (`mcp_factory.*`, `pr_governance.*`) with es-CL labels; `eslint/audit-rules.js` first segment accepts `_` (catalog membership still required).
- [x] T013 Prisma `mcp-factory.prisma`, `pr-governance.prisma`, `mcp_tool_records.feature_branch`; additive migration `20261212000000_mcp_factory_pr_governance` (partial unique index, append-only trigger on `approval_decisions`); `pnpm lint` migration lint + `upgrade-on-data` stay green.
- [x] T014 `eslint/model-ownership.js` (`mcp-factory`: changeProposal, generatedFileArtifact; `pr-governance`: approvalDecision); `authz/tenant.ability.ts` `mcp_factory -> ChangeProposal`; manifest `mcp-factory.permissions.ts` registered in `prisma/permission-catalog.ts`; `pnpm permissions:sync`.
- [x] T015 OpenAPI routes in `packages/contracts/src/index.ts`; regenerate `apps/api/openapi.json` + `client.ts`; `api-snapshots/` for new barrels.

## Phase 3: User Story 1 — Generate a MAS-compliant custom MCP tool (P1)

- [x] T020 [US1] `repo-scanner/tool-contract.service.ts`: export `sastFindings()`/`secretFindings()` (rule ids) reused by `contractChecks()`; add Bearer, inline password and entropy secret rules; export through the `repo-scanner` barrel (no fork).
- [x] T021 [US1] `mcp-contract.guard.ts`: contract rules MCP-001..MCP-008 on top of `contractChecks()` (wrapper, Zod, timeout, max 50, PII masking, write fields + `dryRun` branch, name regex/match, risk-tier match).
- [x] T022 [US1] `dependency-allowlist.guard.ts`: TypeScript AST import extractor; allowlist `@modelcontextprotocol/sdk`, `zod`, `pino`; tests may import `node:test`/`node:assert`; relative imports must exist; manifests/lockfiles blocked (SCA-001..SCA-004).
- [x] T023 [US1] `content-scan.guard.ts`: SAST-001 and SECRET-001 for TS files; product patch rules (credentials, destructive SQL, shell execution) on added lines.
- [x] T024 [US1] `gate-pipeline.service.ts` + `gates.token.ts`: ordered pipeline, stable report, category -> audit key mapping; table-driven `gates.spec.ts` (one case per rule: missing Zod, timeout > 10 s, > 50, unmasked PII, write without `dryRun`, `child_process`, slopsquat import, hardcoded credential, raw `fetch`, `console.log`, `eval`, `package.json` edit).
- [x] T025 [US1/US2] `diff-scope.guard.ts`: allowed/forbidden globs (forbidden wins), built-in forbidden (`.env*`, `.git/**`, `.github/**`, manifests, lockfiles), no deletions/binaries/symlinks, size caps, SCOPE-001..SCOPE-008; `diff-scope.spec.ts`.
- [x] T026 [US1] `git-workspace.token.ts` + `git-workspace.service.ts` (+ `git-changes.service.ts`): shallow clone of `productionBranch` with 014 flags, `writeFiles`, `applyPatch` (`git apply --check` first), `changes()` (`--numstat`/`--name-status`/`--no-renames`), `publish()` (commit with AgentLab identity, push `HEAD:refs/heads/<feature>` only after `assertPushAllowed`), `dispose()` in `finally`.
- [x] T027 [US1] `git-workspace.spec.ts` with real git on local bare repos (diverged `master`/`testing`): base commit == `master` HEAD, push to `master`/`testing` refused and remote unchanged.
- [x] T028 [US1] `ts-verifier.service.ts`: in-process type check (no execution), `VERIFY-001`/`VERIFY-002`; `ts-verifier.spec.ts` against the golden wrapper.
- [x] T030 [US1] `llm.token.ts`, `litellm.service.ts` (`openai` SDK, LiteLLM `baseURL`, 60 s timeout, JSON output), `generation-prompt.service.ts` (Zod schemas for `{ files }` and `{ patch }`, (Secure Prompt Blueprint constant + repo context, no secrets).
- [x] T031 [US1] `vault`: `revealProviderSecret(customerId, providerType, url)` (newest active secret, allowed-host check); `vault.spec.ts` case.
- [x] T032 [US1] `generation.service.ts` (`GenerationRunner`): `@OnEvent` worker, status steps, workspace discard, report + artifacts persisted, worker audit events (actor `system:mcp-factory`), boot recovery sweep.
- [x] T033 [US1] `mcp-factory.{repository,service,controller,module}.ts`, barrel: create (202, `SensitiveThrottle`, role/mode check, duplicate check, prompt credential check + PII masking), list (no diff), detail; `@Can()` + `@Audit("mcp_factory.proposal_created")`.
- [x] T034 [US1] `mcp-factory.spec.ts` (service/runner with fakes: success, LLM failure, malformed output, missing wrapper, gate failure -> zero pushes).
- [x] T035 [US1/US2] Test support: `apps/api/test/support/{factory-fixtures,factory-doubles,factory-app}.e2e.ts` (bare repos with diverged branches, golden wrapper copy, scenario map); harness `bootApp(checkout, overrides)`.
- [x] T036 [US1] Web `apps/web/src/features/mcp-factory/`: studio (mode tabs, customer/product/repository selects, tool name, risk tier, prompt, branch-policy banner, "Generar propuesta"), proposals list, detail (contract checklist badges, findings, plain-text diff viewer), status polling; route `/mcp-factory`, nav `nav.mcpFactory`; component tests.
- [x] T040 [US1] `apps/api/test/mcp-factory.e2e.ts`: good read/write tools reach `pending_approval` with real type check; every contract/security scenario ends `gate_failed` with the expected rule codes, audit rows, and zero push/PR calls; 401/403/CSRF/tenant 404.
- [x] T041 [US1] Playwright `apps/web/e2e/mcp-factory.spec.ts` `@critical` + axe.

## Phase 4: User Story 2 — Governed product-repository change (P1)

- [x] T045 [US2] Product mode in runner: `{ patch }` output applied with `git apply`; `allowedPaths` required; added-line content scan; `syntaxCheck = skipped_no_toolchain` evidence.
- [x] T046 [US2] e2e: forbidden path patch (`Config/**`, `sql/**`, `.env.local`, `Vendor/**`) -> `gate_failed` + `mcp_factory.diff_scope_blocked`; publish -> 422 problem+json with `errors[]` rule codes; bare remote untouched; valid patch publishes from `master` to `testing`.

## Phase 5: User Story 3 — Review, approve and track PRs to `testing` (P2)

- [x] T050 [US3] `pr-governance.token.ts` + `github-hosting.service.ts` (native `fetch`, draft PR, idempotent lookup by `head`, 15 s timeout, token only in header).
- [x] T051 [US3] `DefaultBranchNamer` in `pr-governance.token.ts` (`feature/agentlab-<slug>-<id8>`), `pr-body.service.ts` (Qué cambia, Por qué, Cómo probar, Tests, Nivel de riesgo, Base commit (master), Checklist contrato MCP MAS, correlationId, Security & Risk Summary; secret-scanned).
- [x] T052 [US3] `pr-governance.service.ts` publish: approved-only, re-run all gates on the tree to push, `assertPushAllowed` (audited `pr_governance.protected_branch_blocked`), push, PR, catalog `registerFromProposal()` (`pr_open`, `prUrl`, `featureBranch`, compliance, `templateVersion`).
- [x] T053 [US3] `mcp-catalog`: `registerFromProposal()` + `featureBranch` in the view/contracts; `mcp-catalog.spec.ts` case.
- [x] T054 [US3] `pr-governance.spec.ts`: protected-branch table (`master`, `MASTER`, `testing`, `refs/heads/master`, `+feature:master`, `HEAD:master`, `--force`, wildcard), branch naming, PR body sections, publish state machine with fakes.
- [x] T055 [US3] Approve/reject: `ApprovalDecision` append-only repository, four-eyes, mandatory reason, `@Audit` keys with `reason`/`riskTier`.
- [x] T056 [US3] `pr-governance.controller.ts`/module/barrel; `@Can("mcp_factory:aprobar")`, `@Can("mcp_factory:publicar")`.
- [x] T057 [US3] `apps/api/test/pr-governance.e2e.ts`: AC-03 (feature parent == `master` HEAD, PR `base=testing`, both modes), AC-04 (tampered branch namer -> 409, audit row, remote refs unchanged), AC-06 (403 without permission, 409 before approval, four-eyes, approve -> PR + catalog `pr_open`), append-only decisions.
- [x] T058 [US3] Web `apps/web/src/features/pr-governance/`: queue, provenance line, decision dialog (RHF + zod, reason required), "Abrir PR hacia testing", GitHub link; route `/approvals`, nav; component tests.
- [x] T061 [US3] Playwright `apps/web/e2e/mcp-factory.spec.ts` + axe.

## Phase 6: Polish & convergence

- [ ] T070 Follow-up (not in 015 scope, tracked): package the gate pipeline as a CLI for client repository CI (constitution E.6).
- [x] T071 `pnpm openapi:check`, `check-public-api` snapshots, `knip`, `jscpd`, `quality-baseline.json` (never raised), i18n check.
- [x] T072 `speckit-converge`: full `pnpm verify` green (`exit=0`), log in `~/.cache/agentlab-015/verify.log`.

## Phase 7: Legacy cutover (last, separate commit)

- [x] T080 Precondition: 014 + 015 full `pnpm verify` green on the branch.
- [x] T081 Tag `legacy-python-v1` exists locally and preserves the retired tree. It already existed (annotated, on `4818a71`, also on `origin`), an ancestor of the cutover; moving it to `9d1abc0^` would need a forced tag update, so it was kept. `git diff --stat legacy-python-v1 9d1abc0^ -- backend frontend`: every file removed by the cutover exists at the tag; 146 are identical and `backend/app/mcp/__init__.py` differs only by a one-line docstring stub (014 pruning, `6d35de2`).
- [x] T082 `chore(legacy)!: retire Python prototype` removes `backend/`, `frontend/`, root Python tooling, Python tests/deploy files, and their ignore entries; `web-hygiene.spec.ts` asserts the directories are gone (AC-07).
- [x] T083 Full `pnpm verify` after cutover (`exit=0`).

## Dependencies

Phase 1 -> Phase 2 -> US1 (T020–T035 before T040) -> US2 -> US3 -> Polish -> Cutover. `[P]` tasks touch different files.

## Analysis (speckit-analyze, 2026-12-11)

| Id | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | CRITICAL | Constitution: migrations on existing data must be safe | T013 additive only (new tables, nullable column), migration lint + `upgrade-on-data` unchanged |
| A2 | HIGH | Spec audit keys `mcp_factory.*` fail `require-audit-on-mutations` key pattern | T012 widens the first-segment pattern; membership check kept |
| A3 | HIGH | Spec metadata `secretFindingsCount` rejected by `AuditService` | stored as `credentialFindingsCount` (plan Q15-09) |
| A4 | HIGH | Executing generated tests on the API host | T028 type check only; client CI runs tests (plan Q15-04) |
| A5 | HIGH | TOCTOU between approval and push | T052 re-runs every gate on the exact tree before push |
| A6 | HIGH | `check-spec-traceability` only ran for 014 | T004 |
| A7 | HIGH | `check-gate-gaming` flags any added lint suppression comment (014 N-R3-1) | T005; no suppression in 015 code |
| A8 | MEDIUM | Spec result `error` not in `AUDIT_RESULTS` | stored as `failure` |
| A9 | MEDIUM | E.6 repo CI | T070 tracked follow-up (Complexity Tracking) |
| A10 | MEDIUM | Generation inside the request transaction would be invisible to the worker | create endpoint `isTransactional: false`, emit after commit |
| A11 | LOW | `templateVersion` not derivable from the template | contracts constant `GOLDEN_TEMPLATE_VERSION` |

## Implementation notes (speckit-implement, 2026-12-11)

- Layout: `mas/module-layout` requires flat Nest modules, so the planned `guards/`, `generation/`, `verification/`, `workspace/` and `hosting/` subfolders are flat files with role suffixes (`*.guard.ts`, `*.service.ts`, `*.token.ts`).
- Conservative choices: approval also requires a reason (same `decisionSchema` as rejection); approval is required for every risk tier; a `product_repo_change` against a repository without `allowedPaths` fails closed (`SCOPE-007`); publish re-clones `master` and re-runs every gate on the stored diff (`baseCommitSha` = `master` HEAD at publish).
- Shared analyzer (no fork): `sastFindings()` ignores comments (documentation that names `fetch`/`console.log` is not a call); the golden template passes every gate unchanged.
- The approvals page is `/approvals` (nav "Aprobaciones y PR"); both web pages share one `@critical` Playwright spec, `apps/web/e2e/mcp-factory.spec.ts`.
- `apps/api/tsconfig.build.json` excludes `*.spec.ts` (unit specs import shared doubles from `test/support`).
- Legacy tag: `legacy-python-v1` already existed (annotated, on `4818a71`, also on `origin`), an ancestor of the cutover commit whose `backend/`/`frontend/` are a superset of the removed tree. It was kept as is: moving it would need a force tag update on the remote.
- Cutover kept `packages/repository-mapper` (Python, still used by skills) and `deploy/postgres/init-databases.sql` (used by the root `docker-compose.yml`). Untracked caches of the removed dirs were moved to `~/.cache/agentlab-015/legacy-untracked`, not deleted.
- Gap: FR-011 asks for a live PR dry run against `MAS-Consultores/SGDHabitat` before cutover. It was not run (no live PRs on real remotes); `pr-governance.e2e.ts` covers the flow against a local bare repository.

## Review round 2 (Revisor 015, 2026-12-11)

- A1: `sastFindings()` also walks the TypeScript AST: any reference to a forbidden global (`fetch`, `eval`, `Function`, `process`, `globalThis`, `Reflect`, `require`, `module`, `WebSocket`, `XMLHttpRequest`, `EventSource`, `console`, ...), `constructor`/`prototype` members, `import.meta` and `ctx` members other than `upstreamFetch`. One gate test per bypass vector.
- A2: `gitEnvironment()` sets `http.followRedirects=false`, `protocol.ext.allow=never` and (production) `protocol.file.allow=never` as `GIT_CONFIG_*` for every git command, push included; a two-server redirect test covers `publish()`.
- M1: no lint suppression comments in 015 specs; repeated literals are constants.
- M2: MCP-009 compares the LF-normalized sha256 of the repository wrapper with `GOLDEN_WRAPPER_SHA256`. M3: MCP-010 rejects non-GET/HEAD (or computed) methods in `read_only` tools.
- M4: the prompt is quoted and markdown-escaped in the PR body; B3: the Tests line reports the real type check.
- M5: `FactorySlots` (FIFO, 2) caps generation and publish; `TsVerifier` runs `tsc` through `execFile`; the boot sweep only fails rows untouched for 15 minutes.
- M6: the PR host is validated before the clone; transient publish failures return to `approved` with `errorCode`; the commit date is the proposal creation, so a retry re-pushes the same commit (no-op). B5: PR lookup filters by base. B6: `html_url` must be https.
- M7: migration `20261213000000_proposal_slot_release` excludes `pr_open` from the partial unique index (the applied 015 migration is not edited). B8: `decision` CHECK and TRUNCATE triggers on the governance tables.
- B1: `Textarea` in `packages/ui`. B7: the requester does not get the approval form. B14: cross-tenant approve/publish 404 e2e.
- Not changed this round: B2, B4, B9-B13, B15 (low; tracked for a later round).

## Review round 3 (Revisor 015 round 2, 2026-12-11)

- R2-1: any element access or computed property name that is not a string/number literal fails SAST-001 (fail closed: `obj[k]` with `k = "constructor"` cannot be told apart statically; arrays are indexed with literals). Destructuring a forbidden member, `Object.getPrototypeOf`/`getOwnPropertyDescriptor(s)`, and `import(<non-literal>)` fail too. One test per vector (computed key, `"con" + "structor"`, `window`, `self`, `global`, `process["env"]`, `globalThis["fetch"]`, `Reflect.construct(Function, ...)`, `require.resolve`).
- R2-2: `invoke()` gives the handler a `ctx` whose `upstreamFetch` rejects (`POLICY_DENIED`) any method other than GET/HEAD for `read_only`, reading the method once; `wrapper-runtime.spec.ts` runs the template (alias, `.call`, `.apply`, getter, non-string). `GOLDEN_WRAPPER_SHA256` changed: client repositories must refresh `tools/secure-tool-wrapper.ts` or every tool fails MCP-009. `GOLDEN_TEMPLATE_VERSION` is unchanged. MCP-010 also flags any `upstreamFetch` reference that is not a direct call.
- R2-3: endpoints, paths, branches, sha, tier and correlation id are printed as sanitized inline code spans.
- R2-4: periodic sweep (Q15-20) next to the boot sweep; own jobs are never swept. Low: waiting queue capped at 50 (`factory_busy`, retryable on publish); an interrupted `tsc` is `unavailable`.
- R2-5: `publish()` reuses an already pushed identical feature branch (no push, no force); other content is `branch_exists` (not retryable). The PR keeps the base sha of the retry.
- Still open (low): B2, B4, B9-B13, B15; the periodic sweep does not touch `updatedAt` of rows that wait for a slot (own jobs are exempt from the sweep instead).

## Review round 4 (Revisor 015 round 3, 2026-12-11)

- R3-1: assignment destructuring is an object literal, so every `PropertyAssignment` and `ShorthandPropertyAssignment` key named after a forbidden member (identifier, string literal or literal computed key, `__proto__` included) fails SAST-001; a non-literal computed key already failed. Five tests; the golden read and write templates still pass with no finding.
- R3-2: the background-job decision added in round 3 is `Q15-20` (it reused `Q15-16`, which already names the risk tier decision).
- R3-3: the correlation id and the proposal id are inline code spans, and `@` is no longer in the safe alphabet.


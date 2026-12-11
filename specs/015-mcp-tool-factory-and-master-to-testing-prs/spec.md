# Feature Specification: MCP Tool Factory and Master-to-Testing PR Governance

**Feature Branch**: `015-mcp-tool-factory-and-master-to-testing-prs`
**Created**: 2026-12-10
**Status**: Draft
**Stack**: `nestjs-react` (`mas-core` + `mas-stack-nestjs-react`)
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation`
**Input**: Build AgentLab's core MCP-first generation engine and GitHub PR governance workflow on `nestjs-react`: generate MAS-compliant Node.js 26 + TypeScript custom MCP tools (`tools/custom/*.ts`) as the primary mode, support governed product-repository code changes (e.g., `SGDHabitat` CakePHP 2.9 or Moodle `local_mas_api`) as the complementary mode, always branch feature branches from `master` (`productionBranch`), and open Pull Requests targeting `testing` (`integrationBranch`).

## Architecture & Modularity Contract

- **New NestJS Modules** (`apps/api/src/modules/`):
  - `mcp-factory`: Dual-mode change request intake (`mcp_custom_tool` primary, `product_repo_change` secondary), LiteLLM vault-backed code/tool generator, MAS Node 26 TS MCP contract generator & static validator (`@modelcontextprotocol/sdk`, `zod`, `pino`, max 50 records, 10s timeout, `dry_run` + `idempotencyId` for writes), diff-scope guard (`allowedPaths`/`forbiddenPaths`), and isolated local verification runner (`tsc --noEmit` + vitest/unit tests for generated TS tools; syntax/lint checks for PHP/CakePHP/Moodle patches).
  - `pr-governance`: Ephemeral Git workspace manager enforcing `productionBranch` (`master`) as the ONLY allowed base branch for new `feature/agentlab-<slug>` branches, protected-branch push guard (never pushing to `master` or `testing`), GitHub PR creation targeting `integrationBranch` (`testing`) with MAS PR template metadata, human approval workflow, and automatic synchronization with `mcp-catalog` tool lifecycle (`draft` -> `pr_open` -> `testing` -> `approved`).
- **New Web Features** (`apps/web/src/features/`):
  - `mcp-factory`: Guided Chat / Tool Creation Studio with explicit mode selector (`Crear herramienta MCP` primary vs. `Modificar repo de producto` secondary), client/product/repository selectors, risk-tier badge, MAS MCP contract checklist preview, unified diff viewer, validation report, and one-click "Abrir PR hacia testing" action.
  - `pr-governance`: PR & Approval queue showing branch provenance (`master` -> `feature/agentlab-*` -> PR to `testing`), approval/rejection actions with mandatory reason, and link to GitHub PR for human QA on `demo.*`.
- **Shared Contracts** (`packages/contracts/src/`):
  - `mcp-factory/index.ts` and `pr-governance/index.ts` (Zod v4.2+ schemas shared between API and Web) + new audit keys in `packages/contracts/src/audit/index.ts`.
- **Legacy Prototype Cutover**: Once `014` and `015` pass all acceptance criteria and live verification against `MAS-Consultores/SGDHabitat` and a MAS MCP server repository, the legacy Python `backend/` and `frontend/` directories from `legacy-python-v1` are removed cleanly in the final cutover task. *Owner decision (Javier Gómez, 2026-12-11): agents never create live branches or PRs on real remotes; the live dry run is deferred to the human runbook in `quickstart.md` (Q15-10).* The cutover ran after `pnpm verify` was green on local governed fixtures.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Generate a MAS-Compliant Custom MCP Tool (`tools/custom/*.ts`) (Priority: P1)

As a platform engineer or solutions lead, I want to describe a new client capability in plain language (e.g., *"For client Enaex Brasil, create an MCP tool `moodle_progress_list` that queries `local_mas_api_get_branch_progress` filtered by branch with pagination"*), have AgentLab inspect the client's scanned product and MCP repositories, generate a TypeScript tool under `tools/custom/` + unit test conforming 100% to MAS Platform Team's Node 26 TS contract, validate compilation and contract checks, and open a PR from a `master`-based feature branch targeting `testing`.

**Why this priority**: This is AgentLab's primary differentiator—eliminating repetitive boilerplate while guaranteeing every generated custom MCP tool passes MAS security, PII-masking, timeout, and pagination standards.

**Independent Test**: Submit an `mcp_custom_tool` generation request for a registered client with a fixture MCP repo (`master` + `testing` branches); verify AgentLab generates `tools/custom/<plataforma>_<recurso>_<accion>.ts` and its unit test, passes `tsc --noEmit` + contract validation (Zod, 10s timeout, max 50 records, `pino` PII masking, `dry_run` + `idempotencyId` if write), creates branch `feature/agentlab-*` from `master` commit SHA (not `testing`), opens a PR targeting `testing`, and updates `mcp-catalog` to `pr_open`.

### User Story 2 - Generate a Governed Product-Repository Change (Complementary Mode) (Priority: P1)

As a developer or support lead, when a requested capability does not exist yet in the client's product codebase (e.g., adding a new column to a report in `MAS-Consultores/SGDHabitat` CakePHP 2.9 or exposing a new Web Service function in Moodle `local_mas_api`), I want AgentLab to generate a scoped diff on a `feature/agentlab-*` branch created from `master`, validate it against `allowedPaths`/`forbiddenPaths` and diff-scope guards, and open a PR targeting `testing` so the team can manually test it in `demo.*`.

**Why this priority**: Covers the real-world gap documented in Slide 8 (custom endpoints in `local_mas_api` or legacy product fixes in `SGDHabitat`) without requiring automatic deployment into shared QA servers.

**Independent Test**: Submit a `product_repo_change` request targeting a `product_app` repository (`SGDHabitat` fixture or live repo); verify patches touching `forbiddenPaths` (`Config/**`, `sql/**`, `.env*`, `Vendor/**`) are blocked before commit, valid patches branch strictly from `master`, pass syntax/diff checks, and open a PR targeting `testing` without pushing to `master` or `testing` and without attempting automated `demo.*` deployment.

### User Story 3 - Review, Approve, and Track PRs to `testing` (Priority: P2)

As a technical reviewer, I want to inspect generated diffs, MAS MCP contract validation badges, risk tier (`read_only` vs. `write_reversible` vs. `write_high_risk`), and branch provenance (`master` -> `feature/*` -> `testing`) inside the web console, approve or reject the proposal, and transition the cataloged MCP tool status once merged to `testing` or promoted to `master`.

**Why this priority**: Enforces human publication gates and ISO 27001 traceability before any generated code reaches `testing` or production.

**Independent Test**: Review a generated write-tier MCP tool (`write_reversible`); verify approval cannot be bypassed without `mcp_factory:aprobar`, verify rejection records rationale and closes/marks the proposal `rejected`, and verify approval enables PR publication and writes immutable audit events.

### Edge Cases

- Generated MCP tool omits `zod` validation, sets upstream timeout > 10,000 ms, returns > 50 items without pagination cap, logs unmasked PII (`email`, `rut`, `password`, `token`), or executes shell/raw SQL -> static contract guard FAILS (`422` / `validation_failed`) and blocks PR creation.
- Generated write-tier MCP tool (`write_reversible` or `write_high_risk`) lacks `dry_run` simulation flag or `idempotencyId` parameter -> blocked by MAS write-tool contract guard.
- Target repository's `master` branch has diverged from `testing` -> AgentLab ALWAYS branches from `origin/master` (never `origin/testing`) and records `baseCommitSha = master HEAD` in PR metadata and audit log.
- LiteLLM returns malformed diff or touches files outside `allowedPaths` -> workspace is discarded cleanly, zero branches are pushed, and failure reason is returned with `correlationId`.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The `mcp-factory` module MUST support two explicit generation modes via Zod-validated contracts in `packages/contracts/src/mcp-factory/index.ts`: `mcp_custom_tool` (default/primary) and `product_repo_change` (secondary).
- **FR-002**: In `mcp_custom_tool` mode, AgentLab MUST generate TypeScript tools strictly inside `tools/custom/<tool_name>.ts` (plus co-located unit test and barrel export registration if required by the client's MCP repo) by instantiating the versioned **Golden Secure Template** (`templates/mcp-mas-secure-tool/secure-tool-wrapper.ts`, `example-read-tool.template.ts`, `example-write-tool.template.ts`) and injecting the **Secure Prompt Blueprint** (`templates/mcp-mas-secure-tool/SECURE_GENERATION_POLICY.md`), guaranteeing by construction:
  - Logic wrapped in `defineSecureMasMcpTool(...)` (AI fills only typed slots, never hand-rolls auth, timeout, PII masking, or error serialization);
  - `zod` input and output schemas (`max(50)` cap on list results/limits, strict regex on IDs);
  - Tool naming regex `^[a-z][a-z0-9]*_[a-z][a-z0-9]*_[a-z][a-z0-9_]*$` (`plataforma_recurso_accion`);
  - Upstream HTTP calls ONLY via `ctx.upstreamFetch(relativePath, ...)` enforcing HTTPS host allowlist (SSRF protection) and `AbortSignal.timeout(10_000)` (<= 10 seconds);
  - Structured `pino` JSON audit logging `(actor, tool, ticketId, result, durationMs)` with automatic Chilean RUT/email/token PII masking;
  - For `write_reversible` and `write_high_risk` tools: mandatory `BaseWriteFieldsSchema` (`dryRun` default `true`, `idempotencyId`, `ticketId`, `approverId`), safe non-mutating simulation when `dryRun: true`, and zero password exposure.
- **FR-003**: A deterministic **AI-Code Security & MAS Contract Gate** (following Salt Security's 6-layer workflow) MUST statically inspect every generated `tools/custom/*.ts` file before any Git push and block on:
  - **Anti-Slopsquatting / Dependency Allowlist (SCA)**: any import outside `@modelcontextprotocol/sdk`, `zod`, `pino`, or verified existing local repository files, or any unauthorized `package.json`/lockfile dependency addition;
  - **SAST & Dangerous Pattern Rules**: `eval`, `new Function`, `child_process`, filesystem writes, raw SQL concatenation, direct `fetch()`/`axios`/`http` bypassing `ctx.upstreamFetch`, `console.log`, or unencoded dynamic path parameters;
  - **Hardcoded Secret Scan**: regex + entropy detection of API keys, Bearer tokens, GitHub PATs, AWS credentials, private keys, or inline passwords;
  - **MAS Contract Violations**: missing `defineSecureMasMcpTool`, missing Zod schema, missing 50-record cap, or write-tier tool missing `BaseWriteFieldsSchema` / `dryRun` branch.
- **FR-004**: In `mcp_custom_tool` mode, AgentLab MUST run `tsc --noEmit` and the generated tool's unit test inside the ephemeral workspace (when Node toolchain is present, or deterministic AST/contract verification in offline CI) and attach structured verification evidence to the change request.
- **FR-005**: In `product_repo_change` mode, AgentLab MUST load the product repository's scanned context (`RepoScanSnapshot`) and stack constraints (`cakephp2-mysql`, `moodle3`, `moodle5-plugin`, `laravel-inertia-react`, `nestjs-react`), generate a unified patch via vault-backed LiteLLM, enforce `allowedPaths`/`forbiddenPaths` and `DiffScopeGuard` (blocking credentials, destructive SQL, shell execution, or oversized diffs), and run stack-appropriate static syntax checks (e.g., `php -l` for PHP if available, `tsc --noEmit` for TS).
- **FR-006**: The `pr-governance` module MUST enforce the Git branch invariant on every run:
  1. Checkout and fetch `productionBranch` (`master` by default) from remote;
  2. Create a fresh feature branch `feature/agentlab-<short-slug>-<id>` strictly from `productionBranch` HEAD (NEVER from `testing`);
  3. Refuse any attempt to commit or push directly to `productionBranch` (`master`) or `integrationBranch` (`testing`);
  4. Push ONLY the feature branch and open a GitHub Pull Request with `head = feature/agentlab-...` and `base = integrationBranch` (`testing`).
- **FR-007**: Pull Request bodies generated by `pr-governance` MUST follow MAS PR standards: *Qué cambia*, *Por qué*, *Cómo probar*, *Tests*, *Nivel de riesgo*, *Base commit (`master`)*, *Checklist contrato MCP MAS* (when `mcp_custom_tool`), and `correlationId`.
- **FR-008**: Human approval gates MUST be enforced via CASL `@Can('mcp_factory:aprobar')` before publishing high-risk changes or write-tier MCP tools; manual QA on `demo.*` and merge from `testing` to `master` remain strictly human-owned (no forced auto-deploy to shared `demo.*` servers).
- **FR-009**: Publishing a `mcp_custom_tool` PR MUST automatically create or update the corresponding `McpToolRecord` in `mcp-catalog` with `lifecycleStatus = 'pr_open'`, `prUrl`, `featureBranch`, and `contractComplianceJson`.
- **FR-010**: The `apps/web` `mcp-factory` and `pr-governance` features MUST provide a Spanish (`es-CL`) guided studio to submit requests in either mode, inspect the generated diff + MAS MCP contract checklist + validation output, approve/reject, and open the PR to `testing`.
- **FR-011**: Once `014` + `015` pass end-to-end verification (including a real dry-run/live PR verification against `MAS-Consultores/SGDHabitat` and a MAS MCP fixture repo), the legacy Python `backend/` prototype and old `frontend/` directory MUST be retired cleanly (historical snapshot preserved at Git tag `legacy-python-v1`). *Owner decision (Javier Gómez, 2026-12-11): agents never create live branches or PRs on real remotes; the live dry run is deferred to the human runbook in `quickstart.md` (Q15-10).*

### Key Entities

- **ChangeProposal**: Tracks a generation request (`id`, `customerId`, `productId`, `repositoryId`, `mode` [`mcp_custom_tool` | `product_repo_change`], `prompt`, `riskTier`, `baseBranch`, `baseCommitSha`, `featureBranch`, `targetBranch`, `status`, `diffText`, `contractReportJson`, `validationReportJson`, `prNumber`, `prUrl`, `requestedById`, `approvedById`, `deletedAt`).
- **GeneratedFileArtifact**: File-level patch metadata (`id`, `proposalId`, `filePath`, `changeType`, `linesAdded`, `linesRemoved`, `sha256`).
- **ApprovalDecision**: Immutable decision record (`id`, `proposalId`, `decision` [`approved` | `rejected`], `decidedById`, `reason`, `createdAt`).

## Criterios de aceptación

- **AC-01**: Given a valid `mcp_custom_tool` request for a client, when AgentLab generates `tools/custom/<tool>.ts`, then the generated code passes the MAS MCP Contract Guard (Zod schema, `plataforma_recurso_accion` name, 10s timeout, 50-record cap, `pino` PII masking, and `dryRun` + `idempotencyId` when write-tier) and `tsc --noEmit`.
- **AC-02**: Given a generated `tools/custom/*.ts` violating any MAS contract rule (e.g., missing timeout, missing Zod, forbidden `child_process` import, unmasked PII, or write tool without `dryRun`), then the MAS MCP Contract Guard rejects the proposal with explicit rule violations and blocks branch push and PR creation.
- **AC-03**: Given a repository where `master` and `testing` point to different commits, when AgentLab prepares the workspace for either `mcp_custom_tool` or `product_repo_change`, then the created `feature/agentlab-*` branch has `master` as its parent commit (`baseCommitSha == master HEAD`) and the opened GitHub PR has `base = testing`.
- **AC-04**: Given any code generation or governance call attempting to push directly to `master` or `testing`, then `pr-governance` hard-blocks the operation and logs `pr_governance.protected_branch_blocked`.
- **AC-05**: Given a `product_repo_change` request whose generated patch touches any path matching `forbiddenPaths` (e.g., `Config/**`, `sql/**`, `.env*`), then `DiffScopeGuard` rejects the patch before commit with RFC 9457 error details and leaves the remote repository untouched.
- **AC-06**: Given a write-tier (`write_reversible` or `write_high_risk`) proposal, when an unapproved user attempts to publish the PR, then CASL rejects with `403`; once approved by an actor with `mcp_factory:aprobar`, the PR opens against `testing` and `mcp-catalog` transitions the tool to `pr_open` with `prUrl`.
- **AC-07**: Given the cutover verification checklist, when `014` and `015` pass `pnpm verify` and live verification, then the retired Python prototype is removed without breaking any test or CI gate. *Owner decision (Javier Gómez, 2026-12-11): agents never create live branches or PRs on real remotes; the live dry run is deferred to the human runbook in `quickstart.md` (Q15-10).* Verified here: full `pnpm verify` before and after the cutover commit, and `web-hygiene.spec.ts` asserts the retired paths are absent.
- **AC-08**: Given an AI-generated `tools/custom/*.ts` that imports a hallucinated or unlisted npm package (slopsquatting), hardcodes a credential/token, calls raw `fetch()` bypassing `ctx.upstreamFetch`, or uses `console.log`/`eval`/`child_process`, then the pre-PR AI-Code Security Gate rejects the proposal with explicit SAST/SCA/secret findings, emits `mcp_factory.security_gate_failed`, and blocks branch push and PR creation.

## Eventos de bitácora

All keys MUST be registered in `packages/contracts/src/audit/index.ts`:

| Event Key | Actor | Affected Person / Subject | Result | Safe Metadata | Tone |
| --- | --- | --- | --- | --- | --- |
| `mcp_factory.proposal_created` | Engineer / User | ChangeProposal | `success` | `customerId`, `proposalId`, `mode`, `repositoryId`, `riskTier` | `info` |
| `mcp_factory.generation_succeeded` | System / LiteLLM | ChangeProposal | `success` | `customerId`, `proposalId`, `mode`, `fileCount`, `model`, `durationMs` | `positive` |
| `mcp_factory.generation_failed` | System / LiteLLM | ChangeProposal | `error` | `customerId`, `proposalId`, `errorCode`, `durationMs` | `danger` |
| `mcp_factory.contract_guard_failed` | System | ChangeProposal | `denied` | `customerId`, `proposalId`, `violatedRules` | `warning` |
| `mcp_factory.security_gate_failed` | System | ChangeProposal | `denied` | `customerId`, `proposalId`, `sastFindingsCount`, `blockedImports`, `secretFindingsCount` | `danger` |
| `mcp_factory.diff_scope_blocked` | System | ChangeProposal | `denied` | `customerId`, `proposalId`, `blockedPaths` | `danger` |
| `pr_governance.proposal_approved` | Approver | ChangeProposal | `success` | `customerId`, `proposalId`, `riskTier`, `reason` | `positive` |
| `pr_governance.proposal_rejected` | Approver | ChangeProposal | `denied` | `customerId`, `proposalId`, `reason` | `warning` |
| `pr_governance.pr_opened` | Engineer / System | ChangeProposal | `success` | `customerId`, `proposalId`, `baseBranch`, `featureBranch`, `targetBranch`, `prNumber`, `prUrl` | `positive` |
| `pr_governance.protected_branch_blocked` | System | Repository | `denied` | `customerId`, `repositoryId`, `attemptedBranch` | `danger` |

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Main navigation: MCP Tool Factory | `nav.mcpFactory` | "Fábrica MCP" |
| Mode tab 1 (primary) | `factory.mode.mcpTool` | "Crear herramienta MCP" |
| Mode tab 2 (secondary) | `factory.mode.productChange` | "Cambio en repo de producto" |
| Branch flow banner | `factory.branchPolicy` | "Rama feature creada desde master → Pull Request hacia testing (QA manual en demo.*)." |
| Button: Generate proposal | `factory.actions.generate` | "Generar propuesta" |
| Button: Approve proposal | `prGovernance.actions.approve` | "Aprobar propuesta" |
| Button: Reject proposal | `prGovernance.actions.reject` | "Rechazar propuesta" |
| Button: Open PR to testing | `prGovernance.actions.openPr` | "Abrir PR hacia testing" |
| Badge: MAS MCP contract passed | `factory.contract.passed` | "Contrato MCP MAS verificado" |
| Badge: MAS MCP contract failed | `factory.contract.failed` | "Incumple contrato MCP MAS" |

## Success Criteria *(mandatory)*

- **SC-001**: 100% of generated `tools/custom/*.ts` tools that pass the MAS MCP Contract Guard compile cleanly under TypeScript (`tsc --noEmit`) and satisfy every rule from Slides 9–11 (Zod, 10s timeout, 50-record cap, `pino` PII masking, `dryRun` + `idempotencyId` on writes).
- **SC-002**: 100% of opened PRs branch from `master` (`productionBranch`) and target `testing` (`integrationBranch`), with 0 direct pushes to protected branches.
- **SC-003**: End-to-end live test creates a real `feature/agentlab-*` branch from `master` and opens a draft PR targeting `testing` on a MAS repository (`SGDHabitat` or client MCP repo) cleanly. *Owner decision (Javier Gómez, 2026-12-11): agents never create live branches or PRs on real remotes; the live dry run is deferred to the human runbook in `quickstart.md` (Q15-10).* Until then it is covered against local bare repositories (`pr-governance.e2e.ts`, `git-workspace.spec.ts`).
- **SC-004**: `pnpm verify` passes 100% locally with zero regressions in `014` modules.

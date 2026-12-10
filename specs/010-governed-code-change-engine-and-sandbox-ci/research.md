# Phase 0 Architectural Research: Governed Code-Change Engine & Multi-Tier Local/CI Verification (`010`)

**Feature**: `010-governed-code-change-engine-and-sandbox-ci`  
**Date**: 2026-12-09  
**Constitution Baseline**: `v1.1.0`

## 1. Safe Patch Application & Workspace Rollback Strategy

- **Decision**: Support two patch proposal representations in `PatchProposal` — (a) structured per-file exact replacements / new file creations applied safely in-workspace and converted to a canonical `git diff HEAD`, and (b) raw unified diff validated first via `git apply --check`. Before running verification or reviewers, `CodeChangeEngine` computes the canonical `unified_diff = git diff HEAD` (including newly added untracked files via `git add -N` or staging index diff) and its `diff_digest = sha256:<hex>`. If patch application fails, exceeds `max_changed_files`/`max_changed_lines`, or trips `DiffScopeGuard`, the engine immediately resets the ephemeral workspace (`git reset --hard HEAD && git clean -fd`) so the workspace is never left corrupted.
- **Rationale**: LLMs frequently miscount unified-diff hunk line numbers; supporting both exact search-and-replace hunks and `git apply --check` yields dramatically higher patch-apply reliability while guaranteeing that the persisted `unified_diff` is always a real, verbatim `git diff` applicable with `git apply --check`.
- **Alternatives Considered**:
  - Raw unified diff only: rejected because brittle hunk line numbers cause frequent `git apply` failures during live LiteLLM runs.

## 2. Deterministic `DiffScopeGuard` Before Execution & LLM Review

- **Decision**: Run `DiffScopeGuard` deterministically on EVERY candidate `git diff` **before** executing any Tier 1/Tier 2 command or invoking LLM reviewers. The guard parses added/removed lines per file and enforces 5 fail-closed categories:
  1. **Scope & Budget**: every touched file must pass `009` `PathPolicyEvaluator.is_allowed(path)` (`forbidden_paths > allowed_paths`); total changed files `<= max_changed_files`; total added+removed lines `<= max_changed_lines`.
  2. **Hardcoded Secrets**: rejects tokens/keys (`ghp_`, `github_pat_`, `sk-`, `AKIA`, `AIza`, `BEGIN PRIVATE KEY`, literal `password = '...'` / `api_key = '...'`).
  3. **Unsafe Execution / SQL Sinks**: rejects `eval(`, `exec(`, `shell_exec(`, `system(`, `passthru(`, `proc_open(`, `popen(`, `subprocess.*shell\s*=\s*True`, `os.system(`, and interpolated SQL queries (e.g., `"SELECT ..." . $var`, `f"SELECT ... {var}"`, `` `SELECT ... ${var}` ``).
  4. **Destructive DDL/DML (`high_risk_migration`)**: blocks `DROP TABLE`, `DROP DATABASE`, `TRUNCATE`, and `DELETE FROM <table>` lacking a `WHERE` clause — classifying as `high_risk_migration` and halting automation for DBA/architect review.
  5. **Unauthorized Test Deletion**: blocks deletion of test files (`test_*.py`, `*_test.php`, `*.test.ts`, `*.spec.ts`, paths under `tests/` or `spec/`) unless `allow_test_deletion=True` is explicitly granted by policy.
- **Rationale**: Never executes untrusted LLM-generated code in Tier 1 before stripping out shell-exec/secret/out-of-scope payloads (`SC-001`).

## 3. Tier 1 Mandatory Fast Sandbox + Tier 2 Optional CI/Docker Delegation

- **Decision**: Implement `VerificationRunnerPort` with `VerificationOrchestrator`:
  - **Tier 1 (`SubprocessTier1Runner`, mandatory, timeout `<= 120s`)**: runs declarative per-product syntax/lint and targeted unit-test commands inside the ephemeral workspace using a **strictly sanitized environment** (allowlisted `PATH`, `LANG`, `HOME=/tmp`, stripping all `AGENTLAB_*`, `AWS_*`, `GITHUB_*`, `OPENAI_*`, `ANTHROPIC_*`, `LITELLM_*`, `DB_*`, `*_SECRET*`, `*_TOKEN*`, `*_KEY*` env vars), setting `NO_PROXY=*` / empty proxy env, killing the entire process group on timeout (`status="timed_out"`), and redacting `stdout`/`stderr` via `redact_text(...)`.
  - **Tier 2 (`none` by default, or `local_docker_compose` / `github_actions_ci`)**: products like `masclientadmin` and `SgdEmin` that validate live directly on `demo.<producto>.grupomasconsultores.cl/gitPull` (`011`) keep `tier2_runner="none"` with zero extra infrastructure. Products with existing Compose/CI test suites (e.g. `mas-ticketera`) can enable `LocalDockerComposeTier2Runner` or `GitHubActionsTier2Runner` (both with clean offline test doubles in CI). Any Tier 2 failure or timeout blocks `ready_for_pr`.
- **Rationale**: Matches MAS-Consultores' real workflow directly (fast local check → dev server `/gitPull` in `011`, with optional CI/Compose when a repo already has it).

## 4. Bounded Self-Repair Loop & Strict Monetary Ceiling (`max_cost_usd`)

- **Decision**: `CodeChangeEngine` runs at most `max_iterations` (default `2`, configurable `1..5`). Before each LLM call (generator or reviewer), it checks `spent_usd + estimated_call_cost_usd <= max_cost_usd`. If the next step would exceed `max_cost_usd`, the engine halts immediately without making the call, persists the partial `CodeChangeRevision` with `status="budget_exhausted"`, and emits a structured audit event. If Tier 1 or a non-critical review finding fails and iterations remain within budget, the engine feeds a redacted diagnostic summary back to `PatchGeneratorPort` for the next revision; if critical `DiffScopeGuard` / `high_risk_migration` findings occur or iterations are exhausted, it escalates cleanly to `blocked_by_guard` or `needs_human_intervention`.
- **Rationale**: Guarantees `total_cost_usd <= max_cost_usd` (`SC-003`) and deterministic termination without runaway LLM loops.

## 5. AST Runtime Boundary & Reproducibility

- **Decision**: Place all `010` modules under `backend/app/code_change/` and add `backend.app.code_change` / `code_change` to `forbidden_prefixes` in `backend/tests/integration/test_runtime_boundary.py`. Persist immutable revisions in SQLite WAL (`code_changes.db`) with `before_digest`/`after_digest` audit logs in `009`'s `SqliteStructuredAuditStore`.
- **Rationale**: Preserves Constitution Principles II and VI (`v1.1.0`) with zero third-party dependencies.

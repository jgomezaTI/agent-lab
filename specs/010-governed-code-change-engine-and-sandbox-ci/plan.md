# Implementation Plan: Governed Code-Change Engine & Multi-Tier Local/CI Verification

**Branch**: `010-governed-code-change-engine-and-sandbox-ci` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/010-governed-code-change-engine-and-sandbox-ci/spec.md` and architectural research in [research.md](./research.md).

## Summary

Build AgentLab's governed multi-agent code-change engine (`backend/app/code_change/`) over `009`'s isolated feature-branch workspaces and Constitution `v1.1.0` structured audit store, preserving zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), strict AST trust boundaries, and 100% deterministic offline CI testability:

1. **Deterministic `DiffScopeGuard` (`backend/app/code_change/diff_guard.py`)**: Runs fail-closed on every candidate `git diff` BEFORE any code execution or LLM review, blocking out-of-scope/`forbidden_paths` edits, `max_changed_files`/`max_changed_lines` breaches, hardcoded secrets, unsafe PHP/Python/JS execution or raw interpolated SQL sinks, destructive DDL/DML (`high_risk_migration`), and unauthorized test deletions (`SC-001`).
2. **Tier 1 Mandatory Fast Sandbox + Tier 2 Optional CI/Docker Delegation (`backend/app/code_change/verification.py`)**: `VerificationRunnerPort` and `VerificationOrchestrator` executing Tier 1 syntax/lint + targeted unit tests in a strictly sanitized subprocess environment (`<= 120s`, stripping all secret env vars, killing process groups on `timed_out`) and optional Tier 2 (`none` by default for products validated directly on their dev server in `011`, or `LocalDockerComposeTier2Runner` / `GitHubActionsTier2Runner` when configured) (`SC-002`).
3. **Mandatory Security & Optimization Diff Reviewers (`backend/app/code_change/reviewers.py`)**: `CodeDiffReviewerPort` with deterministic offline reviewers + `LlmDiffReviewerAdapter` over `ResilientLLMClient` (LiteLLM) enforcing pre-LLM redaction and cost accounting.
4. **Immutable Revision Persistence (`backend/app/code_change/store.py`)**: SQLite WAL `SqliteCodeChangeStore` persisting append-only `CodeChangeRevision` bundles (with SQLite triggers rejecting `UPDATE`/`DELETE`) carrying `revision_number`, `base_commit_sha`, SHA-256 `diff_digest`, verbatim `unified_diff`, Tier 1/2 reports, review verdicts, LLM telemetry, and `total_cost_usd` (`FR-005`, `SC-004`).
5. **Bounded Multi-Agent `CodeChangeEngine` (`backend/app/code_change/engine.py`)**: Plans and applies structured file edits or unified diffs inside the ephemeral feature-branch workspace, resets cleanly on `git apply` failure or guard violation, executes bounded self-repair (`<= max_iterations`) strictly within `max_cost_usd` (`budget_exhausted` before overshoot; `needs_human_intervention` on persistent failure), and emits Constitution `v1.1.0` structured audit logs correlated by `trace_id` (`SC-003`, `SC-004`).

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4).  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `subprocess`, `signal`, `os`, `re`, `hashlib`, `json`, `time`, `pathlib`, `urllib.request`, `threading`, `datetime`); zero mandatory third-party dependencies in `pyproject.toml`.  
**Storage**: SQLite WAL (`code_changes.db`) with append-only revision triggers, reusing `009`'s `audit.db` (`SqliteStructuredAuditStore`) and `repo_registry.db`.  
**Testing**: `unittest` / `pytest` across contract (`contracts/*.json`), unit (`DiffScopeGuard`, `VerificationOrchestrator`, `CodeChangeEngine` self-repair + budget cap + patch conflict), security (100% injected defect blocking, env secret stripping, hung-test process kill, revision immutability), integration (end-to-end `009` + `010` + extended AST runtime-boundary test), and reproducible `SC-001`–`SC-004` evaluation report (`evals/reports/010-governed-code-change-engine.md`).  
**Target Platform**: Linux server / OCI containers (control-plane engine consumable by `011` and mounted by `012` Web API).  
**Performance Goals**:
- Tier 1 fast syntax/unit verification strictly bounded `<= 120s` (sub-second in CI fixtures) (`SC-002`).
- Deterministic `DiffScopeGuard` execution `< 20ms` per diff (`SC-001`).
- Zero spend ceiling overshoots (`total_cost_usd <= max_cost_usd`) (`SC-003`).  
**Constraints**:
- Extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): add `backend.app.code_change` and `code_change` to `forbidden_prefixes` so runtime packages never import code-change engine modules.
- Zero `shell=True` subprocess invocations anywhere in Tier 1/Tier 2 runners.
- 100% backward compatibility with `001`–`009` (`217+` existing tests passing).  
**Scale/Scope**: Governed patch generation, deterministic diff guards, Tier 1/2 pre-dev-server verification, Security/Optimization review, bounded self-repair, and immutable revision persistence (`011` handles GitHub push/PRs, `/gitPull` dev-server deployment, `FrontReviewer`, and `master` promotion).

## Constitution Check (`v1.1.0`)

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 3 strict contracts (`verification-profile.schema.json`, `code-change-revision.schema.json`, `code-change-engine.openapi.json`) with `additionalProperties: false` and pluggable `PatchGeneratorPort`, `VerificationRunnerPort`, `CodeDiffReviewerPort`. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Engine operates strictly in design-time ephemeral workspaces (`009`); `backend.app.code_change` explicitly blocked from runtime directories via AST test. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Tenant/RBAC authorization (`operator`/`customer_admin`/`platform_admin`) enforced on engine runs and revision reads; Tier 1 subprocesses strip all secret/API-key env vars. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Revisions stop at `ready_for_pr` (never push directly to protected branches); destructive DDL triggers `high_risk_migration` halt; unresolvable defects escalate to `needs_human_intervention`. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | `DiffScopeGuard` blocks unsafe sinks, secrets, out-of-scope edits, and test deletions before execution; subprocesses run with strict timeouts and redacted logs; spend ceiling enforced pre-call. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility (`v1.1.0`)** | Immutable SQLite revisions with SHA-256 `diff_digest`, `base_commit_sha`, per-role LLM telemetry, Constitution `v1.1.0` structured audit records, and reproducible `evals/reports/010-governed-code-change-engine.md`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Tier 2 defaults to `"none"` for products verified directly on `demo.<producto>.grupomasconsultores.cl/gitPull` (`011`), avoiding unnecessary local Docker-in-Docker overhead while still supporting optional Compose/CI. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/010-governed-code-change-engine-and-sandbox-ci/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
├── contracts/
│   ├── verification-profile.schema.json
│   ├── code-change-revision.schema.json
│   └── code-change-engine.openapi.json
└── tasks.md
```

### Source Code (repository root)

```text
contracts/
├── verification-profile.schema.json
├── code-change-revision.schema.json
└── code-change-engine.openapi.json

backend/app/code_change/                              # Control-plane Code-Change Engine (AST-blocked from runtime)
├── __init__.py
├── models.py                                         # VerificationProfile, CodeChangeBudget, DiffGuard*, VerificationReport, ReviewVerdict, LlmCallTelemetry, PatchProposal, CodeChangeRevision
├── diff_guard.py                                     # Deterministic DiffScopeGuard (scope, budget, secrets, sinks, destructive DDL, test deletion)
├── verification.py                                   # VerificationRunnerPort, SubprocessTier1Runner, LocalDockerComposeTier2Runner, GitHubActionsTier2Runner, VerificationOrchestrator
├── reviewers.py                                      # CodeDiffReviewerPort, DeterministicSecurityDiffReviewer, DeterministicOptimizationDiffReviewer, LlmDiffReviewerAdapter
├── store.py                                          # Append-only SqliteCodeChangeStore (WAL + immutability triggers)
└── engine.py                                         # PatchGeneratorPort, LlmPatchGeneratorAdapter, CodeChangeEngine (apply/rollback, guard, verify, review, bounded self-repair, budget cap)

backend/tests/
├── contract/test_code_change_contracts.py
├── unit/test_diff_scope_guard.py
├── unit/test_verification_orchestrator.py
├── unit/test_code_change_engine.py
├── security/test_code_change_security.py
├── integration/test_code_change_e2e.py
├── integration/test_runtime_boundary.py              # Extended: block backend.app.code_change from runtime dirs
└── evals/test_code_change_eval_suite.py

evals/reports/
└── 010-governed-code-change-engine.md
```

**Structure Decision**: Isolate `backend/app/code_change/` strictly within the control plane alongside `backend/app/repo_registry/` (`009`), exposing clean ports so `011` consumes immutable `ready_for_pr` `CodeChangeRevision` bundles directly and `012` mounts revision inspection and runs cleanly via FastAPI.

## Complexity Tracking

No Constitution violations introduced; all patch generation, deterministic diff guards, sandboxed Tier 1/Tier 2 verification, reviewers, and append-only revision storage build cleanly on Python stdlib with zero mandatory external dependencies.

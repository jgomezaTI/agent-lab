# Quickstart Validation Guide: Governed Code-Change Engine & Multi-Tier Local/CI Verification (`010`)

**Feature**: `010-governed-code-change-engine-and-sandbox-ci`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python `3.12+` with project virtualenv (`.venv/bin/python`)
- `git` CLI on `PATH`
- Zero external network access or live LLM keys required for offline CI suites

## 1. Contract Validation

```bash
.venv/bin/python -m unittest backend/tests/contract/test_code_change_contracts.py
```

**Expected**: 100% byte-for-byte parity between `specs/010-.../contracts/` and `contracts/`, `additionalProperties: false`, and valid OpenAPI 3.1 `$ref` / `requestBody` definitions.

## 2. Deterministic `DiffScopeGuard` & Security Suites (`SC-001`)

```bash
.venv/bin/python -m unittest \
  backend/tests/unit/test_diff_scope_guard.py \
  backend/tests/security/test_code_change_security.py
```

**Expected**: `100%` of injected out-of-scope edits, `forbidden_paths` edits, hardcoded secrets, unsafe PHP/Python/JS sinks (`shell_exec`, raw SQL), destructive DDL (`DROP TABLE`/`TRUNCATE`/`DELETE` without `WHERE`), and unauthorized test deletions are blocked fail-closed before execution or PR readiness.

## 3. Tier 1 / Tier 2 Verification, Self-Repair & Budget Ceilings (`SC-002`, `SC-003`, `SC-004`)

```bash
.venv/bin/python -m unittest \
  backend/tests/unit/test_verification_orchestrator.py \
  backend/tests/unit/test_code_change_engine.py \
  backend/tests/integration/test_code_change_e2e.py \
  backend/tests/integration/test_runtime_boundary.py \
  backend/tests/evals/test_code_change_eval_suite.py
```

**Expected**:
- `SC-002`: Tier 1 runs in sanitized env within timeout (`<= 120s`, stripping secrets and terminating hung tests as `timed_out`); `tier2_runner="none"` passes cleanly while enabled `local_docker_compose`/`github_actions_ci` failures block `ready_for_pr` 100% of the time.
- `SC-003`: Controlled unit-test failure recovers in iteration 2 within `max_cost_usd`; unresolvable defects escalate to `needs_human_intervention` and spend caps halt cleanly at `budget_exhausted`.
- `SC-004`: Immutable revisions carry verifiable SHA-256 `diff_digest`, `base_commit_sha`, per-role LLM telemetry, and structured `trace_id` audit logs; report written to `evals/reports/010-governed-code-change-engine.md`.

## 4. Full Regression Gate (`001`–`010`)

```bash
.venv/bin/pytest -q
```

**Expected**: All `001`–`010` suites pass with zero regressions and AST isolation enforced on `backend/app/code_change/`.

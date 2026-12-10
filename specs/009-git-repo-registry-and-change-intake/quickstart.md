# Quickstart Validation Guide: Git Repository Registry, Encrypted App Vault & Change Intake Routing (`009`)

**Feature**: `009-git-repo-registry-and-change-intake`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python `3.12+` with project virtualenv (`.venv/bin/python`)
- `git` CLI available on `PATH` (Git `2.31+` for `GIT_CONFIG_COUNT` in-memory credential injection)
- Zero external network access required for automated validation

## 1. Contract Validation

Validate all `009` JSON Schemas (`additionalProperties: false`) and the OpenAPI 3.1 contract:

```bash
.venv/bin/python -m unittest backend/tests/contract/test_repo_registry_and_vault_contracts.py
```

**Expected**: 100% schema/contract checks PASS; literal credentials and protected-branch write overrides fail schema/domain validation.

## 2. Unit & Security Suites (`SC-001`, `SC-002`, `SC-003`)

Run unit tests for repository registration, `forbidden_paths` precedence, `EncryptedSqliteVaultBackend` envelope encryption, `GitWorkspaceManager` + `repository-mapper`, and `ChangeIntakeRouter`:

```bash
.venv/bin/python -m unittest \
  backend/tests/unit/test_vault_service.py \
  backend/tests/unit/test_repo_registry_and_workspace.py \
  backend/tests/unit/test_change_intake_router.py \
  backend/tests/security/test_vault_and_repo_security.py
```

**Expected**:
- `SC-001`: 100% of plaintext secret URLs/payloads, HTTP URLs in `production_mode`, and direct writes to `master`/`main`/`testing` rejected fail-closed.
- `SC-002`: `0` plaintext occurrences in `vault.db`, API responses, or audit logs; `100%` cross-tenant access attempts denied with `403` and audit trail.
- `SC-003`: Isolated feature-branch workspace created from a local bare Git repo, static `ApplicationGraph` generated with exact `base_commit_sha`, `0` tokens written to `.git/config`, and `100%` temporary workspace cleanup on success and error.

## 3. Integration, AST Runtime Boundary & Intake Evaluation (`SC-004`)

Verify end-to-end intake-to-workspace integration, AST isolation (`repo_registry` never imported by runtime planes), and `>= 95%` routing accuracy on the intake evaluation dataset:

```bash
.venv/bin/python -m unittest \
  backend/tests/integration/test_repo_registry_intake_e2e.py \
  backend/tests/integration/test_runtime_boundary.py \
  backend/tests/evals/test_change_intake_eval_suite.py
```

**Expected**:
- `SC-004`: Routing accuracy `>= 95%` across `knowledge_query`, `mcp_operation`, and `product_code_change` scenarios; report emitted to `evals/reports/009-git-repo-registry-and-change-intake.md`.
- `100%` of state transitions emit immutable structured JSON audit records correlated by `trace_id` with `before_digest`/`after_digest`.

## 4. Full Regression Gate (`001`–`009`)

```bash
.venv/bin/python -m unittest discover -s backend/tests -p "test_*.py"
```

**Expected**: All existing `001`–`008` tests (`196+`) plus all new `009` suites pass with zero regressions.

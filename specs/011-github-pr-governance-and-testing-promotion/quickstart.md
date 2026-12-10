# Quickstart Validation Guide: GitHub PR Governance, Dev-Server `/gitPull`, `FrontReviewer` & Production Promotion (`011`)

**Feature**: `011-github-pr-governance-and-testing-promotion`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python `3.12+` with project virtualenv (`.venv/bin/python`)
- `git` CLI on `PATH`
- Zero external network calls or browser binaries required for deterministic offline CI validation

## 1. Contract Validation

```bash
.venv/bin/python -m unittest backend/tests/contract/test_pr_governance_contracts.py
```

**Expected**: 100% byte-for-byte parity between `specs/011-.../contracts/` and `contracts/`, strict `additionalProperties: false`, and complete OpenAPI 3.1 `$ref` / `requestBody` integrity.

## 2. Protected-Branch Push Guard, Dev-Server `/gitPull`, `FrontReviewer` & Promotion Gate (`SC-001`–`SC-005`)

```bash
.venv/bin/python -m unittest \
  backend/tests/unit/test_dev_server_and_front_reviewer.py \
  backend/tests/unit/test_pr_governance_and_promotion.py \
  backend/tests/security/test_pr_governance_security.py \
  backend/tests/integration/test_pr_governance_e2e.py \
  backend/tests/integration/test_runtime_boundary.py \
  backend/tests/evals/test_pr_governance_eval_suite.py
```

**Expected**:
- `SC-001`: `100%` of direct pushes and `force-push` attempts to `master`, `main`, or `testing` blocked before Git executes.
- `SC-002`: Both `auto_http` and `manual_assisted` `/gitPull` deployments and functional HTTP/API probes pass deterministically while SSRF/private/metadata URLs are blocked `100%`.
- `SC-003`: `FrontReviewerAgent` triggers automatically on `100%` of frontend diffs, marks `skipped_not_applicable` on `100%` of backend-only diffs, handles `dom_only_fallback` cleanly, and blocks `100%` of injected JS console/HTTP 500/layout failures.
- `SC-004`: `100%` of `testing → master` violations (self-approval 4-eyes, failing/missing probes or `FrontReviewer`, failing CI, or post-approval `head_sha` TOCTOU drift) rejected fail-closed with structured audit logs.
- `SC-005`: Governed rollback produces a clean `git revert` PR (`0` force-pushes) and dispatches redacted notifications; reproducible report written to `evals/reports/011-pr-governance-and-front-reviewer.md`.

## 3. Full Regression Gate (`001`–`011`)

```bash
.venv/bin/pytest -q
```

**Expected**: All `001`–`011` suites pass with zero regressions and AST isolation enforced on `backend/app/pr_governance/`.

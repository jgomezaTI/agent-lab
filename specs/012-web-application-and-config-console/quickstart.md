# Quickstart Validation Guide: Unified Web Application & Configuration Console (`012`)

**Feature**: `012-web-application-and-config-console`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python `3.12+` with `.venv` containing web extras (`pip install -e ".[dev,web]"`)
- Node `20+` / `22+` and `npm` for building and testing `frontend/`
- Zero live external SaaS credentials required for automated tests

## 1. Contract & Backend API Suites (`SC-001`–`SC-006`)

```bash
.venv/bin/python -m unittest \
  backend/tests/contract/test_web_api_contracts.py \
  backend/tests/unit/test_web_api_auth_and_config.py \
  backend/tests/unit/test_web_api_changes_audit_chat.py \
  backend/tests/security/test_web_api_security.py \
  backend/tests/integration/test_web_app_e2e.py \
  backend/tests/integration/test_runtime_boundary.py \
  backend/tests/evals/test_web_app_eval_suite.py
```

**Expected**:
- `SC-001`: Zero-CLI workflows for products, Git repos, Vault secrets, manuals, and MCP servers/kill-switch pass end-to-end via `/api/v1/*`.
- `SC-002`: `0` raw Vault secrets in any API response or exported audit bundle.
- `SC-003`: `100%` of logins, denials, config edits, Vault rotations, PR approvals, promotions, and rollbacks appear in `/api/v1/audit/events` and JSONL/CSV exports (`PUT`/`PATCH`/`DELETE` return `405`).
- `SC-004`: `100%` of unauthorized roles, cross-tenant requests, missing CSRF tokens, self-approvals (4-eyes), stale `version_token` (`409`), and stale `expected_head_sha` (`409`) blocked server-side.
- `SC-005`: Strict CSP/X-Frame-Options/X-Content-Type-Options headers verified and `/healthz` + `/readyz` return `200`.
- `SC-006`: Live Chat Playground & `masclientadmin` widget proxy requests return verified citations and clickable `trace_id`.

## 2. Frontend Build & Component Verification (`SC-005`)

```bash
cd frontend && npm ci && npm run typecheck && npm run test && npm run build
```

**Expected**: TypeScript compiles with `0` errors, Vitest component/XSS/4-eyes tests pass, and `frontend/dist/index.html` + hashed JS/CSS bundle builds cleanly.

## 3. Local Run (Single Unified Server)

```bash
AGENTLAB_VAULT_MASTER_KEY="local-dev-master-key-at-least-32-chars" \
AGENTLAB_WEB_SESSION_SECRET="local-dev-session-secret-32-chars-min" \
.venv/bin/uvicorn backend.app.web_api.main:app --host 127.0.0.1 --port 8090
```

Open `http://127.0.0.1:8090` in the browser (serves both the React SPA and `/api/v1/*`).

## 4. Full Regression Gate (`001`–`012`)

```bash
.venv/bin/pytest -q
```

**Expected**: All `001`–`012` suites pass with zero regressions and AST isolation preserved.

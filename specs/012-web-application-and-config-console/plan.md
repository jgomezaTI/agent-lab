# Implementation Plan: Unified Web Application & Configuration Console

**Branch**: `012-web-application-and-config-console` | **Date**: 2026-12-10 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/012-web-application-and-config-console/spec.md` and architectural research in [research.md](./research.md).

## Summary

Deliver Scenario 3 — AgentLab's complete, zero-CLI **Unified Web Application** (`backend/app/web_api/` in FastAPI + `frontend/` SPA in React/TypeScript/Vite/Tailwind CSS + `deploy/Dockerfile.web` & `deploy/docker-compose.staging.yml` integration) built as a thin transport and visual layer directly over `005`–`011` while keeping `packages/repository-mapper` and core domain libraries 100% dependency-free and AST-isolated:

1. **Unified FastAPI Backend (`backend/app/web_api/`)**:
   - OIDC/SSO Bearer JWT (`006`) + HMAC-SHA256 signed `HttpOnly` cookie sessions (`WebSessionManager`) + synchronizer CSRF protection + strict RBAC (`end_user`, `customer_admin`, `operator`, `approver`, `auditor`, `platform_admin`) + `(tenant_id, product_id)` isolation.
   - Strict HTTP security headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`) and global secret-redacting error handler.
   - Versioned `/api/v1/*` routers wrapping Products, Git Repositories (`009`), Write-Only Vault Secrets + *Test Connection* (`009`), Manuals & Quarantine Remediation (`005`–`007`), MCP Gateway Servers/Quotas/Kill-Switch (`007`), Code-Change Queue / Diffs / `/gitPull` / `FrontReviewer` Screenshots / 4-Eyes Anti-TOCTOU PR Promotion / `git revert` Rollback (`009`–`011`), Append-Only Audit Explorer & JSONL/CSV Exporter (`Constitution v1.1.0`), and Live Chat Playground + `masclientadmin` Widget Proxy (`POST /api/v1/chat`).
2. **React + TypeScript + Vite + Tailwind CSS Configuration Console SPA (`frontend/`)**:
   - `LoginPage` + 7 authenticated console views (`8` pages total): **Overview**, **Products & Git Repos**, **Write-Only Vault Manager** (zero raw secret exposure, zero `localStorage` secrets), **Manuals & MCP Gateway**, **Code Changes / XSS-Safe Diffs / `FrontReviewer` Screenshot Gallery / 4-Eyes Approvals**, **Audit Explorer (JSONL/CSV)**, and **Live Chat Playground**.
   - Zero `dangerouslySetInnerHTML`, optimistic `version_token` `409` reload prompts, degraded-connector status banners, and automatic `401` re-auth handling.
3. **Containerized Deployment & Full Verification (`deploy/`)**:
   - Multi-stage `deploy/Dockerfile.web` building `frontend/dist` and serving SPA + `/api/v1/*` from a single FastAPI/Uvicorn container with `/healthz` and `/readyz`, wired into `deploy/docker-compose.staging.yml`.
   - Comprehensive backend contract, unit, security (RBAC/CSRF/4-eyes/TOCTOU/zero-secret/CSP), E2E, AST runtime-boundary, frontend TypeScript/Vitest/Vite build, and reproducible `SC-001`–`SC-006` eval suites.

## Technical Context

**Language/Version**: Python 3.12+ (FastAPI + Uvicorn in optional `[project.optional-dependencies] web`) & TypeScript 5.x + React 19 + Vite 6 + Tailwind CSS v4 (verified locally on Node `v22.22.1`, npm `9.2.0`).  
**Primary Dependencies**:
- Core packages (`001`–`011`, `repository-mapper`): **zero mandatory dependencies** (`pyproject.toml` `dependencies = []`).
- Web optional extra (`web`): `fastapi>=0.115`, `uvicorn[standard]>=0.32`, `httpx>=0.27`.
- Frontend (`frontend/`): `react`, `react-dom`, `lucide-react`, `vite`, `tailwindcss`, `typescript`, `vitest`, `@testing-library/react`.  
**Storage**: Reuses all existing SQLite WAL stores (`audit.db`, `vault.db`, `repo_registry.db`, `code_changes.db`, `pr_governance.db`, `knowledge.db`, `gateway.db`) plus lightweight `web_products` / `web_mcp_servers` catalog tables in `web_console.db`.  
**Testing**: `unittest` + `fastapi.testclient.TestClient` across contract, unit, security, integration, AST boundary, and `SC-001`–`SC-006` evals + `npm run typecheck`, `npm run test` (Vitest), and `npm run build` in `frontend/`.  
**Target Platform**: Linux server / Docker Compose (`deploy/Dockerfile.web`, `deploy/docker-compose.staging.yml`).  
**Constraints**:
- Extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): add `backend.app.web_api` and `web_api` to `forbidden_prefixes` for all runtime directories.
- Zero raw Vault secrets in any API response, frontend bundle/state, `localStorage`, or audit export (`SC-002`).
- Zero `dangerouslySetInnerHTML` anywhere in `frontend/src/` (`SC-005`).
- `PUT`/`PATCH`/`DELETE` on `/api/v1/audit/*` strictly return `405 Method Not Allowed` (`US4/AC2`).  
**Scale/Scope**: Full zero-CLI Web Application & SPA over all `005`–`011` services (native mobile apps and multi-region active-active DB replication remain out of scope).

## Constitution Check (`v1.1.0`)

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 3 strict contracts (`web-session.schema.json`, `web-chat.schema.json`, `web-application.openapi.json`) with `additionalProperties: false`; FastAPI layer wraps existing hexagonal services without duplicating domain logic. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | `packages/repository-mapper` stays 100% isolated; `backend.app.web_api` blocked from runtime packages via AST boundary test. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Every endpoint enforces `WebSessionContext` RBAC + `tenant_ids` isolation + CSRF + Vault write-only rules; `masclientadmin` widget proxy authenticates via Vault secret and never trusts browser-supplied roles. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Visual 4-eyes `master` promotion sends exact `expected_head_sha`, disables self-approval in UI AND blocks `403` server-side; rollback uses non-destructive `git revert`. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Strict CSP header (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), zero `dangerouslySetInnerHTML`, optimistic concurrency `409`, global redacted error handler. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility (`v1.1.0`)** | Dedicated append-only Audit Explorer & JSONL/CSV Exporter backed by `SqliteStructuredAuditStore` recording 100% of web logins, RBAC denials, config mutations, Vault rotations, chat turns, PR actions, and rollbacks; reproducible `evals/reports/012-web-application-and-console.md`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Single multi-stage Docker container (`deploy/Dockerfile.web`) serves both FastAPI `/api/v1/*` and built Vite SPA; zero mandatory dependencies added to core libraries. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/012-web-application-and-config-console/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── checklists/requirements.md
├── contracts/
│   ├── web-session.schema.json
│   ├── web-chat.schema.json
│   └── web-application.openapi.json
└── tasks.md
```

### Source Code (repository root)

```text
pyproject.toml                                        # Add optional [project.optional-dependencies] web = [fastapi, uvicorn, httpx]

contracts/
├── web-session.schema.json
├── web-chat.schema.json
└── web-application.openapi.json

backend/app/
├── audit/
│   └── structured.py                                 # Extended: from_ts/to_ts range filters + export_csv(...)
│
└── web_api/                                          # Unified FastAPI Web Backend (AST-blocked from runtime)
    ├── __init__.py
    ├── config.py                                     # WebApiConfig
    ├── auth.py                                       # WebSessionContext, WebSessionManager (OIDC JWT + signed cookie + CSRF + widget proxy auth)
    ├── security.py                                   # SecurityHeadersMiddleware (CSP, X-Frame-Options, nosniff) + redacted exception handlers
    ├── container.py                                  # WebAppServices wiring 005-011 hexagonal services + web product/MCP catalog store
    ├── schemas.py                                    # Strict Pydantic v2 request/response models (extra="forbid")
    ├── routers/
    │   ├── __init__.py
    │   ├── auth.py                                   # /healthz, /readyz, /api/v1/auth/*
    │   ├── config_admin.py                           # /api/v1/products, /api/v1/repositories, /api/v1/vault/secrets, /api/v1/manuals, /api/v1/mcp/servers
    │   ├── changes.py                                # /api/v1/changes, /dev-deploy, /dev-verify, /front-review, screenshots, /pull-requests/{id}/promote|reject|rollback
    │   ├── audit.py                                  # GET /api/v1/audit/events, GET /api/v1/audit/export?format=jsonl|csv (append-only)
    │   └── chat.py                                   # POST /api/v1/chat (Live Playground & masclientadmin widget proxy)
    ├── app.py                                        # create_web_app(...) + static frontend/dist SPA serving
    └── main.py                                       # Uvicorn entrypoint (`app = create_web_app(...)`)

frontend/                                             # React 19 + TypeScript + Vite + Tailwind CSS SPA
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
└── src/
    ├── main.tsx
    ├── index.css
    ├── api/client.ts                                 # Cookie + X-CSRF-Token fetch client (0 localStorage secrets, 401/409 handling)
    ├── types/api.ts                                  # Strongly typed DTOs mirroring OpenAPI
    ├── components/
    │   ├── Layout.tsx                                # Sidebar navigation, role badge, degraded-connector banner
    │   ├── DiffViewer.tsx                            # XSS-safe escaped unified diff renderer (0 dangerouslySetInnerHTML)
    │   └── FrontReviewGallery.tsx                    # Screenshot gallery + console/network/visual findings panel
    ├── pages/
    │   ├── LoginPage.tsx
    │   ├── OverviewPage.tsx
    │   ├── ReposAndProductsPage.tsx                  # Products, Git repos (master/testing, allowed_paths, /gitPull, FrontReviewer routes)
    │   ├── VaultPage.tsx                             # Strict write-only Vault secret form + Test Connection badges
    │   ├── ManualsAndMcpPage.tsx                     # Manual upload/quarantine/retire + MCP servers/quotas/kill-switch
    │   ├── ChangesWorkspacePage.tsx                  # Queue, DiffViewer, /gitPull, FrontReviewGallery, 4-eyes Promote/Reject/Rollback
    │   ├── AuditExplorerPage.tsx                     # Constitution v1.1.0 immutable log filters + JSONL/CSV export
    │   └── ChatPlaygroundPage.tsx                    # Live grounded chat + citations + clickable trace_id -> Audit Explorer
    ├── App.tsx
    └── __tests__/
        └── AppSecurityAndFlows.test.tsx              # Vitest tests: XSS-safe DiffViewer, 4-eyes self-approval disabled, Vault write-only

deploy/
├── Dockerfile.web                                    # Multi-stage Node 22 SPA build + Python FastAPI/Uvicorn server
└── docker-compose.staging.yml                        # Extended: add web-console service with /healthz & /readyz

backend/tests/
├── contract/test_web_api_contracts.py
├── unit/test_web_api_auth_and_config.py
├── unit/test_web_api_changes_audit_chat.py
├── security/test_web_api_security.py
├── integration/test_web_app_e2e.py
├── integration/test_runtime_boundary.py              # Extended: block backend.app.web_api from runtime dirs
└── evals/test_web_app_eval_suite.py

evals/reports/
└── 012-web-application-and-console.md
```

## Complexity Tracking

Introducing FastAPI/Uvicorn strictly under `[project.optional-dependencies] web` and React/Vite/Tailwind under `frontend/` fulfills `012` spec requirements while keeping core domain modules (`001`–`011`) and `packages/repository-mapper` 100% zero-dependency and AST-isolated.

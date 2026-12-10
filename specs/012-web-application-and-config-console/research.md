# Phase 0 Architectural Research: Unified Web Application & Configuration Console (`012`)

**Feature**: `012-web-application-and-config-console`  
**Date**: 2026-12-10  
**Constitution Baseline**: `v1.1.0`

## 1. Thin FastAPI Transport Layer Preserving Core Zero-Dependency Invariant

- **Decision**: Add an optional dependency group `[project.optional-dependencies] web = ["fastapi>=0.115", "uvicorn[standard]>=0.32", "httpx>=0.27"]` in `pyproject.toml`, keeping `[project] dependencies = []` so `packages/repository-mapper` and core domain modules (`001`–`011`) retain zero mandatory third-party dependencies. Implement `backend/app/web_api/` as a thin FastAPI transport layer delegating 100% of business logic, Vault encryption, RBAC, 4-eyes checks, and audit persistence to existing hexagonal services (`005`–`011`).
- **Rationale**: Reuses every tested security boundary and domain invariant without duplication, makes `012` immediately testable offline via `fastapi.testclient.TestClient`, and preserves AST isolation (`backend/app/web_api` added to `forbidden_prefixes` in `test_runtime_boundary.py`).
- **Alternatives Considered**:
  - Stdlib `http.server` / WSGI for the entire Web App: rejected because `012` spec explicitly specifies FastAPI + Uvicorn for OpenAPI 3.1 validation, clean dependency injection, streaming exports, and SPA asset serving.

## 2. Authentication, Signed Sessions, CSRF & Strict Security Headers

- **Decision**: Support two first-class authentication modes behind `WebSessionManager` (`backend/app/web_api/auth.py`):
  1. **OIDC/SSO Bearer JWT (`006` `OidcJwksTokenVerifier`)**: validates RS256 signature, issuer, audience, and expiry, projecting claims into `WebSessionContext`.
  2. **Signed Cookie Web Session (`agentlab_session`)**: HMAC-SHA256 signed JSON session cookie (`HttpOnly`, `SameSite=Lax`, `Secure=True` when `production_mode=True`) issued by `POST /api/v1/auth/login` (backed by OIDC callback or configured local dev accounts when `production_mode=False`). Every cookie-authenticated mutating request (`POST`/`PUT`/`PATCH`/`DELETE`) MUST present matching `X-CSRF-Token` header equal to the session's `csrf_token` (double-submit / synchronizer pattern), returning `403 Forbidden` if missing or mismatched.
  - Every HTTP response carries strict headers via `SecurityHeadersMiddleware`:
    - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`
- **Rationale**: Eliminates XSS script execution in diff/manual views, blocks CSRF on cookie sessions, and never stores secrets or session tokens in `localStorage` (`SC-002`, `SC-005`).

## 3. Frontend Stack Alignment (`frontend/` — React + TypeScript + Vite + Tailwind CSS)

- **Decision**: Scaffold `frontend/` using **React 19 + TypeScript + Vite + Tailwind CSS** (verified locally with Node `v22.22.1` and `npm 9.2.0`), matching MAS-Consultores' modern stack (`mas-ticketera`).
  - Zero `dangerouslySetInnerHTML` anywhere in the codebase — `git diff` hunks, verification logs, manuals, and chat citations render purely as escaped React text nodes (`SC-005`).
  - Zero secret values written to `localStorage` or `sessionStorage`; Vault write inputs clear immediately after `POST`/`PUT` and only display `VaultSecretMetadata` (`SC-002`).
  - Frontend build (`npm run build`) compiles to `frontend/dist/`, which FastAPI serves statically with SPA history fallback so a single container (`deploy/Dockerfile.web`) serves both `/api/v1/*` and the SPA cleanly.
- **Rationale**: Single deployable unit in Docker Compose (`web-console` service), zero CORS friction in production, and identical frontend ergonomics to MAS-Consultores' existing apps.

## 4. Mandatory Structured Audit Log Explorer & JSONL/CSV Exporter (Constitution `v1.1.0`)

- **Decision**: Extend `SqliteStructuredAuditStore.query_events(...)` (`009`) with optional `from_ts` and `to_ts` UTC range filters and CSV export helper, and expose read-only `GET /api/v1/audit/events` and `GET /api/v1/audit/export?format=jsonl|csv` scoped strictly to caller's `tenant_id` (or cross-tenant only for `platform_admin` / `auditor` scoped to authorized `tenant_ids`). Never expose `PUT`/`PATCH`/`DELETE` routes on `/api/v1/audit/*` (FastAPI returns `405 Method Not Allowed`, reinforced by SQLite `ABORT` triggers).
- **Rationale**: Satisfies `FR-005` and `SC-003` with true end-to-end append-only immutability across web logins, RBAC denials, Vault rotations, config edits, chat turns, code-change runs, PRs, 4-eyes approvals, and rollbacks.

## 5. `masclientadmin` Embedded Chat Widget Compatibility (`POST /api/v1/chat`)

- **Decision**: `POST /api/v1/chat` accepts both authenticated Web Playground requests (`WebSessionContext`) and `masclientadmin` widget proxy requests (`/local/masclientadmin/chat/host/proxy/chat.php`) authenticated via HMAC/Bearer widget secret resolved from `SecretVaultService` (`secret://<tenant_id>/widget_proxy_secret`). Server-side policy strictly derives `tenant_id`, `product_id`, and `role` from the verified session or signed widget assertion — **never** trusting raw browser-submitted role escalation fields (`US5/AC2`). Responses return `answer`, `status` (`answered` | `insufficient_evidence` | `change_request_queued`), `citations[]`, `change_request_id` (if routed to `009`), `trace_id`, and `estimated_cost_usd`.
- **Rationale**: Enables both instant testing in the Web Console Playground and drop-in wiring to `masclientadmin`'s existing chat widget (`SC-006`).

# Phase 1 Data Model: Unified Web Application & Configuration Console (`012`)

**Feature**: `012-web-application-and-config-console`  
**Date**: 2026-12-10

## 1. Web Layer Entities

### 1.1 `WebSessionContext`
Authenticated user session derived from OIDC/SSO JWT or HMAC-SHA256 signed `HttpOnly` cookie.

| Field | Type | Validation / Rules |
|---|---|---|
| `actor_id` | `str` | Non-empty unique caller identifier |
| `email` | `str` | Authenticated user email (masked in public logs) |
| `roles` | `tuple[str, ...]` | Subset of `{"end_user", "customer_admin", "operator", "approver", "auditor", "platform_admin"}` |
| `tenant_ids` | `tuple[str, ...]` | Authorized tenant scopes (non-empty) |
| `product_ids` | `tuple[str, ...]` | Authorized product scopes (`("*")` for tenant-wide admins) |
| `csrf_token` | `str` | Per-session CSPRNG hex token verified on cookie mutations |
| `auth_method` | `str` | `"oidc_jwt"` \| `"signed_cookie"` \| `"widget_proxy"` |
| `expires_at` | `str` | UTC ISO-8601 expiry timestamp (enforced fail-closed → `401`) |

### 1.2 `ProductRecord`
Lightweight web-console product catalog record keyed by `(tenant_id, product_id)` tying together manuals, MCP servers, Git repositories, and Vault secrets.

| Field | Type | Rules |
|---|---|---|
| `product_id` | `str` | Pattern `^[a-z0-9][a-z0-9._-]{1,63}$` |
| `tenant_id` | `str` | Owner tenant |
| `display_name` | `str` | Human-friendly product name (e.g. `"MAS Client Admin"`) |
| `description` | `str` | Product summary |
| `status` | `str` | `"active"` \| `"disabled"` |
| `version_token` | `str` | Optimistic concurrency token (`409` on mismatch) |
| `created_at` / `updated_at` | `str` | UTC ISO-8601 |

### 1.3 `VaultSecretMetadata` (alias `WebVaultSecretView`, Strict Write-Only Projection)
Projection returned by `GET/POST /api/v1/vault/secrets`, `PUT /api/v1/vault/secrets/rotate`, and `POST /api/v1/vault/secrets/revoke`. **NEVER includes `secret_value`.** Because `secret_ref` contains `://` and `/` characters, rotate/revoke/test-connection endpoints accept `secret_ref` in the strict JSON request body rather than as a URL path segment.

| Field | Type | Rules |
|---|---|---|
| `secret_ref` | `str` | `^secret://[A-Za-z0-9._-]+/[A-Za-z0-9._/-]+$` |
| `tenant_id` | `str` | Owner tenant |
| `product_id` | `str` | Product id or `"*"` |
| `provider` | `str` | `"github"` \| `"moodle"` \| `"litellm"` \| `"dev_server"` \| `"slack"` \| `"siem"` \| `"generic"` |
| `configured` | `bool` | `status == "active"` |
| `version` | `int` | Monotonic rotation version |
| `value_digest` | `str` | `sha256:<hex>` fingerprint |
| `status` | `str` | `"active"` \| `"revoked"` |
| `last_rotated_by` | `str` | Actor id |
| `last_rotated_at` | `str` | UTC ISO-8601 |
| `last_health_check` | `dict \| None` | Optional `{ok: bool, detail: str, checked_at: str}` from *Test Connection* |

### 1.4 `WebConfigMutationReceipt`
Uniform envelope returned for administrative mutations (`POST`/`PUT`/`PATCH`/`DELETE`).

| Field | Type | Rules |
|---|---|---|
| `resource_id` | `str` | Mutated entity id |
| `version_token` | `str \| None` | New optimistic concurrency token if applicable |
| `audit_event_id` | `str` | `aud_<16-hex>` persisted in `SqliteStructuredAuditStore` |
| `trace_id` | `str` | Forensic trace correlation id |
| `updated_at` | `str` | UTC ISO-8601 |
| `data` | `dict[str, Any]` | Redacted non-sensitive updated resource |

### 1.5 `WebChatRequest` & `WebChatResponse`
Governed chat contract shared by the SPA Chat Playground and `masclientadmin`'s embedded widget proxy.

- **Request**: `product_id`, `message` (`1..4000` chars), optional `tenant_id` (must match caller's authorized `tenant_ids`), optional `channel` (`"web_playground"` | `"masclientadmin_widget"`), optional `conversation_id`, optional `simulated_role` (strictly capped at or below caller's own server-side role — never allows privilege escalation, and ignored for `masclientadmin_widget`), optional `confirmation_token` (to confirm an assisted operation).
- **Response**: `answer`, `status` (`"answered"` | `"insufficient_evidence"` | `"change_request_queued"` | `"confirmation_required"` | `"denied"`), `citations[]` (`document_id`, `version`, `section`, `excerpt`), `change_request_id` (`str | None`), `pending_confirmation` (`{confirmation_token, action_summary, target_entity} | None`), `trace_id`, `estimated_cost_usd`, `latency_ms`.

### 1.6 `StructuredAuditRecord` (Constitution `v1.1.0`)
Directly backed by `009`'s append-only `SqliteStructuredAuditStore` (`backend/app/audit/structured.py`: `event_id`, `timestamp`, `trace_id`, `actor_id`, `role`, `tenant_id`, `product_id`, `action`, `resource_type`, `resource_id`, `outcome`, `before_digest`, `after_digest`, `redacted_metadata`), extended with `from_ts` / `to_ts` UTC range filters and `export_csv(...)` alongside `export_jsonl(...)`.

## 2. RBAC Permission Matrix (`/api/v1/*`)

| Route Group | `end_user` | `auditor` | `operator` | `customer_admin` | `approver` | `platform_admin` |
|---|---|---|---|---|---|---|
| `GET /healthz`, `/readyz` | Public | Public | Public | Public | Public | Public |
| `POST /api/v1/auth/login`, `/logout`, `GET /me`, `GET /connectors/health` | Own | Own | Own | Own | Own | Own |
| `GET/POST/PATCH/DELETE /api/v1/products`, `/repositories`, `/repositories/{id}/scan` | Deny (`403`) | Read | Read/Write | Read/Write (own tenant) | Read | Read/Write |
| `GET/POST /api/v1/vault/secrets`, `PUT .../rotate`, `POST .../revoke`, `POST .../test-connection` | Deny (`403`) | Deny (`403`) | Write-Only Meta | Write-Only Meta (own tenant) | Deny (`403`) | Write-Only Meta |
| `GET/POST /api/v1/manuals` (`remediate`/`retire`), `GET/POST/PATCH /api/v1/mcp/servers`, `/kill-switch` | Deny (`403`) | Read | Read/Write | Read/Write (own tenant) | Read | Read/Write |
| `GET/POST /api/v1/changes`, `/run`, `/dev-deploy`, `/dev-verify`, `/front-review`, `/open-pr` | Create/Read own | Read | Full | Full (own tenant) | Read | Full |
| `POST /api/v1/pull-requests/{id}/merge-testing`, `/open-promotion` | Deny (`403`) | Deny (`403`) | Allowed | Allowed (own tenant) | Allowed | Allowed |
| `POST /api/v1/pull-requests/{id}/promote`, `/reject` | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | **4-Eyes Only** | **4-Eyes Only** |
| `POST /api/v1/pull-requests/{id}/rollback` | Deny (`403`) | Deny (`403`) | Deny (`403`) | Deny (`403`) | Allowed | Allowed |
| `GET /api/v1/audit/events`, `/audit/export` | Deny (`403`) | **Read/Export** | Read/Export | Read/Export (own tenant) | Read/Export | Read/Export |
| `PUT/PATCH/DELETE /api/v1/audit/*` | `405` | `405` | `405` | `405` | `405` | `405` |
| `POST /api/v1/chat` | Allowed (own tenant) | Allowed | Allowed | Allowed | Allowed | Allowed |

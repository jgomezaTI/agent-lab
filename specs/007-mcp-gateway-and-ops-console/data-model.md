# Data Model: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Feature**: `007-mcp-gateway-and-ops-console`  
**Date**: 2026-12-09  
**Contracts**: [contracts/](./contracts/)

## 1. Unified MCP Gateway & Tool Registry (`backend/app/gateway/`)

### 1.1 `RegisteredUpstreamServer` (`FR-001`, `FR-002`, `FR-005`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `server_id` | `string` | Yes | `^[a-z0-9][a-z0-9_.-]{2,63}$` unique identifier (e.g., `srv_knowledge_mcp`). |
| `display_name` | `string` | Yes | Human-readable server name (`len >= 2`). |
| `transport_type` | `enum` | Yes | `mcp_http \| rest \| internal`. |
| `endpoint_url` | `string \| null` | Conditional | Required for `mcp_http` and `rest` (MUST be `https://` in `production_mode=True`). |
| `target_audience` | `string` | Yes | Downstream audience claim minted on token exchange (never raw caller token passthrough, `FR-003`). |
| `allowed_tenants` | `array<string>` | Yes | Non-empty tenant allowlist (`["*"]` allowed only for shared platform Knowledge/Ops services with downstream tenant enforcement). |
| `allowed_products` | `array<string>` | Yes | Non-empty product allowlist (`["*"]` or explicit product IDs). |
| `allowed_tools` | `array<string>` | Yes | Explicit tool allowlist (`[]` denies all tools by default; no wildcard `*` for tool names unless explicitly registered as individual capabilities). |
| `status` | `enum` | Yes | `active \| degraded \| disabled \| revoked`. |
| `timeout_seconds` | `number` | Yes | Per-upstream timeout `(0.05..30.0]`, default `5.0`. |
| `cb_failure_threshold` | `integer` | Yes | Consecutive failures to open circuit breaker, default `3`. |
| `cb_cooldown_seconds` | `number` | Yes | Circuit breaker open cooldown window, default `30.0`. |
| `version_token` | `string` | Yes | `^v[0-9]+_[a-f0-9]{12}$` monotonic optimistic-concurrency token updated on every status/config change (`FR-008`). |
| `updated_by` | `string` | Yes | Operator actor ID who last registered/modified the server. |
| `updated_at` | `string` | Yes | ISO-8601 UTC timestamp. |

**Server Lifecycle State Transitions**:
```text
register (operator only) ──▶ active
active ──[cb open / health fail]──────────▶ degraded (auto-recovers on half-open success)
active | degraded ──[operator disable]────▶ disabled (immediate block, reversible)
disabled ──[operator enable]──────────────▶ active
active | degraded | disabled ──[revoke]───▶ revoked (terminal immediate block, < 5s)
```

### 1.2 `GatewayCapability` (`FR-001`, `FR-003`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `capability_id` | `string` | Yes | `{server_id}:{tool_name}` stable qualified name. |
| `server_id` | `string` | Yes | Owning allowlisted `RegisteredUpstreamServer`. |
| `tool_name` | `string` | Yes | Tool identifier exposed uniformly across MCP/REST/internal backends. |
| `transport_type` | `enum` | Yes | `mcp_http \| rest \| internal`. |
| `description` | `string` | Yes | Concise capability description. |
| `input_schema` | `object` | Yes | JSON Schema validating tool arguments. |
| `required_permissions` | `array<string>` | Yes | Caller permissions required to discover & invoke. |
| `allowed_roles` | `array<string>` | Yes | Subset of `{"end_user", "customer_admin", "operator"}`. |
| `estimated_cost_usd` | `number` | Yes | `>= 0.0` nominal per-call cost used by `GatewayQuotaManager`. |
| `status` | `enum` | Yes | `active \| disabled \| revoked`. |

### 1.3 `GatewayQuotaPolicy` (`FR-004`, `SC-002`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `policy_id` | `string` | Yes | `^qpol_[a-f0-9]{16}$`. |
| `tenant_id` | `string` | Yes | Target tenant (or `"*"` fallback default). |
| `product_id` | `string` | Yes | Target product (or `"*"` fallback). |
| `agent_id` | `string` | Yes | Target agent (or `"*"` fallback). |
| `actor_id` | `string` | Yes | Target end-user/caller ID (default `"*"` for tenant/agent-wide policies, supporting per-user scoping per `FR-004`). |
| `role` | `string` | Yes | `end_user \| customer_admin \| operator \| *`. |
| `max_requests_per_minute` | `integer` | Yes | `>= 1` sliding 60s window limit. |
| `max_concurrent_requests` | `integer` | Yes | `>= 1` max simultaneous in-flight calls. |
| `max_daily_calls` | `integer` | Yes | `>= 1` rolling UTC-day call cap. |
| `max_daily_tokens` | `integer \| null` | No | Optional `>= 1` rolling UTC-day token budget cap (`null` = unlimited). |
| `max_daily_cost_usd` | `number` | Yes | `>= 0.0` rolling UTC-day estimated cost cap. |
| `version_token` | `string` | Yes | Optimistic concurrency token. |
| `updated_at` | `string` | Yes | ISO-8601 UTC timestamp. |

---

## 2. Governance Operations Console (`backend/app/ops_console/`)

### 2.1 `GovernanceReviewItem` (`FR-006`, `FR-007`, `FR-008`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `item_id` | `string` | Yes | Source identifier (`run_id`, `document_id:version:locale`, `preview_id`, `server_id`, or `capability_id`). |
| `item_type` | `enum` | Yes | `tool_proposal \| quarantined_document \| unreadable_document \| published_document \| retired_document \| assisted_operation_preview \| registered_server \| capability`. |
| `tenant_id` | `string` | Yes | Owning tenant (`customer_admin` sees strictly `tenant_id == auth.customer_id`). |
| `product_id` | `string` | Yes | Target product. |
| `title` | `string` | Yes | Untrusted summary (rendered strictly escaped in HTML UI, `FR-009`). |
| `status` | `string` | Yes | Current lifecycle status (e.g., `awaiting_human_approval`, `quarantined_suspicious`, `failed_unreadable`, `published`, `retired`, `pending_confirmation`, `active`). |
| `version_token` | `string` | Yes | Optimistic concurrency token required for state transitions (`FR-008`). |
| `findings` | `array<string>` | Yes | Security findings, parse errors, or provenance highlights (redacted & escaped). |
| `available_actions` | `array<string>` | Yes | Valid next actions for caller's role (`approve`, `reject`, `revoke`, `release_after_remediation`, `retire`, `disable_server`, `revoke_server`, `enable_server`, `disable_tool`, `revoke_tool`, `enable_tool`). |
| `created_at` | `string` | Yes | ISO-8601 UTC timestamp. |

**Document Remediation Semantics (`US3/AC1`, `FR-008`)**:
- `release_after_remediation` on `quarantined_suspicious`: requires matching `expected_version_token` and non-empty `reason`; re-indexes sanitized sections via `KnowledgeService` from either supplied `remediated_content_base64` or the custodied artifact (stripping flagged payloads) so the resulting `published` version has valid, searchable, sanitized sections (never an empty published record).
- `release_after_remediation` on `failed_unreadable`: rejected (`400`/`422`) unless clean readable `remediated_content_base64` is supplied; otherwise only `retire` is permitted.

### 2.2 `CorrelatedTraceTimeline` (`FR-010`, `SC-004`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `trace_id` | `string` | Yes | Correlated trace identifier (`len >= 4`). |
| `tenant_id` | `string` | Yes | Primary tenant scope of the trace (strict isolation boundary). |
| `product_id` | `string` | Yes | Primary product scope. |
| `actor_ids` | `array<string>` | Yes | Distinct authenticated actor IDs observed in the trace. |
| `planes_involved` | `array<string>` | Yes | Distinct planes (`control_plane`, `mcp_gateway`, `knowledge_mcp`, `operational_mcp`, `support_agent`, `ops_console`). |
| `total_latency_ms` | `number` | Yes | Sum of measured hop latencies (`>= 0.0`). |
| `total_estimated_cost_usd` | `number` | Yes | Sum of estimated model/tool costs (`>= 0.0`). |
| `security_anomalies` | `array<string>` | Yes | Redacted list of detected anomalies (e.g., `cross_tenant_denied`, `prompt_injection_quarantined`, `webhook_signature_denied`, `circuit_open`, `quota_exceeded`). |
| `citations` | `array<object>` | Yes | Aggregated verified document/tool citations observed in the trace. |
| `events` | `array<TraceTimelineEvent>` | Yes | Strictly chronological, redacted cross-plane audit events (`occurred_at`, `plane`, `action`, `outcome`, `actor_id`, `role`, `latency_ms`, `metadata`). |

---

## 3. Observability & SIEM Alerting (`backend/app/observability/`)

### 3.1 `SecurityAlertEvent` (`FR-012`, `SC-007`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `alert_id` | `string` | Yes | `^alt_[a-f0-9]{16}$`. |
| `severity` | `enum` | Yes | `low \| medium \| high \| critical`. |
| `category` | `enum` | Yes | `cross_tenant_denied \| prompt_injection_quarantined \| webhook_signature_denied \| circuit_breaker_open \| auth_failure_spike \| quota_exceeded \| server_revoked \| shadow_server_blocked`. |
| `plane` | `string` | Yes | Originating plane (`mcp_gateway`, `knowledge_mcp`, `operational_mcp`, `support_agent`, `ops_console`). |
| `trace_id` | `string` | Yes | Correlated `trace_id`. |
| `tenant_id` | `string` | Yes | Affected tenant (or `_unauthenticated` / `_webhook`). |
| `product_id` | `string` | Yes | Affected product (or `_unknown`). |
| `actor_id` | `string` | Yes | Authenticated actor or `unauthenticated`. |
| `occurred_at` | `string` | Yes | ISO-8601 UTC timestamp. |
| `redacted_summary` | `string` | Yes | Secret- and PII-redacted human-readable description (`len >= 5`). |
| `metadata` | `object` | Yes | Redacted structured key/value details (guaranteed 0 secrets/tokens). |

---

## 4. SQLite Persistence Schema (`SqliteGatewayStore`)

```sql
CREATE TABLE IF NOT EXISTS gateway_servers (
    server_id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    transport_type TEXT NOT NULL,
    endpoint_url TEXT,
    target_audience TEXT NOT NULL,
    allowed_tenants_json TEXT NOT NULL,
    allowed_products_json TEXT NOT NULL,
    allowed_tools_json TEXT NOT NULL,
    status TEXT NOT NULL,
    timeout_seconds REAL NOT NULL DEFAULT 5.0,
    cb_failure_threshold INTEGER NOT NULL DEFAULT 3,
    cb_cooldown_seconds REAL NOT NULL DEFAULT 30.0,
    version_token TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gateway_capabilities (
    capability_id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    transport_type TEXT NOT NULL,
    description TEXT NOT NULL,
    input_schema_json TEXT NOT NULL,
    required_permissions_json TEXT NOT NULL,
    allowed_roles_json TEXT NOT NULL,
    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
    status TEXT NOT NULL DEFAULT 'active',
    version_token TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gateway_quota_policies (
    policy_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    actor_id TEXT NOT NULL DEFAULT '*',
    role TEXT NOT NULL,
    max_requests_per_minute INTEGER NOT NULL,
    max_concurrent_requests INTEGER NOT NULL,
    max_daily_calls INTEGER NOT NULL,
    max_daily_tokens INTEGER,
    max_daily_cost_usd REAL NOT NULL,
    version_token TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (tenant_id, product_id, agent_id, actor_id, role)
);

CREATE TABLE IF NOT EXISTS gateway_audit_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    trace_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    role TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    server_id TEXT NOT NULL DEFAULT '',
    tool_name TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL,
    latency_ms REAL,
    estimated_cost_usd REAL NOT NULL DEFAULT 0.0,
    occurred_at TEXT NOT NULL,
    event_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gw_audit_trace ON gateway_audit_events (trace_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_gw_audit_tenant ON gateway_audit_events (tenant_id, occurred_at);
```

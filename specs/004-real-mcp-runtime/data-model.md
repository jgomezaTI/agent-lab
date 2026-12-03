# Data Model: Governed Real MCP Runtime & Operational Connector Plane

**Feature**: `004-real-mcp-runtime`  
**Date**: 2026-12-03  
**Contracts**: [contracts/](./contracts/)

## 1. Domain Entities & Invariants

### 1.1 `DeployedToolPackage` (Immutable Versioned Artifact)

Represents an approved, cryptographically verified tool artifact loaded into the independent runtime store for a specific `(customer_id, product_id, environment, name, version)` coordinate. Once stored, its bytes and metadata are strictly immutable.

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `package_id` | `string` | Yes | Deterministic prefixed ID (`pkg_<hex16>`). |
| `artifact_id` | `string` | Yes | Matches `002`/`003` `ArtifactRevision.artifact_id` (`minLength: 8`). |
| `name` | `string` | Yes | `^[a-z][a-z0-9_]{2,63}$`. |
| `version` | `string` | Yes | SemVer (`^\d+\.\d+\.\d+([-.][A-Za-z0-9.]+)?$`), e.g. `0.1.0`, `0.2.0`. |
| `revision_number` | `integer` | Yes | `>= 1`; links directly to the approved `ArtifactRevision`. |
| `customer_id` | `string` | Yes | Tenant isolation boundary. |
| `product_id` | `string` | Yes | Product isolation boundary. |
| `environment` | `enum` | Yes | `local \| sandbox \| staging \| production`. |
| `proposal_id` | `string` | Yes | Origin proposal ID (`minLength: 8`). |
| `graph_id` | `string` | Yes | Design-time application graph ID (`minLength: 8`). |
| `source_commit` | `string` | Yes | Design-time repository commit SHA. |
| `package_digest` | `string` | Yes | `^[a-f0-9]{64}$` SHA-256 of canonical `(proposal_id, source_commit, graph_id, revision_number, manifest, source_files, test_files)`. |
| `manifest` | `object` | Yes | Immutable approved manifest (byte-for-byte identical to `002`/`003` `ArtifactRevision.manifest` hashed by `package_digest`). Declares `name`, `permissions`, `data_sources`, `risk_level`, `input_schema`, `output_schema`, `dependencies`, and optionally `description`, `entrypoint`, `idempotent`, `max_items`, `max_payload_bytes`, `timeout_seconds`, `cache_policy`. |
| `runtime_metadata` | `object` | No | Optional non-hashed deployment metadata used when converting `002`/`003` `ArtifactRevision` manifests that omit runtime hints: `description`, `entrypoint` (default `tool_impl:<name>`), `idempotent` (bool, default `true` for `read_only`), `max_items` (int, default `100`), `max_payload_bytes` (int, default `65536`), `timeout_seconds` (number, default `10.0`), `cache_policy` (`{enabled: bool, ttl_seconds?: number}`). Effective precedence: `manifest.<field> → runtime_metadata.<field> → RuntimePolicyConfig.<default>`. |
| `source_files` | `map<string, string>` | Yes | Relative-path source files (validated against `..`, absolute paths, symlinks). |
| `test_files` | `map<string, string>` | Yes | Included solely so runtime can recompute the exact canonical `package_digest` produced by `002`/`003`. |
| `approval_decision` | `object` | Yes | Snapshot of `HumanApprovalDecision`: `decision_id`, `run_id`, `artifact_id`, `revision_number`, `package_digest`, `gate_id`, `decision` (MUST be `"approved"`), `decided_by`, `decided_at`, `rationale`. |
| `lifecycle_state` | `enum` | Yes | Must be `"approved"` or `"published"` at activation time; `"draft"`, `"review"`, `"rejected"`, `"deprecated"`, `"validation_failed"` are always rejected. |
| `deployed_at` | `string` | Yes | ISO-8601 UTC timestamp of first persistence in runtime store. |
| `deployed_by` | `string` | Yes | Verified `actor_id` of operator/approver who activated the package. |

**Integrity Invariants (`FR-002`)**:
1. `recompute_digest(package) == package.package_digest` via constant-time `hmac.compare_digest` on both activation and every runtime load/rollback.
2. `approval_decision.decision == "approved"`, `approval_decision.decided_by != ""`, `approval_decision.package_digest == package.package_digest`, `approval_decision.artifact_id == package.artifact_id`, `approval_decision.revision_number == package.revision_number`.
3. `manifest.risk_level` for this release MUST be `"read_only"` or `"sensitive_read"` (`"write"` / `"irreversible"` rejected until write governance is ratified per spec Assumptions).
4. If `manifest.risk_level != "read_only"`, `manifest.cache_policy.enabled` MUST be forced `false` (`FR-014`).

---

### 1.2 `ToolDeploymentSlot` (Atomic Active Version Pointer)

Mutable atomic pointer per `(customer_id, product_id, environment, name)` controlling live discovery and invocation.

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `slot_key` | `string` | Yes | Composite primary key `(customer_id, product_id, environment, name)`. |
| `customer_id` | `string` | Yes | Scope tenant. |
| `product_id` | `string` | Yes | Scope product. |
| `environment` | `enum` | Yes | Scope environment. |
| `name` | `string` | Yes | Tool name. |
| `active_version` | `string \| null` | Yes | Currently active `DeployedToolPackage.version`, or `null` when `status == "revoked"`. |
| `active_package_digest` | `string \| null` | Yes | Digest of the active version for fast audit correlation. |
| `status` | `enum` | Yes | `active \| revoked \| deprecated`. |
| `updated_at` | `string` | Yes | ISO-8601 UTC timestamp of last atomic transition. |
| `updated_by` | `string` | Yes | Verified `actor_id` of the operator/approver. |
| `last_reason` | `string` | No | Human-readable reason for last activation, revocation, or rollback. |

**State Transitions**:

```text
(not deployed) ──[activate(v1), verified digest + approval]──▶ active (active_version=v1)
active (v1)    ──[activate(v2), verified digest + approval]──▶ active (active_version=v2)
active (v2)    ──[revoke(reason), role=runtime_operator|approver]──▶ revoked (active_version=null)
active (v2)    ──[rollback(v1), role=runtime_operator|approver, v1 digest re-verified]──▶ active (active_version=v1)
revoked        ──[rollback(v1), role=runtime_operator|approver, v1 digest re-verified]──▶ active (active_version=v1)
revoked        ──[activate(v3), verified digest + approval]──▶ active (active_version=v3)
active (v1)    ──[deprecate(reason)]──▶ deprecated (active_version=null)
```

Every transition executes inside a single SQLite `BEGIN IMMEDIATE` transaction and atomically invalidates the slot's entries in `PartitionedReadCache` (`FR-014`, `FR-017`, `SC-005`).

---

### 1.3 `RuntimeAuthContext` (Verified Caller Identity & Scope)

Immutable result of `RuntimeTokenVerifierPort.verify(headers)`. Explicitly **omits** the raw bearer token so downstream connectors can never perform token passthrough (`FR-005`).

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `actor_id` | `string` | Yes | Verified JWT `sub` claim (non-empty). |
| `issuer` | `string` | Yes | Verified JWT `iss` claim matching trusted issuers allowlist. |
| `audience` | `string` | Yes | Matched target runtime audience (`aud` claim). |
| `customer_id` | `string` | Yes | Tenant boundary claim. |
| `product_id` | `string` | Yes | Product boundary claim. |
| `environment` | `enum` | Yes | `local \| sandbox \| staging \| production`. |
| `permissions` | `frozenset<string>` | Yes | Fine-grained data/tool permissions (e.g. `grades:read`, `courses:read`). |
| `roles` | `frozenset<string>` | Yes | Operational roles (e.g. `consumer_agent`, `runtime_operator`, `approver`, `auditor`). |
| `trace_id` | `string` | Yes | Request correlation ID (`X-Trace-Id` header or auto-generated `trc_<hex16>`). |
| `agent_id` | `string` | No | Calling agent identifier (`X-Agent-Id` or JWT `agent_id` claim). |
| `session_id` | `string` | No | MCP session ID (`Mcp-Session-Id` header or JWT `sid` claim). |
| `token_jti` | `string` | No | JWT ID claim for replay/audit correlation (never logged as raw secret). |
| `expires_at` | `integer` | Yes | Unix epoch seconds from verified `exp` claim. |

**Conversion Helper**: `to_request_context() -> RequestContext` bridges cleanly to `backend.app.policies.context.RequestContext` for compatibility with `PolicyEngine` and `CapabilityRegistry`.

---

### 1.4 `OperationalConnectorBinding` (Approved Customer Connector Configuration)

Links a tool's declared `data_sources` interface to an explicitly approved customer endpoint with egress allowlists, secret reference, and resilience parameters. Never stores literal secret values.

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `binding_id` | `string` | Yes | Unique binding identifier (`conn_<hex16>`). |
| `customer_id` | `string` | Yes | Tenant isolation boundary. |
| `product_id` | `string` | Yes | Product isolation boundary. |
| `environment` | `enum` | Yes | `local \| sandbox \| staging \| production`. |
| `interface_name` | `string` | Yes | Matches tool `data_sources[].interface` (e.g. `grades_api`, `courses_api`). |
| `connector_type` | `enum` | Yes | `http_api \| read_only_view \| parameterized_service`. |
| `base_url` | `string` | Yes | Approved base URL (`https://...` mandatory in `staging`/`production`). |
| `allowed_domains` | `array<string>` | Yes | Non-empty host allowlist enforced for initial request AND every HTTP redirect (`FR-011`). |
| `allowed_methods` | `map<string, object>` | Yes | Maps allowed proxy method names (e.g. `fetch_student_grades`) to `{http_method: "GET", path_template: "/api/v1/...", query_params: [...], max_items_param?: "limit"}`. |
| `secret_ref` | `string` | Yes | External secret key resolved via `SecretProviderPort` (e.g. `secret://cust_alpha/portal_edu/grades_api_key`). Literal tokens are rejected. |
| `auth_header_name` | `string` | No | Outbound credential header name (default `X-Connector-Api-Key` or `Authorization` with connector-only scheme). |
| `timeout_seconds` | `number` | Yes | Connector call timeout cap (`> 0`, `<= 30.0`, default `10.0`). |
| `rate_limit_rpm` | `integer` | Yes | Per-connector requests-per-minute quota (default `120`). |
| `cb_failure_threshold` | `integer` | Yes | Consecutive failures/timeouts to open circuit breaker (default `5`). |
| `cb_cooldown_seconds` | `number` | Yes | Open-circuit cooldown before single `half_open` probe (default `30.0`). |
| `allow_insecure_local_http` | `boolean` | No | Default `false`; strictly forbidden (`false`) in `staging`/`production`. |
| `local_test_hosts` | `array<string>` | No | Optional opt-in `host:port` list ONLY for `local`/`sandbox` loopback mock servers (default `[]`; strictly rejected in `staging`/`production`). |

---

### 1.5 `PartitionedCacheKey` & `PartitionedCacheEntry`

Opt-in short-lived read cache strictly partitioned by tenant, scope, tool version, and canonical inputs (`FR-014`).

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `customer_id` | `string` | Yes | Partition key 1. |
| `product_id` | `string` | Yes | Partition key 2. |
| `environment` | `string` | Yes | Partition key 3. |
| `permission_scope_hash` | `string` | Yes | `sha256(canonical_json(sorted(effective_permissions)))`. |
| `tool_name` | `string` | Yes | Partition key 5. |
| `tool_version` | `string` | Yes | Partition key 6 (prevents cross-version stale hits). |
| `canonical_args_hash` | `string` | Yes | `sha256(canonical_json(validated_arguments))`. |
| `response_payload` | `object` | Yes | Deep-copied projected & redacted tool output. |
| `payload_bytes` | `integer` | Yes | Serialized UTF-8 byte count. |
| `created_at_mono` | `number` | Yes | Monotonic creation timestamp. |
| `expires_at_mono` | `number` | Yes | `created_at_mono + effective_ttl_seconds`. |

**Invariants**:
- Strictly LRU-bounded by `RuntimePolicyConfig.cache_max_entries` (default `1000`).
- Never populated when `risk_level != "read_only"`, `cache_policy.enabled != True`, or connector returns `Cache-Control: no-store`.
- Purged immediately for the entire `(customer_id, product_id, environment, tool_name)` slot upon `activate`, `revoke`, or `rollback`.

---

### 1.6 `SemanticRuntimeError`

Sanitized, agent-actionable failure envelope (`FR-015`). Never includes raw Python tracebacks, internal hostnames/IPs, SQL fragments, or credentials.

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `category` | `enum` | Yes | One of: `authentication_failed`, `permission_denied`, `tool_unavailable`, `validation_error`, `payload_too_large`, `timeout`, `rate_limited`, `quota_exceeded`, `circuit_open`, `egress_blocked`, `connector_error`, `integrity_violation`, `cancelled`, `internal_error`. |
| `retryable` | `boolean` | Yes | Explicit retry signal for autonomous consumer agents (`true` for `validation_error`, `payload_too_large`, `timeout`, `rate_limited`, transient `connector_error`; `false` for `authentication_failed`, `permission_denied`, `tool_unavailable`, `quota_exceeded`, `circuit_open`, `egress_blocked`, `integrity_violation`, `cancelled`). |
| `safe_message` | `string` | Yes | Secret-redacted, topology-free human/agent message. |
| `retry_after_seconds` | `number \| null` | No | Present for `rate_limited` and `circuit_open`. |
| `total_available` | `integer \| null` | No | Present for `payload_too_large` when downstream reports total item count. |
| `hint` | `object \| null` | No | Structured safe remediation hints (e.g. `{"max_items_limit": 50, "suggested_max_items": 25, "pagination_hint": "Retry with a smaller max_items or page/offset parameter"}` or `{"invalid_fields": ["course_id"]}`). |
| `trace_id` | `string` | Yes | Correlates directly to runtime audit events. |

**Two-Stage `payload_too_large` Acceptance Rule (`FR-010`)**:
1. If any projected array exceeds the tool's effective `max_items` OR serialized UTF-8 output exceeds `max_payload_bytes`, the runtime MUST ALWAYS return `SemanticRuntimeError(category="payload_too_large", retryable=True, ...)` without unilateral truncation.
2. If the downstream connector reports `total_available > effective_max_items` while returning a subset, the runtime returns `payload_too_large` (`retryable=True`, `total_available=...`, `hint={suggested_max_items, pagination_hint}`) **unless** the caller explicitly requested a bounded/paginated follow-up slice (`offset`, `page`, or `cursor` present in arguments, OR caller explicitly passed a smaller `max_items <= effective_max_items` whose projected payload fits within `max_payload_bytes`), allowing Stage 2 bounded retrieval to succeed without looping.

---

### 1.7 `LifecycleControlEvent`

Immutable audit record of every version activation, emergency revocation, and rollback (`FR-017`).

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `event_id` | `string` | Yes | `lce_<hex16>`. |
| `action` | `enum` | Yes | `activate \| revoke \| rollback \| deprecate`. |
| `actor_id` | `string` | Yes | Authenticated operator/approver `sub` claim. |
| `actor_roles` | `array<string>` | Yes | Roles present on caller token (must contain `runtime_operator` or `approver`). |
| `customer_id` | `string` | Yes | Target tenant. |
| `product_id` | `string` | Yes | Target product. |
| `environment` | `enum` | Yes | Target environment. |
| `tool_name` | `string` | Yes | Target tool slot name. |
| `from_version` | `string \| null` | No | Previously active version (if any). |
| `to_version` | `string \| null` | No | Newly active version (`null` for `revoke`/`deprecate`). |
| `package_digest` | `string \| null` | No | Digest of activated/restored version. |
| `reason` | `string` | Yes | Operator-provided operational rationale. |
| `trace_id` | `string` | Yes | Correlation trace ID. |
| `occurred_at` | `string` | Yes | ISO-8601 UTC timestamp. |

---

### 1.8 `PendingCapabilityRequest`

Queued when a consumer agent needs a capability absent from its authorized runtime catalog (`FR-018`, `US1.3`). Never triggers inline code generation.

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `request_id` | `string` | Yes | `capreq_<hex16>`. |
| `trace_id` | `string` | Yes | Origin trace ID. |
| `actor_id` | `string` | Yes | Requesting caller. |
| `agent_id` | `string` | No | Requesting consumer agent. |
| `customer_id` | `string` | Yes | Tenant boundary. |
| `product_id` | `string` | Yes | Product boundary. |
| `environment` | `enum` | Yes | Environment boundary. |
| `requested_capability` | `string` | Yes | Requested tool name or capability description. |
| `reason` | `string` | Yes | Safe, redacted rationale. |
| `status` | `enum` | Yes | `pending_provisioning`. |
| `created_at` | `string` | Yes | ISO-8601 UTC timestamp. |

---

### 1.9 `RuntimePolicyConfig` (Configurable Protection Defaults)

| Parameter | Type | Default | Spec Ref |
|---|---|---|---|
| `expected_audience` | `string` | `"agentlab-mcp-runtime"` | `FR-004` |
| `clock_skew_seconds` | `integer` | `30` | `FR-004` |
| `max_calls_per_trace` | `integer` | `10` | `FR-008` |
| `max_identical_failures` | `integer` | `2` | `FR-008` |
| `tool_timeout_seconds` | `number` | `10.0` | `FR-013` |
| `default_max_items` | `integer` | `100` | `FR-010` |
| `default_max_payload_bytes` | `integer` | `65536` | `FR-010` |
| `caller_rate_limit_rpm` | `integer` | `60` | `FR-013` |
| `customer_tool_rate_limit_rpm` | `integer` | `120` | `FR-013` |
| `connector_rate_limit_rpm` | `integer` | `120` | `FR-013` |
| `cb_failure_threshold` | `integer` | `5` | `FR-013` |
| `cb_cooldown_seconds` | `number` | `30.0` | `FR-013` |
| `cache_ttl_seconds` | `number` | `60.0` | `FR-014` |
| `cache_max_entries` | `integer` | `1000` | `FR-014` |

---

## 2. Circuit Breaker State Machine (`backend/app/connectors/circuit_breaker.py`)

Per-`(customer_id, product_id, environment, binding_id)` isolated state machine:

```text
           [failure/timeout count < threshold]
        ┌──────────────────────────────────────┐
        ▼                                      │
    ┌────────┐  consecutive_failures >= N   ┌──────┐
    │ closed │ ───────────────────────────▶ │ open │ ──[calls rejected immediately:
    └────────┘                              └──────┘    category="circuit_open",
        ▲                                      │        retryable=false,
        │                                      │        retry_after_seconds=remaining]
        │ probe succeeds                       │ monotonic() >= opened_at + cooldown
        │                                      ▼
        │                                 ┌───────────┐
        └──────────────────────────────── │ half_open │ (at most 1 probe in flight;
                                          └───────────┘  concurrent calls get circuit_open)
                                               │
                                               │ probe fails / times out
                                               ▼
                                           back to open (reset opened_at)
```

---

## 3. Independent SQLite WAL Storage Schema (`runtime.db`)

Managed exclusively by `SqliteRuntimeStore` in `backend/app/capabilities/runtime_store.py` (completely isolated from `003`'s `control_plane.db`):

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS deployed_tool_packages (
    package_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    name TEXT NOT NULL,
    version TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    revision_number INTEGER NOT NULL,
    package_digest TEXT NOT NULL,
    package_json TEXT NOT NULL,
    deployed_at TEXT NOT NULL,
    deployed_by TEXT NOT NULL,
    UNIQUE (customer_id, product_id, environment, name, version)
);

CREATE TABLE IF NOT EXISTS tool_deployment_slots (
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    name TEXT NOT NULL,
    active_version TEXT,
    active_package_digest TEXT,
    status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'deprecated')),
    updated_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    last_reason TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (customer_id, product_id, environment, name)
);

CREATE TABLE IF NOT EXISTS connector_bindings (
    binding_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    interface_name TEXT NOT NULL,
    binding_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (customer_id, product_id, environment, interface_name)
);

CREATE TABLE IF NOT EXISTS lifecycle_events (
    event_id TEXT PRIMARY KEY,
    action TEXT NOT NULL CHECK (action IN ('activate', 'revoke', 'rollback', 'deprecate')),
    actor_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    from_version TEXT,
    to_version TEXT,
    package_digest TEXT,
    reason TEXT NOT NULL,
    trace_id TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    event_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lifecycle_slot
    ON lifecycle_events (customer_id, product_id, environment, tool_name, occurred_at);

CREATE TABLE IF NOT EXISTS pending_capability_requests (
    request_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    requested_capability TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_provisioning',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runtime_audit_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    trace_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    environment TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    tool_name TEXT NOT NULL DEFAULT '',
    tool_version TEXT NOT NULL DEFAULT '',
    outcome TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '',
    latency_ms REAL,
    payload_bytes INTEGER,
    occurred_at TEXT NOT NULL,
    event_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runtime_audit_trace
    ON runtime_audit_events (trace_id, seq);

CREATE INDEX IF NOT EXISTS idx_runtime_audit_scope
    ON runtime_audit_events (customer_id, product_id, environment, occurred_at);
```

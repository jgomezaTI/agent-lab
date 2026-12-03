# Quickstart & Validation Guide: Governed Real MCP Runtime (`004-real-mcp-runtime`)

**Feature**: `004-real-mcp-runtime`  
**Prerequisites**: Python 3.12+ (`.venv` active, zero third-party runtime dependencies required).

> This guide defines the end-to-end verification workflow once `004-real-mcp-runtime` tasks are implemented. All local and CI validations run 100% offline against a local mock customer API connector and dedicated SQLite WAL `runtime.db`.

---

## 1. Run Full Automated Verification Suite (Offline)

Execute the existing regression suite (`001`–`003`) together with the new `004` contract, unit, integration, security, and evaluation suites:

```bash
.venv/bin/pytest -q
```

Targeted `004` verification suites:

```bash
# Runtime boundary & control-plane independence (AST + offline DB)
.venv/bin/pytest backend/tests/integration/test_runtime_boundary.py -v

# Schema & OpenAPI contract validation
.venv/bin/pytest backend/tests/contract/test_runtime_contracts.py -v

# Security: JWT audience/expiry/alg-downgrade, zero token passthrough,
# cross-customer isolation, SSRF/redirect blocking, prompt-injection redaction
.venv/bin/pytest backend/tests/security/test_mcp_runtime_security.py -v

# End-to-end Streamable HTTP MCP + REST, autonomous consumer agent,
# payload_too_large 2-stage recovery, cache partitioning, circuit breaker,
# immediate revocation/rollback & disconnect cancellation
.venv/bin/pytest backend/tests/integration/test_mcp_runtime_e2e.py -v
```

---

## 2. Local Live HTTP Validation (Mock Customer API + MCP Runtime Server)

### Step A — Start the Local Mock Customer API & Independent MCP Runtime

In terminal 1, start the local mock customer API and the standalone MCP runtime server (pointing to its own SQLite WAL `runtime.db`, with **no** control-plane process running):

```bash
PYTHONPATH=. .venv/bin/python -m backend.app.mcp.server \
  --db-path .agentlab/runtime.db \
  --host 127.0.0.1 \
  --port 8091 \
  --audience agentlab-mcp-runtime \
  --with-mock-customer-api
```

Verify control-plane independence (`FR-003`, `SC-009`):

```bash
curl -s http://127.0.0.1:8091/v1/runtime/health
# Expected: {"status":"ok","runtime_id":"...","control_plane_dependency":false}
```

### Step B — Verify Token Audience, Expiry, and Algorithm Enforcement (`US3`, `SC-002`)

1. Call `POST /mcp` without `Authorization` header → expect **HTTP 401** (`category: "authentication_failed"`, `retryable: false`).
2. Call `POST /mcp` with a signed JWT issued for `aud: "other-runtime"` or expired `exp` → expect **HTTP 401** before registry/connector access.
3. Call `POST /mcp` with an unsigned (`alg: "none"`) token → expect **HTTP 401**.

### Step C — Activate an Approved Digest-Verified Package (`US2`, `US9`)

With a signed JWT carrying role `runtime_operator` (or `approver`) scoped to `(cust_alpha, portal_edu, local)`:

1. `POST /v1/runtime/deployments/activate` with an approved, intact package (`v0.1.0`) → **HTTP 200** (`status: "active"`).
2. Attempt activation with a 1-byte tampered `source_files` payload or `lifecycle_state: "review"` → **HTTP 422** (`category: "integrity_violation"`, `retryable: false`) + security audit event.

### Step D — MCP Streamable HTTP Discovery & Invocation (`US1`, `US5`, `US6`)

With a signed consumer-agent JWT scoped to `(cust_alpha, portal_edu, local)` and permission `grades:read`:

1. `POST /mcp` `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","clientInfo":{"name":"smoke-agent","version":"0.1.0"}}}` → returns negotiated protocol version, capabilities, and `Mcp-Session-Id` header.
2. `POST /mcp` `{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}` → returns only active authorized tools with full disambiguating metadata (`version`, `product_id`, `description`, `inputSchema`, `outputSchema`, `risk_level`, `idempotent`, `max_items`, `max_payload_bytes`, `timeout_seconds`).
3. `POST /mcp` `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_student_grades","arguments":{"course_id":"MATH-101","max_items":10}}}` → returns projected, secret-redacted, `<untrusted_tool_output>`-framed data with `trace_id`, `cache_hit`, and zero caller token forwarding to the mock customer API (`SC-003`).
4. Repeat the identical call via REST `POST /v1/runtime/tools/get_student_grades/invoke` → confirms transport-neutral behavior and `cache_hit: true` when opt-in read cache is enabled (`SC-006`).

### Step E — Two-Stage Recovery on Oversized Response (`FR-010`, `US8`)

1. Invoke a tool whose connector dataset exceeds `max_items` or `max_payload_bytes`.
2. Confirm the runtime does **not** unilaterally truncate: it returns `category: "payload_too_large"`, `retryable: true`, `total_available`, and `hint.suggested_max_items`.
3. Re-invoke with the suggested bounded limit / page offset → succeeds cleanly with bounded records.

### Step F — Resilience, Loop Guard & Emergency Lifecycle Controls (`US7`, `US9`, `US10`)

1. Trigger repeated connector failures (`>= 5`) → confirm circuit breaker opens immediately (`category: "circuit_open"`, `retryable: false`, `retry_after_seconds > 0`).
2. Exceed `max_calls_per_trace` (default `10`) or `max_identical_failures` (`2`) → confirm `category: "quota_exceeded"`, `retryable: false` (`SC-011`).
3. Revoke active tool via `POST /v1/runtime/deployments/get_student_grades/revoke` using any authenticated `runtime_operator` / `approver` within scope → confirm immediate disappearance from `tools/list`, cache purge, and rejection of new calls (`SC-005`).
4. Rollback via `POST /v1/runtime/deployments/get_student_grades/rollback` to `0.1.0` → confirm instant restoration with digest re-verification and audit trail.
5. Query `GET /v1/runtime/audit/{trace_id}` → confirm 100% trace reconstructability (`SC-008`) with zero leaked tokens, API keys, or restricted PII.

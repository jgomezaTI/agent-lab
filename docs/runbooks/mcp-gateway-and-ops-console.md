# Operational Runbook: Unified MCP Gateway, Governance Operations Console & SIEM Observability (`007`)

## 1. Architecture & Trust Boundaries

AgentLab separates execution into **5 isolated planes** packaged under `deploy/`:

1. **`control-plane-ops-console` (`:8081`)**: Provisioning Control Plane + Governance Operations Console (`/v1/ops/*`, `/ops`).
2. **`mcp-gateway` (`:8082`)**: Unified MCP Gateway & Tool Registry (`/v1/gateway/*`, `/mcp`).
3. **`knowledge-mcp` (`:8083`)**: Isolated Knowledge MCP data plane.
4. **`operational-mcp-runtime` (`:8084`)**: Isolated Operational MCP runtime & customer connectors.
5. **`support-agent` (`:8085`)**: Autonomous Support Agent, Slack Events webhook ingress, and Assisted Operations.

All 5 planes expose standardized probes:
- `GET /health/live` (`200` alive)
- `GET /health/ready` (`200` ready / `503` degraded dependency)
- `GET /metrics` (Prometheus text exposition; `?format=json` for JSON snapshot)

## 2. Onboarding & Emergency Revocation in MCP Gateway (`FR-001`, `FR-002`, `FR-005`)

- **Register a server (`operator` only)**:
  `POST /v1/gateway/servers` with explicit `allowed_tenants`, `allowed_products`, `allowed_tools`, `target_audience`, and `https://` `endpoint_url` in `production_mode=True`. Consumer agents are denied (`403`).
- **Emergency server revocation (`< 5s`, zero restarts)**:
  `POST /v1/gateway/servers/{server_id}/status` with `{"status": "revoked", "expected_version_token": "<token>", "reason": "<incident>"}`.
- **Emergency individual tool revocation (`< 5s`, zero restarts)**:
  `POST /v1/gateway/capabilities/{capability_id}/status` with `{"status": "revoked", "expected_version_token": "<token>", "reason": "<incident>"}`.
- Stale `expected_version_token` returns `409 Conflict` to prevent concurrent double transitions.

## 3. Multi-Tenant Quota & Circuit Breaker Tuning (`FR-004`)

Configure per-tenant, per-product, per-agent, per-user (`actor_id`), and per-role ceilings via:
`POST /v1/gateway/quotas` (`max_requests_per_minute`, `max_concurrent_requests`, `max_daily_calls`, `max_daily_tokens`, `max_daily_cost_usd`).
- Exceeding quotas returns `429 rate_limited` + `Retry-After` header without contacting upstreams or impacting healthy tenants.
- Consecutive upstream failures exceeding `cb_failure_threshold` open only that server's circuit breaker (`503 circuit_open`) and emit a `circuit_breaker_open` SIEM alert.

## 4. Governance Operations Console Workflows (`FR-006`–`FR-009`)

- **Access**: `end_user` is denied (`403`). `customer_admin` sees and acts only within `auth.customer_id`. `operator` governs cross-tenant queues and Gateway servers.
- **Quarantined Manuals (`quarantined_suspicious`)**: Inspect security findings in `/v1/ops/queues` or `/ops` (all untrusted strings are strictly HTML-escaped under `Content-Security-Policy: default-src 'none'`).
  - To publish after remediation: `POST /v1/ops/decisions` with `action="release_after_remediation"`, matching `expected_version_token`, mandatory `reason`, and optional `remediated_content_base64`. `KnowledgeService.release_quarantined_version` atomically re-indexes clean sections.
  - `failed_unreadable` manuals cannot be released unless clean `remediated_content_base64` is supplied; otherwise `retire`.

## 5. Forensic Trace Investigation (`FR-010`)

- Reconstruct full cross-plane timeline: `GET /v1/ops/traces/{trace_id}` or `GET /ops/traces/{trace_id}`.
- Multi-criteria search: `GET /v1/ops/traces?tenant_id=...&product_id=...&security_anomaly_only=true`.
- All payloads pass through `redact_value`; `customer_admin` probes against foreign `trace_id`s return `404` and emit a `cross_tenant_denied` SIEM alert.

## 6. SIEM Alerting & Deployment Validation (`FR-011`, `FR-012`)

- `AsyncBoundedSiemDispatcher` flushes structured `SecurityAlertEvent`s (`cross_tenant_denied`, `prompt_injection_quarantined`, `webhook_signature_denied`, `circuit_breaker_open`, `quota_exceeded`, `server_revoked`, `shadow_server_blocked`) asynchronously on a bounded queue (`maxsize=1024`). If the SIEM sink is unreachable, live support latency is unaffected and transactional local audit remains intact.
- Verify deployment manifests and all 5 planes offline:
  ```bash
  PYTHONPATH=.:packages/repository-mapper/src .venv/bin/python -m deploy.entrypoints --check
  ```
- Launch multi-plane staging stack:
  ```bash
  docker compose -f deploy/docker-compose.yml up --build
  ```

---
description: "Actionable, dependency-ordered task list for Unified MCP Gateway, Tool Registry & Governance Operations Console"
---

# Tasks: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Input**: Design documents from `/specs/007-mcp-gateway-and-ops-console/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-007`.

**Organization**: Tasks are grouped by User Story (`US1`–`US5`) in priority order (P1 Unified MCP Gateway, Quotas/Circuit Breakers, Governance Ops Console, and Forensic Trace Viewer first; P2 Multi-Plane Deployment Packaging & SIEM Observability next) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US5]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and verbatim `data-model.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Validation)

**Purpose**: Sync canonical `007` JSON Schema 2020-12 and OpenAPI 3.1 contracts into `contracts/` and add automated contract validation tests.

- [X] T001 Sync canonical `007` contract files from `specs/007-mcp-gateway-and-ops-console/contracts/` to `contracts/gateway-server.schema.json`, `contracts/security-alert.schema.json`, `contracts/correlated-trace.schema.json`, and `contracts/gateway-and-ops-api.openapi.json`
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_gateway_and_ops_contracts.py` asserting byte-for-byte parity between `specs/007-mcp-gateway-and-ops-console/contracts/` and `contracts/`, JSON Schema 2020-12 `additionalProperties: false`, regex patterns (`^[a-z0-9][a-z0-9_.-]{2,63}$`, `^v[0-9]+_[a-f0-9]{12}$`, `^alt_[a-f0-9]{16}$`), and OpenAPI 3.1 `$ref` + `requestBody` integrity on all `POST` paths

---

## Phase 2: Foundational (Observability, Health Probes & Gateway/Store Foundations)

**Purpose**: Build the isolated `observability/` library and shared `gateway/` ports, models, and SQLite schema needed by all user stories while preserving 100% AST runtime-boundary isolation.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Create `backend/app/observability/__init__.py` and implement `MetricsRegistry` (thread-safe counters, latency histograms with exact p50/p95 computation, gauges for circuit-breaker state & active concurrency, estimated cost accumulation, Prometheus text exposition & JSON snapshot) in `backend/app/observability/metrics.py`
- [X] T004 [P] Implement standardized `HealthProbeEvaluator` (`liveness()` returning `200`, `readiness()` evaluating registered dependency checks and returning `200` or `503` without leaking secrets) in `backend/app/observability/health.py`
- [X] T005 [P] Implement `SecurityAlertEvent` (`alert_id` matching `^alt_[a-f0-9]{16}$`, `severity in {"low", "medium", "high", "critical"}`, `category in {"cross_tenant_denied", "prompt_injection_quarantined", "webhook_signature_denied", "circuit_breaker_open", "auth_failure_spike", "quota_exceeded", "server_revoked", "shadow_server_blocked"}`, secret-/PII-redacted `redacted_summary` & `metadata`), `SiemAlertExporterPort`, `InMemorySiemExporter`, `HttpSiemWebhookExporter` (`production_mode=True` HTTPS enforcement), and non-blocking bounded `AsyncBoundedSiemDispatcher` (`maxsize=1024`, never blocks live request path on sink failure) in `backend/app/observability/siem.py`
- [X] T006 [P] Create `backend/app/gateway/__init__.py`, define `UpstreamTransportAdapterPort`, `DownstreamTokenIssuerPort`, and `QuotaStorePort` in `backend/app/gateway/ports.py`, and implement validated dataclasses `RegisteredUpstreamServer` (`server_id` `^[a-z0-9][a-z0-9_.-]{2,63}$`, `transport_type in {"mcp_http", "rest", "internal"}`, `status in {"active", "degraded", "disabled", "revoked"}`, `timeout_seconds` `(0.05..30.0]`, `version_token` `^v[0-9]+_[a-f0-9]{12}$`), `GatewayCapability`, `GatewayQuotaPolicy` (`policy_id` `^qpol_[a-f0-9]{16}$`, including `actor_id: str = "*"` and optional `max_daily_tokens: int | None = None`), and `GatewayInvocationResult` in `backend/app/gateway/models.py`
- [X] T007 Implement `SqliteGatewayStore` (SQLite WAL schema for `gateway_servers`, `gateway_capabilities`, `gateway_quota_policies` keyed by `(tenant_id, product_id, agent_id, actor_id, role)` with `max_daily_tokens`, and `gateway_audit_events` with indexed `trace_id` & `tenant_id` queries, optimistic concurrency `expected_version_token` checks on both server and capability status updates raising `VersionConflictError`, and redacted audit persistence) in `backend/app/gateway/store.py`

**Checkpoint**: Foundation ready — all 5 user stories can now proceed independently.

---

## Phase 3: User Story 1 — MCP Gateway y Tool Registry unificado con descubrimiento controlado y allowlist (Priority: P1) 🎯 MVP

**Goal**: Provide a single unified capability-discovery and invocation interface (`McpGatewayService` + `GatewayHTTPApp`) abstracting `mcp_http` (Knowledge MCP & Operational MCP), `rest`, and `internal` Python backends behind an explicit deny-by-default allowlist, zero raw token passthrough (`DownstreamTokenIssuerPort`), and transparent agent client adapters.

**Independent Test**: Register a Knowledge MCP server, an Operational MCP server, a REST adapter, and an internal Python adapter in `McpGatewayService`; verify an authorized agent discovers & invokes all allowed tools identically via `GatewayHTTPApp` (`/v1/gateway/capabilities`, `/v1/gateway/invoke`, `/mcp`) and via `GatewayKnowledgeClientAdapter` / `GatewayOperationalClientAdapter`, while an unlisted shadow server, a disabled tool, or a consumer agent attempting `POST /v1/gateway/servers` are rejected pre-connection (`403`) with redacted audit & SIEM alert (`SC-001`).

### Tests for User Story 1

- [X] T008 [P] [US1] Write unit tests covering `SqliteGatewayStore`, `McpHttpTransportAdapter`, `RestTransportAdapter` (SSRF guard + `production_mode` HTTPS), `InternalPythonTransportAdapter`, `McpGatewayService` allowlist deny-by-default blocking, scoped `DownstreamTokenIssuerPort` (asserting raw caller token never forwarded upstream), consumer-agent rejection on server registration, and `GatewayKnowledgeClientAdapter` / `GatewayOperationalClientAdapter` transparency (`SC-001`) in `backend/tests/unit/test_gateway_registry_and_quotas.py`

### Implementation for User Story 1

- [X] T009 [P] [US1] Implement `McpHttpTransportAdapter` (invoking Knowledge/Operational MCP Streamable HTTP JSON-RPC using exchanged downstream tokens), `RestTransportAdapter` (SSRF-guarded HTTP/HTTPS calls rejecting plaintext `http://` in `production_mode=True`), and `InternalPythonTransportAdapter` conforming to `UpstreamTransportAdapterPort` in `backend/app/gateway/adapters.py`
- [X] T010 [US1] Implement `McpGatewayService` core allowlist management (`register_server` restricted strictly to `operator` role, `register_capability`, `discover_capabilities` filtered by tenant/product/role/permissions/active status, and `invoke_capability` enforcing pre-connection allowlist, scoped downstream token exchange via `DownstreamTokenIssuerPort`, redacted audit events, and `shadow_server_blocked` SIEM alerts) in `backend/app/gateway/service.py`
- [X] T011 [P] [US1] Implement `GatewayKnowledgeClientAdapter` (conforming to `KnowledgeClientPort`) and `GatewayOperationalClientAdapter` (conforming to `OperationalClientPort`) so `AutonomousSupportAgent` routes transparently through `McpGatewayService` without changing agent reasoning logic in `backend/app/gateway/client_bridge.py`
- [X] T012 [US1] Implement `GatewayHTTPApp` (stdlib WSGI exposing `GET /v1/gateway/capabilities`, `POST /v1/gateway/invoke`, `GET/POST /v1/gateway/servers`, `POST /v1/gateway/servers/{server_id}/status`, `POST /v1/gateway/capabilities/{capability_id}/status`, `POST /v1/gateway/quotas`, Streamable HTTP `POST /mcp` JSON-RPC `initialize`/`tools/list`/`tools/call`, plus `/health/live`, `/health/ready`, `/metrics` with `additionalProperties: false` validation) in `backend/app/gateway/http_app.py`
- [X] T013 [P] [US1] Extend `backend/tests/integration/test_runtime_boundary.py` to enforce AST import isolation on `backend/app/gateway/` and `backend/app/observability/` (forbidding imports from `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `support`, `ops_console`, and `repository_mapper`)

**Checkpoint**: User Story 1 (MVP) complete — unified multi-transport MCP Gateway with deny-by-default allowlist and scoped token exchange verified.

---

## Phase 4: User Story 2 — Cuotas, presupuestos, timeouts y circuit breakers centralizados por agente, usuario y tenant (Priority: P1)

**Goal**: Enforce centralized sliding-window rate limits, in-flight concurrency caps, rolling daily call/cost budgets, per-upstream timeouts, independent per-server circuit breakers, and immediate (`< 5s`) runtime server/tool revocation in the MCP Gateway.

**Independent Test**: Configure stricter quotas for `cust_alpha` than `cust_beta` and simulate consecutive failures on one registered server; verify `cust_alpha` excess calls receive deterministic `429 rate_limited` with `retry_after_seconds` without impacting `cust_beta`, the degraded server's circuit breaker opens (`503 circuit_open` + `circuit_breaker_open` SIEM alert) while other servers remain `200 OK`, and revoking a server blocks the very next call immediately without restarting consumers (`SC-002`, `SC-006`).

### Tests for User Story 2

- [X] T014 [P] [US2] Add unit tests for `GatewayQuotaManager` (RPM sliding window, in-flight concurrency cap, rolling daily call, token & estimated cost budgets, per-user `actor_id` and cross-tenant quota isolation), independent per-server `ConnectorCircuitBreaker` failover, and immediate runtime server AND individual tool/capability revocation + optimistic concurrency `409 Conflict` (`SC-002`, `SC-006`) in `backend/tests/unit/test_gateway_registry_and_quotas.py`

### Implementation for User Story 2

- [X] T015 [P] [US2] Implement `GatewayQuotaManager` (`check_and_acquire` returning lease context manager or raising `QuotaExceededError` with `retry_after_seconds`, enforcing `max_requests_per_minute`, `max_concurrent_requests`, `max_daily_calls`, `max_daily_tokens`, and `max_daily_cost_usd` scoped by `(tenant_id, product_id, agent_id, actor_id, role)`) in `backend/app/gateway/quotas.py`
- [X] T016 [US2] Wire `GatewayQuotaManager`, independent per-server `ConnectorCircuitBreaker` (`cb_failure_threshold`, `cb_cooldown_seconds`), per-upstream `timeout_seconds`, `MetricsRegistry` recording, `update_server_status`, and `update_capability_status` (immediate `active`/`disabled`/`revoked` transitions for servers and individual tools with `expected_version_token` optimistic concurrency + mandatory `reason` + `server_revoked` / `circuit_breaker_open` / `quota_exceeded` / `cross_tenant_denied` SIEM alerts) into `McpGatewayService` (`backend/app/gateway/service.py`)
- [X] T017 [US2] Expose quota policy management (`POST /v1/gateway/quotas` supporting `actor_id` & `max_daily_tokens`, restricted to `operator`), `POST /v1/gateway/capabilities/{capability_id}/status`, and HTTP `429` (`Retry-After` header) / `503` (`circuit_open`) / `409` (`stale_state_conflict`) mappings cleanly in `backend/app/gateway/http_app.py`

**Checkpoint**: User Story 2 complete — multi-tenant quota isolation, independent circuit breakers, and immediate revocation verified.

---

## Phase 5: User Story 3 — Consola operativa de gobierno para aprobaciones de herramientas y gestión de cuarentena documental (Priority: P1)

**Goal**: Deliver the Governance Operations Console (`OpsConsoleService` + `OpsConsoleHTTPApp` + XSS-safe `html_renderer.py`) restricting access to `operator` (cross-tenant) and `customer_admin` (strictly tenant-scoped), denying `end_user` (`403`), centralizing all human review queues, enforcing optimistic concurrency (`409`) and mandatory `reason` on every decision, and rendering all untrusted content as strictly escaped plain text with strict CSP headers.

**Independent Test**: Authenticate an `end_user`, a `customer_admin` for `cust_alpha`, and an `operator`; verify `end_user` gets `403`, `customer_admin` sees only `cust_alpha` items across queues, an operator approves a pending tool proposal, releases/retires a `quarantined_suspicious` or `failed_unreadable` manual, and disables a server with mandatory `reason`; verify a simultaneous second transition with stale `expected_version_token` receives `409 Conflict`, and verify seeded `<script>alert(1)</script>` and `<img onerror=...>` payloads in quarantined manuals/messages render inertly escaped in `/ops` with `Content-Security-Policy: default-src 'none'` (`SC-003`, `SC-005`).

### Tests for User Story 3

- [X] T018 [P] [US3] Write security tests in `backend/tests/security/test_ops_console_xss_rbac_and_siem.py` verifying: `end_user` `403` denial on `/v1/ops/*` and `/ops`, `customer_admin` strict tenant isolation (zero `cust_beta` items leaked or actionable by `cust_alpha`), double-operator optimistic concurrency `409 Conflict` on tool approval / quarantine disposition / server & tool revocation, `release_after_remediation` re-indexing sanitized sections (and rejecting unreadable release without clean content), mandatory `reason` validation (`400`), and `0` unescaped `<script>` / `onerror=` / active HTML payloads in rendered `/ops` pages + strict CSP headers (`SC-003`, `SC-005`)

### Implementation for User Story 3

- [X] T019 [P] [US3] Create `backend/app/ops_console/__init__.py` and implement strict XSS-safe server-rendered HTML views (`render_ops_dashboard_html`, `render_trace_timeline_html`, using `html.escape(str(val), quote=True)` on every dynamic value and returning strict security headers `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`) in `backend/app/ops_console/html_renderer.py`
- [X] T020 [US3] Implement `OpsConsoleService` (`list_review_queues` aggregating pending tool proposals from `SqliteProvisioningStore`/`ControlPlaneService`, `quarantined_suspicious`/`failed_unreadable`/`published`/`retired` docs from `SqliteKnowledgeStore`, assisted operation previews from `SqliteSupportStore`, and servers/capabilities from `McpGatewayService`; `submit_decision` enforcing RBAC, tenant scoping, optimistic `expected_version_token` → `409` on conflict, mandatory `reason` `len >= 3`, sanitized re-indexing via `KnowledgeService` on `release_after_remediation` while rejecting unreadable release without clean `remediated_content_base64`, tool-level `disable_tool`/`revoke_tool`/`enable_tool`, `cross_tenant_denied` SIEM alerts, and correlated redacted audit logging) in `backend/app/ops_console/service.py`
- [X] T021 [P] [US3] Add helper methods on `SqliteKnowledgeStore` (`backend/app/knowledge/store.py`) for `list_documents_by_status(tenant_id=..., statuses=...)` and optimistic-concurrency `transition_document_status(tenant_id, product_id, document_id, product_version, locale, expected_updated_at, new_status)` plus `KnowledgeService.release_quarantined_version(...)` (`backend/app/knowledge/service.py`) re-indexing sanitized sections from remediated/custodied bytes atomically without double-transition races
- [X] T022 [US3] Implement `OpsConsoleHTTPApp` (stdlib WSGI exposing `GET /v1/ops/queues`, `POST /v1/ops/decisions`, `GET /v1/ops/traces`, `GET /v1/ops/traces/{trace_id}`, `GET /ops`, `GET /ops/traces/{trace_id}`, `/health/live`, `/health/ready`, `/metrics` with `RuntimeTokenVerifierPort` auth, `additionalProperties: false`, and strict security headers) in `backend/app/ops_console/http_app.py`

**Checkpoint**: User Story 3 complete — RBAC-governed, concurrency-safe, XSS-proof Operations Console verified.

---

## Phase 6: User Story 4 — Visor forense correlacionado por `trace_id` y trazabilidad de extremo a extremo (Priority: P1)

**Goal**: Reconstruct unified, strictly chronological, secret-/PII-redacted cross-plane timelines (`CorrelatedTraceTimeline`) by `trace_id` and multi-criteria filters (`since`, `until`, `tenant_id`, `product_id`, `actor_id`, `outcome`, `security_anomaly_only`) across Control Plane, MCP Gateway, Knowledge MCP, Operational MCP Runtime, Support Agent, and Assisted Operations with strict tenant isolation.

**Independent Test**: Execute a full support query (Support Agent → MCP Gateway → Knowledge MCP + Operational MCP) and a confirmed assisted operation under known `trace_id`s; query `/v1/ops/traces/{trace_id}` and `/ops/traces/{trace_id}` as `operator`, `customer_admin` of `cust_alpha`, and `customer_admin` of `cust_beta`; verify full cross-plane timeline reconstructs in `< 2s` with `0` unredacted secrets/PII, while `cust_beta` receives `404` without confirming trace existence (`SC-004`).

### Tests for User Story 4

- [X] T023 [P] [US4] Write cross-plane E2E integration tests in `backend/tests/integration/test_gateway_and_ops_e2e.py` executing an end-to-end support query routed through `McpGatewayService` + assisted operation confirmation + governance approval, reconstructing the unified `CorrelatedTraceTimeline` by `trace_id` and filters (`< 2s`), verifying `0` secret/PII leakage, and asserting `cust_beta` admin receives `404` (`SC-004`)

### Implementation for User Story 4

- [X] T024 [US4] Implement `ForensicTraceCorrelator` (`get_trace_timeline(auth, trace_id)` and `search_traces(auth, since=..., until=..., tenant_id=..., product_id=..., actor_id=..., outcome=..., security_anomaly_only=...)` querying `SqliteProvisioningStore`, `SqliteGatewayStore`, `SqliteKnowledgeStore`, `RuntimeSQLiteStore`, and `SqliteSupportStore`, normalizing events chronologically, aggregating latencies/costs/citations/security anomalies, applying `redact_value`, enforcing strict `customer_admin` tenant isolation returning `None` / `404` for foreign traces, and emitting `cross_tenant_denied` SIEM alert on cross-tenant trace probes) in `backend/app/ops_console/forensics.py`
- [X] T025 [US4] Wire `ForensicTraceCorrelator` into `OpsConsoleService` (`backend/app/ops_console/service.py`), `OpsConsoleHTTPApp` (`GET /v1/ops/traces`, `GET /v1/ops/traces/{trace_id}`, `GET /ops/traces/{trace_id}` in `backend/app/ops_console/http_app.py`), and `render_trace_timeline_html` (`backend/app/ops_console/html_renderer.py`)

**Checkpoint**: User Story 4 complete — sub-2s redacted cross-plane forensic viewer with strict tenant isolation verified.

---

## Phase 7: User Story 5 — Empaquetado operativo de despliegue, sondas de salud y exportación de observabilidad/SIEM (Priority: P2)

**Goal**: Package all 5 trust-separated AgentLab planes reproducibly under `deploy/` with explicit network policies, expose standardized `/health/live`, `/health/ready`, and `/metrics` endpoints on every HTTP plane, and wire non-blocking SIEM security alert emission for critical anomalies across planes.

**Independent Test**: Validate `deploy/Dockerfile`, `deploy/docker-compose.yml`, `deploy/network-policies.yaml`, and `deploy/entrypoints.py --check`; hit `/health/live`, `/health/ready` (healthy `200` and degraded dependency `503`), and `/metrics` across all 5 planes; trigger seeded critical security anomalies (cross-tenant denial, prompt-injection quarantine, webhook signature failure, circuit-breaker open) and verify redacted `SecurityAlertEvent`s reach the SIEM exporter within `< 30s`, and simulate a down/slow SIEM webhook verifying live support latency remains unaffected and local audit remains intact (`SC-007`).

### Tests for User Story 5

- [X] T026 [P] [US5] Add SIEM outage resilience, critical security alert emission (`cross_tenant_denied`, `prompt_injection_quarantined`, `webhook_signature_denied`, `circuit_breaker_open`), Prometheus/JSON `/metrics` validation, and `/health/live` + degraded `/health/ready` (`503`) + `deploy/` manifest validation tests (`SC-007`) in `backend/tests/security/test_ops_console_xss_rbac_and_siem.py` and `backend/tests/integration/test_gateway_and_ops_e2e.py`

### Implementation for User Story 5

- [X] T027 [P] [US5] Wire optional `metrics: MetricsRegistry | None`, `siem: AsyncBoundedSiemDispatcher | None`, `health_evaluator: HealthProbeEvaluator | None`, and standardized `GET /health/live`, `GET /health/ready`, and `GET /metrics` routes into `RuntimeHTTPApp` (`backend/app/mcp/http_app.py`), `KnowledgeHTTPApp` (`backend/app/mcp/knowledge_http.py`), `KnowledgeService` (`backend/app/knowledge/service.py`, emitting `prompt_injection_quarantined` SIEM alert on quarantine), and `SupportHTTPApp` (`backend/app/support/http_app.py`, emitting `webhook_signature_denied` SIEM alert on failed Slack signature) — completing all 4 `SC-007` SIEM alert producers (`cross_tenant_denied`, `prompt_injection_quarantined`, `webhook_signature_denied`, `circuit_breaker_open`)
- [X] T028 [P] [US5] Author reproducible multi-plane container packaging in `deploy/Dockerfile` (non-root user, Python 3.12-slim, zero mandatory third-party deps) and `deploy/docker-compose.yml` (5 separated services: `control-plane-ops-console`, `mcp-gateway`, `knowledge-mcp`, `operational-mcp-runtime`, `support-agent` across segmented networks `ingress_net`, `gateway_net`, `data_plane_net` with `/health/live` & `/health/ready` healthchecks)
- [X] T029 [P] [US5] Author Kubernetes trust-boundary `NetworkPolicy` manifests enforcing least-privilege plane-to-plane egress/ingress rules in `deploy/network-policies.yaml`
- [X] T030 Implement standardized multi-plane WSGI launcher and offline manifest/probe validator CLI (`python3 -m deploy.entrypoints --check`) in `deploy/entrypoints.py`

**Checkpoint**: User Story 5 complete — reproducible 5-plane packaging, standardized health/metrics probes, and non-blocking SIEM alerting verified.

---

## Phase 8: Polish, Evaluation Suite, Runbook & Cross-Cutting Verification

**Goal**: Deliver reproducible `SC-001`–`SC-007` evaluation dataset & generated report, author operational runbook, and verify `0` regressions across the entire `001`–`007` repository and extended AST runtime boundaries.

- [X] T031 [P] Author reproducible evaluation scenarios dataset covering `SC-001` through `SC-007` in `evals/datasets/gateway_and_ops_scenarios.json`
- [X] T032 [P] Author operational runbook covering MCP Gateway server onboarding & emergency revocation, multi-tenant quota tuning, Operations Console review workflows & quarantine handling, forensic `trace_id` investigations, SIEM integration, and multi-plane deployment in `docs/runbooks/mcp-gateway-and-ops-console.md`
- [X] T033 Implement reproducible evaluation harness test (`backend/tests/evals/test_gateway_and_ops_eval_suite.py`) asserting `SC-001`–`SC-007` and generating `evals/reports/007-mcp-gateway-and-ops-console.md`
- [X] T034 Verify `deploy/entrypoints.py --check` and inspect generated `evals/reports/007-mcp-gateway-and-ops-console.md` confirming `7/7` `SC-001`–`SC-007` PASS
- [X] T035 Run full repository pytest suite (`.venv/bin/pytest -q`) verifying extended AST boundary (`test_runtime_boundary.py`) and `0` regressions across all `001`–`007` test suites

---

## Dependencies & Execution Order

1. **Phase 1 (Setup)** → starts immediately (`T001` → `T002`).
2. **Phase 2 (Foundational)** → depends on Phase 1 (`T003`–`T006` parallelizable across different files, then `T007`); **BLOCKS** all user story phases.
3. **P1 User Stories (largely parallelizable after Phase 2)**:
   - **US1 (`T008`–`T013`)**: Unified MCP Gateway & multi-transport Tool Registry (`McpGatewayService` + `GatewayHTTPApp`).
   - **US2 (`T014`–`T017`)**: Depends on US1 `McpGatewayService` / `GatewayHTTPApp` (`T015` `quotas.py` can run in parallel with US1).
   - **US3 (`T018`–`T022`)**: Governance Operations Console (`T019` `html_renderer.py` and `T021` `knowledge/store.py` helpers can run in parallel; `T020` wires `McpGatewayService` from US1).
   - **US4 (`T023`–`T025`)**: Forensic Trace Correlator (`T024` can run after Phase 2; `T025` wires into US3 `OpsConsoleHTTPApp`).
4. **P2 User Story (`US5`, `T026`–`T030`)**: Depends on Phase 2 `observability/` (`T028`–`T030` `deploy/` files parallelizable immediately after Phase 2; `T027` wires probes & SIEM into existing HTTP apps).
5. **Phase 8 (`T031`–`T035`)**: Depends on all user stories.

## Parallel Execution Examples

- **Phase 2 parallel wave**: `T003` (`observability/metrics.py`), `T004` (`observability/health.py`), `T005` (`observability/siem.py`), `T006` (`gateway/ports.py` + `models.py`).
- **US1 + US2 + US3 parallel wave**: `T009` (`gateway/adapters.py`), `T015` (`gateway/quotas.py`), `T019` (`ops_console/html_renderer.py`), `T021` (`knowledge/store.py`), `T024` (`ops_console/forensics.py`).
- **US5 packaging wave**: `T027` (HTTP health/metrics/SIEM hooks), `T028` (`deploy/Dockerfile` + `docker-compose.yml`), `T029` (`deploy/network-policies.yaml`).

## Implementation Strategy

- **MVP Scope**: Phases 1–3 (`US1`) deliver the unified multi-transport MCP Gateway with deny-by-default allowlisting, scoped token exchange, and transparent Support Agent adapters immediately.
- **Full Release**: Phases 4–8 add centralized multi-tenant quotas/circuit breakers & immediate revocation (`US2`), RBAC/XSS-safe Governance Operations Console with optimistic concurrency (`US3`), sub-2s redacted cross-plane forensic trace viewer (`US4`), reproducible 5-plane packaging + non-blocking SIEM observability (`US5`), and reproducible `SC-001`–`SC-007` evaluation + runbook.


---

## Phase 9: Convergence

- [X] T036 CRITICAL: Enforce full SSRF IP/DNS validation (`_is_forbidden_ip` + DNS resolution check blocking RFC1918 private IPs, link-local/cloud metadata `169.254.169.254`, and non-loopback internal targets) inside `RestTransportAdapter.invoke(...)` (`backend/app/gateway/adapters.py`), with security test coverage verifying SSRF rejection per Constitution III & V / T009 (partial)
- [X] T037 Emit correlated `AuditEvent` into `SqliteProvisioningStore` on `OpsConsoleService.submit_decision(item_type="tool_proposal", ...)` (`backend/app/ops_console/service.py`), include `provisioning_store` in `ForensicTraceCorrelator.search_traces(...)` (`backend/app/ops_console/forensics.py`), and add tests covering `tool_proposal` approve/reject, optimistic concurrency `409 Conflict`, and cross-plane trace visibility in `backend/tests/security/test_ops_console_xss_rbac_and_siem.py` per US3/AC1 / FR-007 / FR-008 / FR-010 (partial)
- [X] T038 Wire open circuit-breaker detection into `GatewayHTTPApp`'s default `HealthProbeEvaluator` (`backend/app/gateway/http_app.py`) so `GET /health/ready` transitions to `503 degraded` whenever an active upstream server's circuit breaker opens (without leaking secrets), with unit/security test coverage per US5/AC1 / FR-011 (partial)
- [X] T039 Add unit/integration tests exercising `GatewayHTTPApp` Streamable HTTP `POST /mcp` JSON-RPC (`initialize`, `tools/list`, `tools/call` allowlisted + shadow-server rejection) in `backend/tests/unit/test_gateway_registry_and_quotas.py` per FR-001 / T012 (partial)

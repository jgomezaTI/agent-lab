# Research & Architectural Decisions: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Feature**: `007-mcp-gateway-and-ops-console`  
**Date**: 2026-12-09  
**Spec**: [spec.md](./spec.md)

## 1. Unified MCP Gateway & Multi-Transport Tool Registry (`FR-001`, `FR-002`, `FR-003`)

- **Decision**: Create an isolated runtime-plane package `backend/app/gateway/` implementing `McpGatewayService`, `SqliteGatewayStore`, `GatewayHTTPApp` (WSGI + Streamable HTTP `/mcp` + REST `/v1/gateway/*`), and pluggable transport adapters behind a uniform `UpstreamTransportAdapterPort`:
  - `McpHttpTransportAdapter` (connects to Knowledge MCP and Operational MCP over Streamable HTTP JSON-RPC),
  - `RestTransportAdapter` (connects to approved REST services via `EgressPolicyGuard` SSRF protection),
  - `InternalPythonTransportAdapter` (invokes vetted in-process Python callables conforming to narrow schemas).
- **Caller Context & Token Exchange**: The Gateway validates incoming bearer tokens against its own `expected_audience="agentlab_mcp_gateway"` using `RuntimeTokenVerifierPort` (`OidcJwksTokenVerifier` in production, `JwtRuntimeTokenVerifier` in local dev) and **never** forwards raw caller tokens upstream. Instead, it uses an injectable `DownstreamTokenIssuerPort` to mint short-lived, upstream-audience-scoped tokens (`knowledge_mcp`, `operational_mcp`) carrying verified `(tenant_id, product_id, actor_id, roles, permissions, trace_id)`.
- **Agent Transparency (`SC-001`)**: Provide thin adapter classes (`GatewayKnowledgeClientAdapter` conforming to `KnowledgeClientPort` and `GatewayOperationalClientAdapter` conforming to `OperationalClientPort`) so `AutonomousSupportAgent` routes through the unified Gateway without modifying its reasoning or citation-verification logic.
- **Rationale**: Preserves Constitution Principles I (Contract-First), III (Least Privilege & Audience Isolation), and VII (Zero mandatory third-party dependencies in `pyproject.toml`), while preventing shadow MCP servers via deny-by-default allowlisting.
- **Alternatives Considered**:
  - *Proxying raw Authorization headers directly*: Rejected — violates `006/FR-007` and Constitution III (confused-deputy token passthrough).
  - *Embedding Gateway inside `backend/app/support/`*: Rejected — breaks trust-boundary separation and prevents other agents or MCP clients from sharing the same Gateway.

## 2. Centralized Quotas, Concurrency Caps, Budgets & Circuit Breakers (`FR-004`, `FR-005`)

- **Decision**: Implement `GatewayQuotaManager` (`backend/app/gateway/quotas.py`) enforcing four independent ceilings per `(tenant_id, product_id, agent_id, role)` and `(tenant_id, actor_id)` scope:
  1. Sliding-window rate limit (`max_requests_per_minute`, thread-safe monotonic timestamps),
  2. Active in-flight concurrency semaphore (`max_concurrent_requests`),
  3. Rolling daily call/estimated-cost budget (`max_daily_cost_usd` and `max_daily_calls`),
  4. Per-upstream timeout (`timeout_seconds`) + independent `ConnectorCircuitBreaker` keyed by `server_id` (reusing `backend/app/connectors/circuit_breaker.py`).
- **Immediate Revocation (`FR-005`, `SC-006`)**: Server/tool status (`active`, `disabled`, `revoked`) and `version_token` are read directly from `SqliteGatewayStore` (WAL mode, indexed lookup `< 1ms`) on every `discover` and `invoke` request, guaranteeing immediate enforcement (`< 1s`, well under the `5s` SLA) without consumer restarts.
- **Rationale**: In-process thread-safe rolling counters + SQLite WAL persistence deliver deterministic isolation (`SC-002`) with zero external Redis requirement while exposing a clean `QuotaStorePort` for distributed Redis backends in future multi-replica deployments.
- **Alternatives Considered**:
  - *Requiring Redis for rate limiting*: Rejected — breaks offline zero-dependency CI and violates Constitution VII (operational simplicity).

## 3. Governance Operations Console, Optimistic Concurrency & XSS Safety (`FR-006`–`FR-009`)

- **Decision**: Create `backend/app/ops_console/` containing:
  - `OpsConsoleService` aggregating actionable review queues across `ControlPlaneService`/`SqliteProvisioningStore` (`003`), `SqliteKnowledgeStore`/`KnowledgeService`/`AsyncIngestionJobQueue` (`005`/`006`), `SqliteSupportStore` (`005`/`006`), `RuntimeSQLiteStore` (`004`), and `McpGatewayService` (`007`),
  - `OpsConsoleHTTPApp` exposing both JSON administrative REST endpoints (`/v1/ops/*`) and a minimal server-rendered HTML operator console (`/ops`, `/ops/queues`, `/ops/traces/{trace_id}`).
- **RBAC & Tenant Scoping (`FR-006`, `SC-003`)**:
  - `end_user` is denied (`403 permission_denied`) on every `/v1/ops/*` and `/ops*` route.
  - `customer_admin` is strictly restricted to records matching `auth.customer_id` (and denied cross-tenant queries without confirming existence of foreign resources).
  - `operator` has cross-tenant visibility and authority for platform-level actions (e.g., Gateway server revocation, global trace search).
- **Optimistic Concurrency (`FR-008`)**: Every state-mutating endpoint requires `expected_version_token` (or `expected_digest` for tool proposals) and a non-empty `reason` (`minLength: 3`). Concurrent transitions compare tokens inside a SQLite `BEGIN IMMEDIATE` transaction; a stale token returns HTTP `409 Conflict` (`stale_state_conflict`) without mutating state.
- **XSS-Safe Rendering (`FR-009`, `SC-005`)**: Server-rendered HTML views escape 100% of dynamic strings with `html.escape(str(val), quote=True)` (no raw HTML interpolation, no `innerHTML`, no inline `<script>` tags) and emit strict HTTP security headers (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`).
- **Rationale**: Zero frontend build-chain complexity, 100% deterministic server-side escaping testable in CI, and complete parity between REST JSON automation and human operator UI.
- **Alternatives Considered**:
  - *Full React/Node SPA*: Rejected — introduces Node build dependencies and DOM XSS surface for an internal governance console that spec explicitly scopes as a "minimal web operator interface".

## 4. Correlated Forensic Trace Viewer (`FR-010`, `SC-004`)

- **Decision**: Implement `ForensicTraceCorrelator` (`backend/app/ops_console/forensics.py`) querying audit tables across all 5 planes (`provisioning_audit_events`, `gateway_audit_events`, `knowledge_audit_events`, `runtime_audit_events`, `support_audit_events`) by `trace_id` or multi-criteria filters (`since`, `until`, `tenant_id`, `product_id`, `actor_id`, `outcome`, `security_anomaly_only`).
- **Normalization & Redaction**: Every raw event is normalized into a uniform chronological `TraceTimelineEvent` (`occurred_at`, `plane`, `action`, `outcome`, `tenant_id`, `product_id`, `actor_id`, `role`, `latency_ms`, `estimated_cost_usd`, `citations`, `security_anomaly`, `metadata`), passed through `redact_value(...)`, and filtered strictly by caller scope (`customer_admin` sees only `tenant_id == auth.customer_id`; foreign `trace_id` returns `404` / empty timeline without confirming existence).
- **Rationale**: Reconstructs complete cross-plane timelines in `< 50ms` (well below the `2s` `SC-004` target) without duplicating audit storage.
- **Alternatives Considered**:
  - *Requiring an external Elasticsearch/Jaeger cluster for trace queries*: Rejected — breaks offline CI; external sinks are fed asynchronously via `FR-012` while transactional SQLite/PostgreSQL stores remain the authoritative forensic source.

## 5. Observability, Metrics, Non-Blocking SIEM Alerting & Multi-Plane Packaging (`FR-011`, `FR-012`, `SC-007`)

- **Decision**:
  - Create `backend/app/observability/` (zero control-plane imports, safe to import from all planes including runtime/gateway/knowledge):
    - `MetricsRegistry` tracking counters, histograms (exact p50/p95 computation), gauges (circuit-breaker states, active concurrency), and estimated cost per tenant/plane, exposing both JSON (`GET /metrics?format=json`) and Prometheus text exposition (`GET /metrics`).
    - `SecurityAlertEvent` & `SiemAlertExporterPort` with `InMemorySiemExporter`, `HttpSiemWebhookExporter` (HTTPS enforced in `production_mode=True`), and `AsyncBoundedSiemDispatcher` (bounded `queue.Queue(maxsize=1024)` + daemon thread). If the external SIEM sink fails or stalls, enqueue never blocks live requests (`put_nowait`), records `siem_export_errors_total` / `siem_dropped_total` metrics, and preserves local transactional audit intact (`Edge Case 3`, `SC-007`).
  - Create `deploy/` packaging artifacts:
    - `deploy/Dockerfile` (non-root Python 3.12-slim image, zero external pip requirements needed for baseline),
    - `deploy/docker-compose.yml` (5 isolated services across 3 Docker networks: `ingress_net`, `gateway_net`, `data_plane_net`, each with `/health/live` and `/health/ready` healthchecks),
    - `deploy/network-policies.yaml` (Kubernetes `NetworkPolicy` manifests enforcing least-privilege plane-to-plane traffic),
    - `deploy/entrypoints.py` (configurable WSGI server launcher + standardized `/health/live` & `/health/ready` health-probe helpers for all 5 planes).
- **Rationale**: Delivers genuine reproducible multi-plane staging/production packaging and SIEM alerting while remaining 100% verifiable offline in CI.
- **Alternatives Considered**:
  - *Synchronous HTTP calls to SIEM on the request path*: Rejected — directly violates `FR-012`, `Edge Case 3`, and `SC-007` (SIEM outage must never degrade support latency).

## 6. AST Trust-Boundary Preservation

- **Decision**: Extend `backend/tests/integration/test_runtime_boundary.py` to verify that `backend/app/gateway/` and `backend/app/observability/` also NEVER import `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `support`, `ops_console`, or `repository_mapper`.
- **Rationale**: Guarantees the Gateway and Observability modules stay strictly within the isolated runtime/infrastructure boundary while `backend/app/ops_console/` sits cleanly in the Governance Control Plane.

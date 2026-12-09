# Implementation Plan: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Branch**: `007-mcp-gateway-and-ops-console` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/007-mcp-gateway-and-ops-console/spec.md` and architectural research in [research.md](./research.md).

## Summary

Deliver AgentLab's unified runtime governance layer, human operations console, cross-plane forensic trace viewer, and reproducible multi-plane deployment & observability stack while preserving zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), strict AST trust boundaries, and 100% offline CI testability:

1. **Unified MCP Gateway & Tool Registry (`backend/app/gateway/`)**: Deny-by-default allowlisted server/capability registry (`SqliteGatewayStore`), multi-transport abstraction (`McpHttpTransportAdapter`, `RestTransportAdapter`, `InternalPythonTransportAdapter`) behind `UpstreamTransportAdapterPort`, zero raw token passthrough via scoped `DownstreamTokenIssuerPort`, centralized `GatewayQuotaManager` (rate, concurrency, daily cost/call budgets, per-upstream timeouts & circuit breakers), immediate runtime server/tool revocation (`< 5s`), WSGI HTTP + Streamable `/mcp` app (`GatewayHTTPApp`), and transparent `GatewayKnowledgeClientAdapter` / `GatewayOperationalClientAdapter` adapters for `AutonomousSupportAgent`.
2. **Governance Operations Console & Forensic Trace Correlator (`backend/app/ops_console/`)**: Role-governed `OpsConsoleService` (`operator` cross-tenant, `customer_admin` strictly tenant-scoped, `end_user` denied `403`) unifying human review queues (tool provisioning proposals, `quarantined_suspicious` & `failed_unreadable` manuals, published/retired versions, assisted operation previews, registered gateway servers), optimistic-concurrency guarded decisions (`expected_version_token` → `409 Conflict` on double transitions + mandatory `reason`), `ForensicTraceCorrelator` reconstructing chronological redacted cross-plane timelines by `trace_id`, and `OpsConsoleHTTPApp` serving both JSON `/v1/ops/*` APIs and XSS-safe escaped HTML `/ops` views with strict CSP headers.
3. **Observability, Metrics & Non-Blocking SIEM Alerting (`backend/app/observability/`)**: `MetricsRegistry` (Prometheus text & JSON `/metrics`, p50/p95 latencies, quota denials, circuit-breaker states, estimated cost), `SecurityAlertEvent`, and `AsyncBoundedSiemDispatcher` (bounded non-blocking queue + `HttpSiemWebhookExporter` / `InMemorySiemExporter`) ensuring external SIEM outages never block live requests or lose local audit records.
4. **Multi-Plane Deployment Packaging & Health Probes (`deploy/`)**: Reproducible `Dockerfile`, `docker-compose.yml` (5 separated planes across isolated networks), Kubernetes `network-policies.yaml`, and `deploy/entrypoints.py` with standardized `/health/live` and `/health/ready` endpoints across all planes.

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4)  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `html`, `http.server`, `urllib.request`, `threading`, `queue`, `time`, `datetime`, `json`, `hashlib`, `hmac`, `re`, `pathlib`); zero mandatory third-party dependencies in `pyproject.toml`.  
**Storage**: SQLite WAL (`gateway.db` for allowlisted servers, capabilities, quota policies, and gateway audit events; read/correlate across existing `provisioning.db`, `knowledge.db`, `runtime.db`, and `support.db`).  
**Testing**: `pytest` + `unittest` across contract, unit, security (XSS/RBAC/concurrency/SIEM), integration E2E, AST runtime-boundary, and reproducible `SC-001`–`SC-007` evaluation suites.  
**Target Platform**: Linux server / OCI containers (`deploy/Dockerfile`, `deploy/docker-compose.yml`, Kubernetes `NetworkPolicy`).  
**Project Type**: Modular multi-plane backend services, unified MCP Gateway, server-rendered Operations Console, observability/SIEM library, and deployment packaging.  
**Performance Goals**:
- Runtime server/tool revocation effective `< 5s` (target `< 50ms` via direct indexed lookup, `SC-006`).
- Forensic `trace_id` timeline reconstruction `< 2s` (target `< 50ms`, `SC-004`).
- Critical SIEM alert dispatch `< 30s` (target `< 500ms` async background flush, `0` blocking overhead on live requests when SIEM sink is down, `SC-007`).
- Single-tenant quota saturation or single-upstream failure introduces `0` degradation to healthy tenants/upstreams (`SC-002`).  
**Constraints**:
- Preserve and extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): `backend/app/mcp/`, `backend/app/capabilities/`, `backend/app/connectors/`, `backend/app/knowledge/`, `backend/app/gateway/`, and `backend/app/observability/` MUST NEVER import `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `support`, `ops_console`, or `repository_mapper`.
- Zero raw caller token passthrough in MCP Gateway (`FR-003`); `production_mode=True` enforces `https://` for remote upstreams and SIEM webhooks.
- Zero unescaped dynamic HTML in Ops Console (`html.escape(..., quote=True)` + strict CSP, `FR-009`, `SC-005`).
- 100% backward compatibility with `001`–`006` (`165/165` existing tests passing).  
**Scale/Scope**: Unified governance gateway, internal operator/tenant-admin console, cross-plane forensics, SIEM alerting, and staging/production packaging (public end-user self-service portals and product-specific pilot bridges/load tests are out of scope — covered in `008-pilot-product-bridge-and-load-evals`).

## Constitution Check

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 4 canonical contracts (`gateway-server.schema.json`, `security-alert.schema.json`, `correlated-trace.schema.json`, `gateway-and-ops-api.openapi.json`); transport-neutral ports (`UpstreamTransportAdapterPort`, `DownstreamTokenIssuerPort`, `QuotaStorePort`, `SiemAlertExporterPort`). | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Gateway, Ops Console, and Forensic Correlator operate strictly on allowlisted runtime servers, custodied docs, and transactional audit stores; AST boundary enforced. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Deny-by-default server/tool allowlist, scoped token exchange without raw passthrough, consumer agents blocked from server registration, `end_user` blocked (`403`) on Ops Console, `customer_admin` strictly tenant-scoped on queues & traces. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Ops Console centralizes human approval/rejection/revocation of tool proposals and quarantine disposition with optimistic concurrency (`409` on double transitions) and mandatory operator reason. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | All untrusted manual excerpts, security findings, and user messages rendered strictly as escaped plain text with CSP `default-src 'none'` (`0` XSS); per-upstream timeouts, quotas, and circuit breakers bound failures. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility** | Cross-plane `CorrelatedTraceTimeline` by `trace_id`, redacted SIEM `SecurityAlertEvent`s, structured Prometheus/JSON metrics, reproducible `SC-001`–`SC-007` dataset & generated report, and runbook. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero mandatory third-party dependencies, server-rendered minimal HTML UI without JS bundler overhead, bounded stdlib async SIEM queue, and clean multi-plane Docker/K8s packaging. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/007-mcp-gateway-and-ops-console/
├── spec.md                                           # Feature specification
├── plan.md                                           # This file
├── research.md                                       # Phase 0 architectural decisions
├── data-model.md                                     # Phase 1 entities, state transitions, SQLite DDL
├── quickstart.md                                     # Phase 1 validation guide
├── checklists/requirements.md                        # Spec quality checklist (16/16)
├── contracts/
│   ├── gateway-server.schema.json
│   ├── security-alert.schema.json
│   ├── correlated-trace.schema.json
│   └── gateway-and-ops-api.openapi.json
└── tasks.md                                          # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
contracts/
├── gateway-server.schema.json
├── security-alert.schema.json
├── correlated-trace.schema.json
└── gateway-and-ops-api.openapi.json

backend/app/
├── observability/                                    # Shared zero-dependency Observability & SIEM plane (isolated from control-plane)
│   ├── __init__.py
│   ├── metrics.py                                    # MetricsRegistry (counters, p50/p95 histograms, gauges, Prometheus & JSON export)
│   ├── health.py                                     # Standard /health/live & /health/ready probe evaluator
│   └── siem.py                                       # SecurityAlertEvent, SiemAlertExporterPort, InMemory/HttpWebhook exporters, AsyncBoundedSiemDispatcher
│
├── gateway/                                          # Unified MCP Gateway & Tool Registry plane (isolated from control-plane/support)
│   ├── __init__.py
│   ├── ports.py                                      # UpstreamTransportAdapterPort, DownstreamTokenIssuerPort, QuotaStorePort
│   ├── models.py                                     # RegisteredUpstreamServer, GatewayCapability, GatewayQuotaPolicy, GatewayInvocationResult
│   ├── store.py                                      # SqliteGatewayStore (allowlisted servers, capabilities, quotas, optimistic version_token, audit)
│   ├── quotas.py                                     # GatewayQuotaManager (RPM sliding window, concurrency caps, daily call/cost budgets)
│   ├── adapters.py                                   # McpHttpTransportAdapter, RestTransportAdapter, InternalPythonTransportAdapter
│   ├── service.py                                    # McpGatewayService (discover, invoke, register, revoke/disable, CB + quota + SIEM hooks)
│   ├── client_bridge.py                              # GatewayKnowledgeClientAdapter & GatewayOperationalClientAdapter (for Support Agent)
│   └── http_app.py                                   # GatewayHTTPApp (WSGI /v1/gateway/*, /mcp JSON-RPC, /health/live, /health/ready, /metrics)
│
├── ops_console/                                      # Governance Operations Console & Forensic Plane
│   ├── __init__.py
│   ├── forensics.py                                  # ForensicTraceCorrelator (cross-plane trace_id reconstruction, filtering, tenant isolation, redaction)
│   ├── service.py                                    # OpsConsoleService (unified queues, RBAC, optimistic concurrency decisions across 003/004/005/006/007)
│   ├── html_renderer.py                              # Strict XSS-safe server-rendered HTML UI (html.escape + CSP headers)
│   └── http_app.py                                   # OpsConsoleHTTPApp (WSGI /v1/ops/*, /ops, /health/live, /health/ready, /metrics)
│
├── knowledge/
│   ├── store.py                                      # Extended: list_documents_by_status & optimistic transition_document_status
│   └── service.py                                    # Extended: optional SIEM prompt_injection_quarantined alert & remediated release re-indexing
│
├── mcp/
│   ├── http_app.py                                   # Extended: /health/live, /health/ready, /metrics hooks
│   └── knowledge_http.py                             # Extended: /health/live, /health/ready, /metrics hooks
│
└── support/
    └── http_app.py                                   # Extended: /health/live, /health/ready, /metrics + SIEM webhook alert hook

deploy/
├── Dockerfile                                        # Non-root multi-plane Python 3.12 container image
├── docker-compose.yml                                # 5 isolated AgentLab planes across segmented networks with healthchecks
├── network-policies.yaml                             # Kubernetes NetworkPolicy trust-boundary definitions
└── entrypoints.py                                    # Standardized multi-plane WSGI launcher & manifest validator

backend/tests/
├── contract/test_gateway_and_ops_contracts.py
├── unit/test_gateway_registry_and_quotas.py
├── security/test_ops_console_xss_rbac_and_siem.py
├── integration/test_gateway_and_ops_e2e.py
├── integration/test_runtime_boundary.py              # Extended: enforce AST isolation for gateway/ & observability/
└── evals/test_gateway_and_ops_eval_suite.py

evals/
├── datasets/gateway_and_ops_scenarios.json
└── reports/007-mcp-gateway-and-ops-console.md

docs/runbooks/
└── mcp-gateway-and-ops-console.md
```

**Structure Decision**: Place `observability/` and `gateway/` as isolated runtime/infrastructure packages (verified by `test_runtime_boundary.py` to never import control-plane or `ops_console`), place `ops_console/` cleanly in the governance control plane aggregating the existing `003`–`007` administrative surfaces, and package all 5 trust-separated planes reproducibly under `deploy/`.

## Complexity Tracking

No Constitution violations introduced; every component uses zero mandatory external dependencies behind clean Protocol ports so offline CI and live multi-container staging share identical governance, quota, XSS-safety, and SIEM-alerting invariants.

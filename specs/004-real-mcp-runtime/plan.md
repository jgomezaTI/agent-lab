# Implementation Plan: Governed Real MCP Runtime & Operational Connector Plane

**Branch**: `004-real-mcp-runtime` | **Date**: 2026-12-03 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-real-mcp-runtime/spec.md` (including all 5 clarified decisions from `Session 2026-12-03`).

## Summary

Deliver a standalone, production-aligned **Governed Real MCP Runtime & Operational Connector Plane** that loads cryptographically verified, human-approved tool artifacts produced by `002`/`003`, exposes them dynamically over **MCP Streamable HTTP (JSON-RPC 2.0 over HTTP)** and **REST interoperability endpoints** from a single transport-neutral core, executes each invocation inside an **isolated clean-environment subprocess (`python -I`)** with host-mediated connector RPC, enforces **audience-bound signed JWT authentication** with zero token passthrough, defends against **SSRF, indirect prompt injection, oversized payloads (two-stage retryable `payload_too_large` without unilateral truncation), runaway agent loops, and downstream outages**, and supports **role-based atomic activation, emergency single-tool revocation, and instant version rollback** backed by an independent SQLite WAL runtime store (`runtime.db`) that continues serving seamlessly when the control plane or source repositories are offline.

## Technical Context

**Language/Version**: Python 3.12+ (verified locally on Python 3.14.4)  
**Primary Dependencies**: Python 3.12+ standard library only (`sqlite3`, `hmac`, `hashlib`, `base64`, `json`, `subprocess`, `ipaddress`, `socket`, `urllib`, `http.server`, `wsgiref`, `threading`, `time`, `dataclasses`, `typing.Protocol`); zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), with optional FastAPI router adapter behind ports.  
**Storage**: Dedicated independent SQLite WAL database (`runtime.db`, strictly isolated from `003`'s `control_plane.db`) for immutable `DeployedToolPackage` versions, atomic `ToolDeploymentSlot` pointers, `OperationalConnectorBinding` configs (secret references only), `LifecycleControlEvent` logs, `PendingCapabilityRequest` queue, and append-only secret-redacted `runtime_audit_events`.  
**Testing**: `pytest` + `unittest` across contract, unit, security, integration, and evaluation suites; offline local mock customer HTTP API connector + real Streamable HTTP wire client.  
**Target Platform**: Linux server (modular monolith with strict AST-enforced separation between Control Plane and Runtime Data Plane).  
**Project Type**: Governed MCP Runtime & Operational Connector HTTP service + Python library modules (`backend/app/mcp/`, `backend/app/connectors/`, `backend/app/capabilities/`).  
**Performance Goals**:
- Revocation and rollback propagation `<= 5s` (target `< 50ms` via atomic SQLite `BEGIN IMMEDIATE` + synchronous cache slot purge — `SC-005`).
- Opt-in partitioned read cache reduces repeat read-tool p95 latency by `>= 60%` (`SC-006`).
- Default configurable per-tool execution timeout `10s`, circuit breaker trips at `5` consecutive failures (`30s` cooldown), trace loop cap `10` calls / `2` identical failures (`FR-008`, `FR-013`, `FR-014`).

**Constraints**:
- Zero runtime imports of control-plane packages (`orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `repository_mapper`) — enforced by AST tests.
- 100% operational continuity while control plane and source repositories are unavailable (`FR-003`, `SC-009`).
- Zero token passthrough (`FR-005`, `SC-003`), zero direct network from tool subprocesses (`FR-006`), zero unilateral truncation (`FR-010`), zero inline code generation (`FR-018`).
- Full backward compatibility with `001`–`003` (`InMemoryCapabilityRegistry`, `MockGateway`, `MockRuntime`, `contracts/capability-registry.schema.json`, and all 104 existing tests).

**Scale/Scope**: Multi-customer, multi-product, multi-environment read-only operational MCP runtime (v1 read-only / `sensitive_read` tools; write actions explicitly out of scope until separately ratified).

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-verified after Phase 1 design.*

| Principle | Pre-Research Gate | Post-Design Verification | Status |
|---|---|---|---|
| **I. Contract-First & Library-First** | Every new boundary starts with JSON Schemas + OpenAPI 3.1; MCP Streamable HTTP & REST share `GovernedMCPRuntime`. | Defined `deployed-tool-package.schema.json`, `operational-connector-binding.schema.json`, `semantic-runtime-error.schema.json`, and `mcp-runtime-api.openapi.json`; transport-neutral core in `backend/app/mcp/runtime.py`. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Runtime must never read source repositories or require control plane availability. | Independent `runtime.db` stores self-contained approved artifacts + provenance (`source_commit`, `graph_id`, `proposal_id`); tools execute strictly against `OperationalConnectorBinding`; AST tests forbid `repository_mapper`/`provisioning` imports. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Deny-by-default audience-bound auth, zero token passthrough, isolated per-invocation subprocess, partitioned caches/rate limits, strict SSRF/egress guard. | `JwtRuntimeTokenVerifier` verifies signature/`alg`/`iss`/`sub`/`aud`/`exp`/`nbf` + scope claims; `SubprocessToolExecutor` runs `python -I` with host-mediated connector RPC; `EgressPolicyGuard` blocks private IPs/schemes/cross-domain redirects; unauthorized tools are indistinguishable from unavailable (`404`/`tool_unavailable`). | **PASS** |
| **IV. Human-Governed Generation & Publication** | Only digest-verified, human-approved packages can activate; runtime never generates code inline. | `integrity.py` recomputes exact canonical SHA-256 `package_digest` and validates `approval_decision.decision == "approved"` on every activate/load/rollback; missing tools only write `PendingCapabilityRequest`. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Treat descriptions and connector responses as untrusted data; enforce bounded loops, timeouts, payload limits, and redaction. | `content_guard.py` scans for prompt-injection patterns, redacts secrets/PII via `backend.app.audit.events.redact_value`, wraps output as `untrusted_external_data` + `<untrusted_tool_output>`; `TraceLoopGuard`, multi-scope rate limits, 3-state circuit breaker, and non-truncating `payload_too_large` enforce strict bounds. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility** | Every operation correlated by `trace_id`, secret-redacted, with reproducible fixtures and eval reports. | `runtime_audit_events` + `lifecycle_events` capture actor, agent, scope, tool version, source (`connector`/`cache`), latency, payload bytes, and outcome per `trace_id`; offline eval suite + `evals/reports/004-real-mcp-runtime.md`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Read-only scope first, modular monolith, zero unnecessary external infrastructure, explicit rollback runbook. | Read-only / `sensitive_read` tools enforced (`write`/`irreversible` rejected); zero third-party deps; atomic rollback + `docs/runbooks/mcp-runtime-operations.md`. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/004-real-mcp-runtime/
├── spec.md                                           # Clarified feature specification
├── plan.md                                           # This file (/speckit-plan output)
├── research.md                                       # Phase 0 architectural & security decisions
├── data-model.md                                     # Phase 1 entities, state machines, SQLite WAL DDL
├── quickstart.md                                     # Phase 1 verification & local run guide
├── checklists/
│   └── requirements.md                               # Specification quality checklist (16/16 pass)
├── contracts/
│   ├── deployed-tool-package.schema.json             # Immutable deployed artifact schema
│   ├── operational-connector-binding.schema.json     # Approved connector binding schema
│   ├── semantic-runtime-error.schema.json            # Sanitized semantic error schema
│   └── mcp-runtime-api.openapi.json                  # OpenAPI 3.1 (MCP Streamable HTTP + REST + Lifecycle)
└── tasks.md                                          # Phase 2 output (/speckit-tasks — NOT created here)
```

### Source Code (repository root)

```text
contracts/
├── capability-registry.schema.json                   # Existing 001 schema (preserved intact)
├── deployed-tool-package.schema.json                 # Canonical copy synced from specs/004/contracts/
├── operational-connector-binding.schema.json         # Canonical copy synced from specs/004/contracts/
├── semantic-runtime-error.schema.json                # Canonical copy synced from specs/004/contracts/
└── mcp-runtime-api.openapi.json                      # Canonical copy synced from specs/004/contracts/

backend/app/
├── capabilities/                                     # Runtime Data Plane: verified durable package store
│   ├── __init__.py                                   # Existing
│   ├── ports.py                                      # Existing + RuntimeStorePort
│   ├── registry.py                                   # Existing InMemoryCapabilityRegistry (untouched)
│   ├── service.py                                    # Existing CapabilityService (untouched)
│   ├── integrity.py                                  # Standalone SHA-256 package_digest & approval verifier
│   └── runtime_store.py                              # Independent SQLite WAL store + atomic slot transitions
│
├── connectors/                                       # Runtime Data Plane: operational connector plane
│   ├── __init__.py
│   ├── ports.py                                      # CustomerConnectorPort, SecretProviderPort
│   ├── models.py                                     # OperationalConnectorBinding, ConnectorResponse
│   ├── secrets.py                                    # InMemorySecretProvider, EnvSecretProvider (secret:// refs)
│   ├── ssrf_guard.py                                 # Scheme, DNS/IP, domain allowlist & redirect SSRF guard
│   ├── circuit_breaker.py                            # 3-state (closed/open/half_open) isolated circuit breaker
│   ├── http_connector.py                             # Stdlib HTTP operational connector with cancel propagation
│   └── mock_customer_api.py                          # Local multi-customer mock HTTP API for offline CI & smoke
│
├── mcp/                                              # Runtime Data Plane: Governed MCP Runtime & transports
│   ├── __init__.py                                   # Existing
│   ├── ports.py                                      # Existing ToolGateway + RuntimeTokenVerifierPort, ToolExecutorPort
│   ├── mock_gateway.py                               # Existing 001 compatibility (untouched)
│   ├── mock_runtime.py                               # Existing 001 compatibility (untouched)
│   ├── config.py                                     # RuntimePolicyConfig (configurable protection defaults)
│   ├── errors.py                                     # SemanticRuntimeError & HTTP/JSON-RPC error mappers
│   ├── auth.py                                       # RuntimeAuthContext & HS256 JwtRuntimeTokenVerifier
│   ├── contracts.py                                  # Strict JSON Schema input validator, output projector & size guard
│   ├── content_guard.py                              # Prompt-injection detector, redaction & untrusted framing
│   ├── cache.py                                      # Opt-in strictly partitioned LRU+TTL read cache + slot purge
│   ├── guards.py                                     # Multi-scope sliding-window rate limiters & TraceLoopGuard
│   ├── subprocess_executor.py                        # Isolated `python -I` per-call runner + host connector RPC bridge
│   ├── runtime.py                                    # Transport-neutral GovernedMCPRuntime & lifecycle controller
│   ├── jsonrpc.py                                    # MCP Streamable HTTP JSON-RPC 2.0 protocol dispatcher
│   ├── http_app.py                                   # Zero-dep stdlib WSGI RuntimeHTTPApp (/mcp + /v1/runtime/*)
│   ├── server.py                                     # Standalone ThreadingHTTPServer entrypoint + disconnect tracking
│   ├── fastapi_router.py                             # Optional FastAPI mount adapter
│   └── client.py                                     # Real Streamable HTTP MCPHttpClient (urllib)
│
└── agents/                                           # Consumer side ONLY (never imported by runtime packages)
    └── consumer_agent.py                             # Autonomous dynamic MCP consumer agent (zero hardcoded tool routing)

backend/tests/
├── contract/
│   └── test_runtime_contracts.py                     # Schema & OpenAPI contract validation tests
├── unit/
│   ├── test_runtime_integrity_and_store.py           # Digest verification, atomic SQLite slot transitions, rollback
│   ├── test_jwt_auth_and_secrets.py                  # Signature, alg downgrade, aud/exp/nbf, zero token passthrough
│   ├── test_ssrf_and_circuit_breaker.py              # Private/loopback IP, scheme, redirects, 3-state CB
│   ├── test_contracts_content_and_cache.py           # Input validation, projection, payload_too_large, cache partitioning
│   └── test_subprocess_executor.py                   # Clean env, zero shared state, host RPC, timeout/cancel kill
├── security/
│   └── test_mcp_runtime_security.py                  # Cross-customer isolation, prompt injection, SSRF, tamper attacks
├── integration/
│   ├── test_runtime_boundary.py                      # Extended AST boundary check (+ connectors/, forbidding provisioning/mapper)
│   └── test_mcp_runtime_e2e.py                       # Real Streamable HTTP + REST, consumer agent, revocation, cancel, CP-down
└── evals/
    └── test_runtime_eval_suite.py                    # Reproducible SC-001..SC-012 evaluation harness

evals/
├── datasets/
│   └── runtime_scenarios.json                        # Deterministic 004 evaluation scenarios (SC-001..SC-012)
└── reports/
    └── 004-real-mcp-runtime.md                       # Generated 004 evaluation evidence report

docs/runbooks/
└── mcp-runtime-operations.md                         # Operational runbook: auth rotation, revocation, rollback, CP outage
```

**Structure Decision**: Place all runtime data-plane code strictly inside `backend/app/mcp/`, `backend/app/capabilities/`, and a new focused domain module `backend/app/connectors/`, reusing only shared read-only primitives (`backend/app/policies/` and `backend/app/audit/`). Keep `backend/app/agents/consumer_agent.py` strictly on the consumer side communicating over `backend/app/mcp/client.py` (wire HTTP), guaranteeing a strict one-way dependency verified automatically by AST boundary tests. This preserves AgentLab's modular monolith simplicity (Constitution VII) while establishing a clean, deployable runtime boundary ready for future process/service extraction.

## Research Decisions Summary

Detailed rationale and rejected alternatives are recorded in [research.md](./research.md):

1. **MCP Streamable HTTP + REST Interop (`D1`)**: `POST /mcp` JSON-RPC 2.0 (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) + `/v1/runtime/*` REST routes over one transport-neutral `GovernedMCPRuntime` in stdlib WSGI + optional FastAPI adapter (`FR-001`).
2. **Audience-Bound HS256 JWT Auth & Zero Token Passthrough (`D2`)**: Pluggable `RuntimeTokenVerifierPort` validating signature, strict `alg` allowlist, `iss`, `sub`, `aud`, `exp`/`nbf` + clock skew, and tenant/permission/role claims; `RuntimeAuthContext` never stores raw tokens; connectors pull isolated credentials via `SecretProviderPort` (`FR-004`, `FR-005`).
3. **Per-Invocation `python -I` Subprocess with Host-Mediated Connector RPC (`D3`)**: Clean-env ephemeral subprocess per call with socket/urllib lockdown and newline-JSON RPC proxy to host connectors, matching `002`/`003`'s exact generated `tool_impl.py` function signature, with instant `proc.kill()` + socket teardown on timeout or client disconnect (`FR-006`, `FR-016`).
4. **Strict Validation, No-Truncation `payload_too_large` & Untrusted Data Guard (`D4`)**: Pre-call JSON Schema validation, post-call strict field projection, non-truncating `payload_too_large` (`retryable=true` + `total_available` + pagination/limit hints) on `max_items`/`max_payload_bytes` overflow, secret/PII redaction, and indirect prompt-injection detection + `<untrusted_tool_output>` framing (`FR-009`, `FR-010`, `FR-012`).
5. **SSRF/Egress Guard, Multi-Scope Rate Limits, 3-State Circuit Breaker & Partitioned Read Cache (`D5`)**: Scheme/DNS-IP/domain-allowlist/redirect enforcement, 3-tier rate limits, `TraceLoopGuard` (`max_calls_per_trace=10`, `max_identical_failures=2`), 3-state circuit breaker (`5` failures / `30s` cooldown), `tool_timeout=10s`, and opt-in LRU+TTL cache (`60s` / `1000` entries) partitioned by `(customer_id, product_id, environment, permission_scope, tool_name, tool_version, canonical_args)` and purged on every lifecycle transition (`FR-008`, `FR-011`, `FR-013`, `FR-014`).
6. **Independent SQLite WAL Store & Role-Based Atomic Lifecycle (`D6`)**: Dedicated `runtime.db` decoupled from `control_plane.db`, independent canonical SHA-256 `package_digest` re-verification on deploy/load/rollback, `BEGIN IMMEDIATE` atomic swaps for activate/revoke/rollback authorized by any scoped `runtime_operator` or `approver` (non-user-bound, recording `actor_id`), and immutable in-flight version snapshots (`FR-002`, `FR-003`, `FR-017`).
7. **Strict Control-Plane Separation & Autonomous Consumer Verification (`D7`)**: Extended AST import guard covering `mcp/`, `capabilities/`, and `connectors/`; missing capabilities only enqueue `PendingCapabilityRequest`; independent `consumer_agent.py` validates dynamic discovery, composition, and 2-stage failure recovery purely over MCP HTTP (`FR-018`, `FR-019`).

## Complexity Tracking

No Constitution violations were introduced. Adding `backend/app/connectors/` as a sibling runtime module inside the existing `backend/app/` modular monolith keeps deployment simple (Constitution VII) while isolating SSRF/egress, secret resolution, and circuit-breaker responsibilities behind clean ports.

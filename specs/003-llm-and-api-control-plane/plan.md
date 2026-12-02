# Implementation Plan: Autonomous Multi-Agent LLM Control Plane & Approval API

**Branch**: `003-llm-and-api-control-plane` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-llm-and-api-control-plane/spec.md`

## Summary

AgentLab will connect real language-model reasoning adapters behind the four AI agent roles
established in `002` (`OrchestratorAgent`, `ToolGeneratorAgent`, `SecurityReviewerAgent`,
`OptimizationReviewerAgent`), wrap outbound calls in a resilient provider-neutral gateway
(`backend/app/llm/`), add crash-safe durable persistence with per-stage checkpoints
(`backend/app/storage/sqlite_store.py`), introduce an asynchronous fair per-customer run
scheduler with automatic startup recovery and in-flight cancellation
(`backend/app/orchestration/scheduler.py`), expose an authenticated operational and human
approval API (`backend/app/api/`), and ship a reproducible regression evaluation harness
(`backend/app/evals/harness.py`).

All nine clarification decisions from `spec.md` are encoded directly into the design:
asynchronous background execution with fair per-customer queuing, automatic checkpoint
recovery on startup, unlimited AI-driven `needs_clarification` pauses (within global budget,
24h default TTL per pause), 24h default `review` expiration (`expired`), environment-aware
`four-eyes` separation of duties (`staging`/`production`), single security-evaluated backup
`ModelProfile` failover, and strict zero persistence of raw outbound prompts or raw model
responses (storing only structured contract outputs, `prompt_template_version`, and
redacted `reasoning_summary`).

## Technical Context

**Language/Version**: Python 3.12+ (validated locally on Python 3.14.4)

**Primary Dependencies**: Python standard library (`sqlite3`, `urllib.request`, `http.server`,
`threading`, `concurrent.futures`, `dataclasses`, `typing.Protocol`, `json`, `hashlib`, `re`,
`time`) for the core LLM HTTP adapters, SQLite WAL store, async fair scheduler, transport-
independent API controller, WSGI/HTTP server, and evaluation harness. FastAPI/Uvicorn and
PostgreSQL/vendor SDKs remain clean optional adapters behind explicit ports so zero-dependency
local testing continues to work out of the box.

**Storage**: Durable SQLite database in WAL mode (`SqliteProvisioningStore`) behind
`ProvisioningStorePort` with `BEGIN IMMEDIATE` atomic approval transactions and per-stage
checkpoints; PostgreSQL drops in behind `ProvisioningStorePort` without changing domain code.

**Testing**: `unittest` (stdlib) and `pytest` (optional dev dependency) covering JSON/OpenAPI
contracts, pre-egress redaction, bounded format/transient retries, backup failover, SQLite
restart & checkpoint recovery, concurrent approve/reject races, `four-eyes` RBAC,
`needs_clarification` pause/resume, 24h expiration, cancellation, and regression eval gating.

**Target Platform**: Linux/macOS/Windows local dev and Linux CI/staging/production services.

**Project Type**: Modular Python monolith extending `backend/app/` with `llm/`, `storage/`,
`api/`, and `evals/` packages plus JSON/OpenAPI contracts in `contracts/`.

**Performance Goals**: Immediate `<50ms` `202 Accepted` enqueue response on `POST /v1/provisioning/runs`,
fair per-customer scheduling (`max_active_per_customer=2`, `max_queue_depth_per_customer=20`),
`<5s` offline evaluation runs with `StubLLMProvider`, and bounded live-model step timeouts
(default `30s` per step, `120s` total active execution).

**Constraints**: Never persist raw outbound prompts or raw model responses; redact/block
secrets before any outbound HTTP call; enforce non-bypassable guardrails outside all models;
enforce `four-eyes` in `staging`/`production`; enforce 24h review/clarification expirations;
fail closed on persistent provider/schema faults; maintain strict control-plane vs.
runtime-plane import boundary (`backend/app/mcp/` and `backend/app/capabilities/` never
import `llm/`, `storage/`, `api/`, `orchestration/`, or `agents/`).

**Scale/Scope**: Single-node multi-tenant control plane supporting concurrent customers and
products with fair queuing, pluggable LLM providers, durable SQLite checkpoints, and
versioned regression benchmarks.

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

- **I. Contract-First and Library-First Design**: PASS (Pre-research & Post-design).
  `ModelProfile`, `ModelInvocationTelemetry`, `EvaluationReport`, and `Control Plane API`
  are defined as JSON Schema / OpenAPI 3.1 contracts; `ControlPlaneService` and
  `ResilientLLMClient` are pure library modules independent of HTTP/FastAPI transport.
- **II. Repository Analysis Is Evidence, Not Runtime Authority**: PASS (Pre-research &
  Post-design). Control-plane LLM generation consumes scoped graphs as design evidence;
  runtime modules retain zero dependency on control-plane packages.
- **III. Least Privilege and Customer Isolation**: PASS (Pre-research & Post-design).
  RBAC (`requester`, `approver`, `auditor`) is scoped by `(customer_id, product_id)` with
  deny-by-default authorization; `four-eyes` is enforced in `staging`/`production`; API keys
  come exclusively from external environment/secret references.
- **IV. Human-Governed Generation and Publication**: PASS (Pre-research & Post-design).
  Real LLMs sit inside `ProvisioningGuardrails` and cannot waive deterministic checks, skip
  mandatory reviews, or auto-publish; human approval is atomic, digest-bound, and expires
  after 24 hours by default.
- **V. Untrusted Content and Defensive Agent Boundaries**: PASS (Pre-research & Post-design).
  `PreEgressSanitizer` redacts secrets, aborts fail-closed on unredactable credentials, wraps
  external content in `<untrusted_data>` delimiters, enforces context token ceilings, and
  bounds retries/failover/budgets.
- **VI. Traceability, Evaluation, and Reproducibility**: PASS (Pre-research & Post-design).
  Every call records `ModelInvocationTelemetry` (`model_profile_id`, `prompt_template_version`,
  redacted `reasoning_summary`, tokens, cost, latency) under `trace_id` without persisting
  raw prompts/responses; `ControlPlaneEvalHarness` blocks regressive candidates.
- **VII. Incremental Delivery and Operational Simplicity**: PASS (Pre-research & Post-design).
  Extends the modular monolith using stdlib SQLite WAL + HTTP JSON adapters behind clean
  ports before introducing external brokers or distributed services.

## Project Structure

### Documentation (this feature)

```text
specs/003-llm-and-api-control-plane/
├── spec.md                                   # Feature specification (10 US, 20 FR, 12 SC, 9 clarifications)
├── plan.md                                   # This implementation plan
├── research.md                               # Phase 0 architectural & technical decisions
├── data-model.md                             # Phase 1 entities, SQLite checkpoints, state machine
├── quickstart.md                             # Phase 1 validation & local run guide
├── checklists/
│   └── requirements.md                       # Spec quality checklist (16/16 PASS)
├── contracts/
│   ├── model-profile.schema.json             # ModelProfile JSON Schema
│   ├── model-telemetry.schema.json           # ModelInvocationTelemetry JSON Schema
│   ├── persisted-provisioning-record.schema.json # Extended 003 PersistedProvisioningRecord Schema
│   ├── evaluation-report.schema.json         # EvaluationReport JSON Schema
│   └── control-plane-api.openapi.json        # Control Plane OpenAPI 3.1 contract (with requestBody schemas)
└── tasks.md                                  # Phase 2 output ($speckit-tasks — not created here)
```

### Source Code (repository root)

```text
agent-lab/
├── backend/
│   ├── app/
│   │   ├── llm/                              # NEW: Provider-neutral LLM gateway & prompt safety
│   │   │   ├── __init__.py
│   │   │   ├── models.py                     # ModelProfile, PromptTemplateVersion, ModelInvocationTelemetry, EscalationPayload
│   │   │   ├── ports.py                      # LLMProviderPort, LLMRequest, LLMResponse
│   │   │   ├── prompt_registry.py            # Immutable versioned prompts + <untrusted_data> framing
│   │   │   ├── sanitizer.py                  # PreEgressSanitizer (redaction, PEM abort, token budget pruning)
│   │   │   ├── resilient_client.py           # JSON schema validation, 2 format retries, 2 transient retries, 1 backup failover
│   │   │   └── providers.py                  # OpenAICompatibleProvider, GeminiProvider (urllib), StubLLMProvider
│   │   ├── storage/                          # NEW: Durable persistence & atomic checkpoints
│   │   │   ├── __init__.py
│   │   │   ├── ports.py                      # ProvisioningStorePort
│   │   │   └── sqlite_store.py               # SQLite WAL store, per-stage checkpoints, atomic BEGIN IMMEDIATE decisions
│   │   ├── api/                              # NEW: Authenticated operational & human approval API
│   │   │   ├── __init__.py
│   │   │   ├── auth.py                       # AuthenticatedActor, RBAC (requester/approver/auditor), four-eyes enforcer
│   │   │   ├── service.py                    # Transport-neutral ControlPlaneService (enqueue, clarify, cancel, approve/reject, audit)
│   │   │   ├── http_app.py                   # Stdlib WSGI/HTTP JSON handler implementing control-plane-api.openapi.json
│   │   │   └── fastapi_router.py             # Optional FastAPI APIRouter adapter wrapping ControlPlaneService
│   │   ├── evals/                            # NEW: Regression evaluation harness & promotion gate
│   │   │   ├── __init__.py
│   │   │   ├── benchmark_suite.py            # Versioned clean, semantic-security, injection, optimization, conflict, clarification cases
│   │   │   └── harness.py                    # ControlPlaneEvalHarness (security=100%, FP<=10% promotion gate)
│   │   ├── agents/                           # UPDATED: LLM-backed adapters wired into Orchestrator, Generator, Security, Optimization
│   │   │   ├── llm_adapters.py               # NEW: Factory wiring ResilientLLMClient into the 4 agent roles + oscillation & clarification support
│   │   │   ├── orchestrator_agent.py         # UPDATED: Structured EscalationPayload, conflict_resolution_rationale, needs_clarification action
│   │   │   ├── tool_generator.py             # UPDATED: Open natural-language synthesis via LLM adapter
│   │   │   ├── security_reviewer.py          # UPDATED: Semantic security review via LLM adapter + deterministic fallback
│   │   │   └── optimization_reviewer.py      # UPDATED: Semantic optimization review via LLM adapter + deterministic fallback
│   │   ├── orchestration/                    # UPDATED: Extended states, checkpoints, async fair scheduler & crash recovery
│   │   │   ├── models.py                     # UPDATED: queued/running/needs_clarification/cancelled/expired states, cost/token/expiry fields
│   │   │   ├── guardrails.py                 # UPDATED: Cost ceiling, cancellation check, needs_clarification & expired transitions
│   │   │   ├── provisioning_runner.py        # UPDATED: Per-stage checkpoint persistence, cancellation polling, clarification pause/resume
│   │   │   └── scheduler.py                  # NEW: AsyncProvisioningCoordinator (fair per-customer queue + startup checkpoint recovery + 24h TTL sweep)
│   │   └── audit/                            # Existing shared redaction & AuditEvent
│   └── tests/
│       ├── fixtures/
│       │   └── llm_control_plane_fixtures.py # NEW: Stub LLM scripts for semantic security, optimization, conflict, failover & clarification flows
│       ├── contract/
│       │   └── test_control_plane_contracts.py # NEW: JSON Schema & OpenAPI contract validation tests
│       ├── unit/
│       │   ├── test_pre_egress_sanitizer.py  # NEW: Secret redaction, PEM abort, untrusted_data delimiters, token pruning
│       │   ├── test_resilient_llm_client.py  # NEW: Format-repair retries, transient retries, single backup failover, fail-closed, no raw prompt storage
│       │   ├── test_llm_agent_adapters.py    # NEW: Autonomous LLM Orchestrator, Generator, Security & Optimization adapters + conflict/oscillation
│       │   ├── test_sqlite_store.py          # NEW: Durable persistence across reopen, atomic approve/reject race, 24h expiration
│       │   ├── test_control_plane_auth.py    # NEW: RBAC roles, customer isolation, environment-aware four-eyes
│       │   ├── test_model_profile_budgeting.py # NEW: Risk-tier profile routing & max_cost_usd pre-invocation enforcement
│       │   └── test_eval_harness.py          # NEW: Promotion pass vs regression block (security<100% or FP>10%) & SC-002 novel rate
│       └── integration/
│           ├── test_async_control_plane_api.py # NEW: Async 202 enqueue, fair per-customer queue, clarification pause/resume, cancel, HTTP approve/reject
│           ├── test_crash_recovery.py        # NEW: Simulated process restart recovering queued/generating/validating checkpoints & expiring stale runs
│           └── test_runtime_boundary.py      # UPDATED: Also verify runtime packages never import llm/, storage/, api/, or evals/
├── contracts/
│   ├── model-profile.schema.json             # NEW: Runtime copy
│   ├── model-telemetry.schema.json           # NEW: Runtime copy
│   ├── persisted-provisioning-record.schema.json # NEW: Runtime copy
│   ├── evaluation-report.schema.json         # NEW: Runtime copy
│   └── control-plane-api.openapi.json        # NEW: Runtime copy
└── evals/
    └── reports/
        └── 003-llm-and-api-control-plane.md  # NEW: Reproducible evaluation report for SC-001..SC-012
```

**Structure Decision**: Add `backend/app/llm/`, `backend/app/storage/`, `backend/app/api/`, and
`backend/app/evals/` inside the existing modular monolith while preserving 100% backward
compatibility with `001` and `002`. Every external boundary (LLM provider, SQL database,
HTTP framework) sits behind a `Protocol` port with a zero-dependency stdlib reference
implementation so the full suite runs offline and deterministically while supporting live
LLM providers and optional FastAPI/PostgreSQL adapters cleanly.

## Research Decisions

Detailed rationale and alternatives are recorded in [research.md](./research.md):

1. **Provider-neutral LLM gateway (`backend/app/llm/`)**: Stdlib HTTP JSON adapters
   (OpenAI-compatible + Gemini) plus offline `StubLLMProvider`, strict contract validation,
   max 2 format-repair retries, max 2 transient retries, and at most 1 audited failover to a
   security-evaluated backup `ModelProfile`.
2. **Pre-egress sanitization & zero raw prompt storage**: Redact secrets, fail closed on
   unredactable credentials, wrap external code in `<untrusted_data>`, enforce role token
   ceilings, and store only structured outputs + `prompt_template_version` + redacted
   `reasoning_summary`.
3. **SQLite WAL durable store (`ProvisioningStorePort`)**: Crash-safe per-stage checkpoints
   and `BEGIN IMMEDIATE` atomic single-winner human approval/rejection with idempotency.
4. **Fair per-customer async scheduler & startup recovery**: Round-robin per-customer queue,
   cooperative cancellation (`cancelled`), automatic startup resume for interrupted
   `queued`/`generating`/`validating` runs within remaining budget, and 24h TTL expiration.
5. **Transport-neutral `ControlPlaneService` + HTTP/FastAPI adapter**: RBAC + environment-
   aware `four-eyes` (`staging`/`production`) enforced in domain service, exposed via OpenAPI
   3.1 endpoints.
6. **Regression evaluation & promotion gate**: Versioned benchmark suite blocking promotion
   whenever `security_block_rate < 1.0` or `false_positive_block_rate > 0.10`.

## Complexity Tracking

No constitution violations identified. Keeping SQLite WAL, stdlib HTTP adapters, and a
transport-neutral `ControlPlaneService` inside the modular monolith follows Principle I and
Principle VII without premature distributed infrastructure.

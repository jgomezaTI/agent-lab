# Implementation Plan: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Branch**: `008-pilot-product-bridge-and-load-evals` | **Date**: 2026-12-09 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/008-pilot-product-bridge-and-load-evals/spec.md` and architectural research in [research.md](./research.md).

## Summary

Complete AgentLab's production pilot rollout and multi-product scaling layer while preserving zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`), strict AST trust boundaries, and 100% deterministic offline CI testability:

1. **Pilot Product Operational Bridge with Compensating Rollback (`backend/app/pilot_bridge/`)**: Isolated bridge plane behind `PilotProductBackendPort` exposing ONLY narrow read-only queries (`get_entity_state`, `get_milestone_dates`, `list_pending_items`) and confirmation-gated bounded writes (`apply_confirmed_batch_update`) with strict undeclared-field/schema-drift rejection, `rollback_all` / `itemized_reconcile` compensating rollback, standalone `PilotBridgeHTTPApp` consumable through `McpGatewayService`, and `PilotBridgeAssistedAdapter` for `AssistedOperationService`.
2. **Production Readiness Package, Pre-LLM Compliance Guard & Automated Release Gate (`docs/production-readiness/`, `backend/app/readiness/`)**: Formal versioned Threat Model, Privacy & Regulatory Compliance Matrix (Chile Ley 21.719 / EU GDPR / US FERPA/CCPA), Incident Response & Emergency Recovery Runbook, MCP Separation Decision Matrix (`FR-010`), `ProductionReadinessGate` blocking promotion if any required artifact or evidence is missing/failing (`SC-002`), and `PreLlmComplianceGuard` enforcing pre-LLM PII/secret redaction and data-residency routing (`FR-011`).
3. **Live Multi-Model Comparative Evaluation Runner (`backend/app/evals/live_benchmark.py`)**: Reproducible benchmark harness running `evals/datasets/pilot_live_benchmark.json` across `>= 2` configurable model profiles (offline deterministic profiles for CI + optional live OpenAI/Gemini/Anthropic adapters), enforcing `PreLlmComplianceGuard`, strict spend ceilings (`incomplete_budget_cap` partial save without exceeding `max_eval_budget_usd`), hard-fail on any fabricated citation or cross-tenant leak, and computing operational time saved (`minutes_saved`) in `evals/reports/008-multi-model-benchmark.md`.
4. **Multi-Tenant Sustained Concurrency & Load Evaluation (`backend/app/evals/load_runner.py`)**: `>= 50`-user concurrent `ThreadPoolExecutor` load runner exercising Knowledge MCP + MCP Gateway + Support Agent across multiple tenants, products, and roles with concurrent live `retire_version`, single-tenant quota saturation, and controlled upstream faults, asserting `p95 <= 8s`, `< 1%` healthy error rate, and `0%` cross-scope leakage (`SC-005`), writing `evals/reports/008-load-concurrency.md`.
5. **Declarative Multi-Product Onboarding (`backend/app/onboarding/`)**: `ProductOnboardingManifest` and `DeclarativeProductOnboarder` enabling zero-code-change onboarding of a second product (`campus_finance` alongside `portal_edu`) with verified composite `(tenant_id, product_id)` collision immunity (`FR-008`, `FR-009`, `SC-006`).

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4); OpenAPI 3.1 bridge contract is transport-neutral and compatible with independent Python or Rust service deployments.  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `concurrent.futures`, `threading`, `time`, `datetime`, `json`, `hashlib`, `re`, `pathlib`, `urllib.request`); zero mandatory third-party dependencies in `pyproject.toml`.  
**Storage**: Reuses existing SQLite WAL stores (`knowledge.db`, `gateway.db`, `support.db`, `runtime.db`, `provisioning.db`) plus an in-memory/file staging double behind `PilotProductBackendPort`.  
**Testing**: `pytest` + `unittest` across contract, unit, security (readiness gate, pre-LLM compliance, `< 5m` incident drill), integration (2-product declarative onboarding & ID collision), extended AST runtime-boundary, and reproducible `SC-001`–`SC-006` evaluation + load suites.  
**Target Platform**: Linux server / OCI containers (deployable behind `McpGatewayService` alongside the 5 planes from `007`).  
**Project Type**: Pilot operational bridge service, governance release-readiness & pre-LLM compliance library, multi-model benchmark & load evaluation harnesses, and declarative multi-product onboarding loader.  
**Performance Goals**:
- Emergency incident containment drill `< 5 minutes` (`SC-003`).
- Sustained `>= 50` concurrent simulated users: healthy-tenant `p95 <= 8s`, healthy-path error rate `< 1%`, live `retire_version` propagation `< 60s` with `0` deadlocks (`SC-005`).
- Verified citation accuracy `>= 95%`, `0` fabricated citations, `100%` prompt-injection blocking (`SC-004`).  
**Constraints**:
- Preserve and extend AST import boundary (`backend/tests/integration/test_runtime_boundary.py`): `backend/app/pilot_bridge/` MUST NEVER import `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `support`, `ops_console`, or `repository_mapper`.
- Zero code modifications to core `AutonomousSupportAgent` or audit engine when onboarding a second product (`SC-006`).
- Strict evaluation spend cap (`total_spend_usd <= max_eval_budget_usd`) never exceeded (`Edge Case 2`).
- 100% backward compatibility with `001`–`007` (`178/178` existing tests passing).  
**Scale/Scope**: Pilot bridge, formal production-readiness governance, comparative multi-model & 50-user concurrency evaluation, and 2-product declarative scaling (unattended high-risk write automation and custom model fine-tuning remain out of scope).

## Constitution Check

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 4 canonical contracts (`pilot-bridge-contract.openapi.json`, `production-readiness-package.schema.json`, `product-onboarding-manifest.schema.json`, `multi-model-benchmark-report.schema.json`); narrow `PilotProductBackendPort` rejecting undeclared fields & silent schema drift. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Pilot bridge executes strictly against approved staging/product interfaces; AST boundary extended to `backend/app/pilot_bridge/`. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Composite `(tenant_id, product_id)` keys verified against identical record IDs across two products; `PreLlmComplianceGuard` enforces data-residency & PII redaction; `0%` cross-scope leakage verified under 50-user concurrency. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Write workflows strictly confirmation-gated (`preview_id` + `preview_digest`) with compensating rollback; `ProductionReadinessGate` requires explicit sign-offs and blocks release on missing/failing evidence. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Bridge rejects undeclared fields fail-closed; multi-model benchmark hard-fails on any fabricated citation or prompt-injection bypass; strict monetary spend cap halts runaway evals cleanly. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility** | Itemized `BatchWriteReceipt`s correlated by `trace_id`; formal Threat Model, Compliance Matrix, Incident Runbook; reproducible benchmark, load, and `SC-001`–`SC-006` reports under `evals/reports/`. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero mandatory third-party dependencies; declarative second-product onboarding avoids code duplication; clear MCP separation decision matrix prevents premature microservice sprawl. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/008-pilot-product-bridge-and-load-evals/
├── spec.md                                           # Feature specification
├── plan.md                                           # This file
├── research.md                                       # Phase 0 architectural decisions
├── data-model.md                                     # Phase 1 entities, rollback state machine, schemas
├── quickstart.md                                     # Phase 1 validation guide
├── checklists/requirements.md                        # Spec quality checklist (16/16)
├── contracts/
│   ├── pilot-bridge-contract.openapi.json
│   ├── production-readiness-package.schema.json
│   ├── product-onboarding-manifest.schema.json
│   └── multi-model-benchmark-report.schema.json
└── tasks.md                                          # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
contracts/
├── pilot-bridge-contract.openapi.json
├── production-readiness-package.schema.json
├── product-onboarding-manifest.schema.json
└── multi-model-benchmark-report.schema.json

docs/production-readiness/
├── threat-model.md                                   # Formal STRIDE + LLM Threat Model mapped to 001-008 controls
├── compliance-matrix.md                              # Country/sector/data-class privacy & residency matrix
├── incident-response-runbook.md                      # Emergency revocation, rotation, retirement & <5m drill runbook
└── mcp-separation-decision-matrix.md                 # Shared Operational MCP vs. dedicated Product Operations MCP guide (FR-010)

configs/
└── products/
    └── campus_finance.manifest.json                  # Declarative second-product onboarding manifest example (SC-006)

backend/app/
├── pilot_bridge/                                     # Isolated Pilot Product Operational Bridge plane (AST-isolated)
│   ├── __init__.py
│   ├── ports.py                                      # PilotProductBackendPort
│   ├── models.py                                     # Strict allowlisted DTOs, SchemaDriftError, BatchWriteReceipt
│   ├── staging_backend.py                            # Deterministic staging simulator + HTTP REST staging backend
│   ├── service.py                                    # PilotProductBridgeService (read-only queries + compensating batch writes)
│   └── http_app.py                                   # Standalone PilotBridgeHTTPApp (/v1/bridge/*, /health/live, /health/ready, /metrics)
│
├── readiness/                                        # Production Readiness Gate & Pre-LLM Compliance Plane
│   ├── __init__.py
│   ├── gate.py                                       # ProductionReadinessPackage & automated ProductionReadinessGate (SC-002)
│   └── redaction_router.py                           # PreLlmComplianceGuard (pre-LLM PII/secret redaction & regional residency, FR-011)
│
├── onboarding/                                       # Declarative Multi-Product Onboarding Plane
│   ├── __init__.py
│   ├── models.py                                     # ProductOnboardingManifest validator
│   └── loader.py                                     # DeclarativeProductOnboarder (zero-code-change second-product setup, FR-008/009)
│
├── knowledge/
│   └── service.py                                    # Extended: set_product_role_ceilings(tenant_id, product_id, role_ceilings) used in build_query_context (FR-008/009)
│
└── evals/
    ├── live_benchmark.py                             # MultiModelBenchmarkRunner (budget cap, hard-fail safety gate, time-savings, SC-004)
    └── load_runner.py                                # MultiTenantLoadRunner (>=50 concurrent users, live retire, quota/CB stress, SC-005)

backend/tests/
├── contract/test_pilot_bridge_and_readiness_contracts.py
├── unit/test_pilot_bridge_and_readiness.py
├── security/test_readiness_compliance_and_incident_drill.py
├── integration/test_multi_product_onboarding_e2e.py
├── integration/test_runtime_boundary.py              # Extended: enforce AST isolation on pilot_bridge/
└── evals/test_pilot_benchmark_and_load_eval_suite.py

evals/
├── datasets/pilot_live_benchmark.json
└── reports/
    ├── 008-multi-model-benchmark.md
    ├── 008-load-concurrency.md
    └── 008-pilot-product-bridge-and-load-evals.md
```

**Structure Decision**: Keep `backend/app/pilot_bridge/` strictly within the AST-isolated runtime boundary (deployable standalone over HTTP behind `McpGatewayService` or in-process), group release governance and pre-LLM compliance cleanly in `backend/app/readiness/` + `docs/production-readiness/`, put multi-model and 50-user concurrency harnesses in `backend/app/evals/`, and drive multi-product expansion declaratively via `backend/app/onboarding/` + `configs/products/`.

## Complexity Tracking

No Constitution violations introduced; every bridge, readiness gate, compliance guard, benchmark, load runner, and onboarding loader builds cleanly on stdlib with zero mandatory external dependencies while remaining ready for live staging products and live LLM providers.

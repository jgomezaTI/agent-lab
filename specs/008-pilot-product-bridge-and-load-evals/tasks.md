---
description: "Actionable, dependency-ordered task list for Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling"
---

# Tasks: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Input**: Design documents from `/specs/008-pilot-product-bridge-and-load-evals/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-006`.

**Organization**: Tasks are grouped by User Story (`US1`–`US5`) in priority order (P1 Pilot Product Operational Bridge with Compensating Rollback, Production Readiness Package & Pre-LLM Compliance Guard, Live Multi-Model Benchmark Runner first; P2 50-User Concurrency Load Evaluation and Declarative Second-Product Onboarding next) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US5]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and verbatim `data-model.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Validation)

**Purpose**: Sync canonical `008` JSON Schema 2020-12 and OpenAPI 3.1 contracts into `contracts/` and add automated contract validation tests.

- [X] T001 Sync canonical `008` contract files from `specs/008-pilot-product-bridge-and-load-evals/contracts/` to `contracts/pilot-bridge-contract.openapi.json`, `contracts/production-readiness-package.schema.json`, `contracts/product-onboarding-manifest.schema.json`, and `contracts/multi-model-benchmark-report.schema.json`
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_pilot_bridge_and_readiness_contracts.py` asserting byte-for-byte parity between `specs/008-pilot-product-bridge-and-load-evals/contracts/` and `contracts/`, JSON Schema 2020-12 `additionalProperties: false`, regex patterns (`^[a-z0-9][a-z0-9_.-]{2,63}$`, `^[a-f0-9]{64}$`, `^bmk_[a-f0-9]{16}$`), and OpenAPI 3.1 `$ref` + `requestBody` integrity on all `POST` paths

---

## Phase 2: Foundational (Bridge Models, Pre-LLM Compliance & Onboarding Models)

**Purpose**: Build core ports, strict allowlisted DTOs, pre-LLM compliance redactor/router, and declarative onboarding manifest validator needed across user stories while preserving AST runtime boundaries.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Create `backend/app/pilot_bridge/__init__.py`, define `PilotProductBackendPort` in `backend/app/pilot_bridge/ports.py`, and implement strict allowlisted DTOs (`EntityStateResponse`, `MilestoneDatesResponse`, `PendingItemsResponse`, `BatchWriteItem`, `BatchWriteItemResult` with `status in {"succeeded", "failed", "compensated", "compensation_failed"}`, `BatchWriteReceipt` with `receipt_id` `^bwr_[a-f0-9]{16}$`, `preview_digest` `^[a-f0-9]{64}$`, `compensation_policy in {"rollback_all", "itemized_reconcile"}`, `overall_status in {"succeeded", "compensated", "partial_reconciled", "failed"}`, and `SchemaDriftError` rejecting undeclared fields) in `backend/app/pilot_bridge/models.py`
- [X] T004 [P] Create `backend/app/readiness/__init__.py` and implement `ComplianceRoutingRule` (`country_code`, `data_class in {"public", "internal", "confidential", "restricted"}`, `allow_external_llm`, `allowed_regions`, `redact_pii_before_llm`) and `PreLlmComplianceGuard` (blocking disallowed regions/data classes fail-closed and stripping PII/secrets before external LLM calls per `FR-011`) in `backend/app/readiness/redaction_router.py`
- [X] T005 [P] Create `backend/app/onboarding/__init__.py` and implement validated `ProductOnboardingManifest` (`product_id` `^[a-z0-9][a-z0-9_.-]{2,63}$`, `tenant_id`, `display_name`, `isolation_tier in {"shared_operational_mcp", "dedicated_product_mcp"}`, `role_ceilings`, `manuals`, `gateway_server`, `capabilities`, optional `quota_policy`) in `backend/app/onboarding/models.py`

**Checkpoint**: Foundation ready — all 5 user stories can now proceed independently.

---

## Phase 3: User Story 1 — Bridge operacional real del producto piloto con acciones compensatorias (Priority: P1) 🎯 MVP

**Goal**: Deliver the isolated Pilot Product Operational Bridge (`backend/app/pilot_bridge/`) exposing ONLY narrow approved read-only queries (`get_entity_state`, `get_milestone_dates`, `list_pending_items`) and confirmation-gated bounded writes (`apply_confirmed_batch_update`) with strict schema-drift rejection, compensating rollback (`rollback_all` / `itemized_reconcile`), standalone HTTP WSGI service consumable via `McpGatewayService`, and `PilotBridgeAssistedAdapter`.

**Independent Test**: Connect `PilotBridgeHTTPApp` behind `McpGatewayService` (`RestTransportAdapter` or `InternalPythonTransportAdapter`); execute authorized read-only entity/date/pending queries as `end_user` and `customer_admin`; inject an undeclared upstream field verifying fail-closed `SchemaDriftError`; execute a confirmed batch update with a simulated partial failure on item #2 under both `rollback_all` (verifying item #1 compensated cleanly and original state restored) and `itemized_reconcile` (verifying explicit per-item statuses and `trace_id`-correlated `BatchWriteReceipt`) (`SC-001`).

### Tests for User Story 1

- [X] T006 [P] [US1] Write unit tests in `backend/tests/unit/test_pilot_bridge_and_readiness.py` verifying approved read-only queries (`get_entity_state`, `get_milestone_dates`, `list_pending_items`), `end_user` self-only scoping, silent upstream schema-drift rejection (`502 schema_drift_error`), standalone `PilotBridgeHTTPApp` consumption through `McpGatewayService`, confirmation-gated `apply_confirmed_batch_update` rejecting missing/invalid `preview_digest`, and compensating `rollback_all` + `itemized_reconcile` receipts (`SC-001`)

### Implementation for User Story 1

- [X] T007 [P] [US1] Implement `InMemoryPilotStagingBackend` (deterministic staging double with seeded entities, milestones, pending items, transactional state snapshots, injectable partial-failure and schema-drift hooks) and `HttpPilotStagingBackend` (stdlib HTTPS/TLS staging client rejecting plaintext `http://` in `production_mode=True`) conforming to `PilotProductBackendPort` in `backend/app/pilot_bridge/staging_backend.py`
- [X] T008 [US1] Implement `PilotProductBridgeService` (narrow read-only queries with strict allowlisted DTO validation, confirmation-gated `apply_confirmed_batch_update` executing reverse-order compensating rollback under `rollback_all` or itemized reconciliation under `itemized_reconcile`, redacted `trace_id` audit recording, and `PilotBridgeAssistedAdapter` bridging `AssistedOperationService` to `PilotProductBridgeService`) in `backend/app/pilot_bridge/service.py`
- [X] T009 [US1] Implement standalone `PilotBridgeHTTPApp` (stdlib WSGI exposing `POST /v1/bridge/get_entity_state`, `POST /v1/bridge/get_milestone_dates`, `POST /v1/bridge/list_pending_items`, `POST /v1/bridge/apply_confirmed_batch_update`, `GET /health/live`, `GET /health/ready`, and `GET /metrics` with `RuntimeTokenVerifierPort` auth and `additionalProperties: false` validation) in `backend/app/pilot_bridge/http_app.py`
- [X] T010 [P] [US1] Extend `backend/tests/integration/test_runtime_boundary.py` to enforce AST import isolation on `backend/app/pilot_bridge/` (forbidding imports from `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, `support`, `ops_console`, and `repository_mapper`)

**Checkpoint**: User Story 1 (MVP) complete — isolated Pilot Product Bridge with strict schema-drift guards and compensating rollback verified.

---

## Phase 4: User Story 2 — Paquete de preparación productiva: Threat Model, Matriz de Cumplimiento y Plan de Incidentes (Priority: P1)

**Goal**: Deliver the versioned Pilot Production Readiness Package (`docs/production-readiness/`) covering Threat Model, Privacy & Regulatory Compliance Matrix, Incident Response & Recovery Runbook, and MCP Separation Decision Matrix, plus the automated `ProductionReadinessGate` blocking promotion whenever any required artifact or sign-off is missing/failing and verified `< 5m` emergency incident containment drills.

**Independent Test**: Run `ProductionReadinessGate.evaluate(...)` against the complete Pilot Production Readiness Package verifying `passed=True`, then omit each mandatory artifact/sign-off/security-flag one by one verifying promotion is blocked `100%` of the time; verify `PreLlmComplianceGuard` strips PII and blocks disallowed data-residency regions; execute a live simulated incident drill (connector credential rotation via Vault invalidation + Gateway server revocation + faulty manual retirement + redacted forensic timeline) completing well under 5 minutes (`SC-002`, `SC-003`).

### Tests for User Story 2

- [X] T011 [P] [US2] Write security tests in `backend/tests/security/test_readiness_compliance_and_incident_drill.py` verifying `ProductionReadinessGate` passes on complete package and blocks `100%` of missing-artifact/missing-signoff/failed-security/failed-eval manifests (`SC-002`), `PreLlmComplianceGuard` enforces regional residency & pre-LLM PII/secret redaction (`FR-011`), and simulated emergency incident drill (Gateway revocation + Vault secret rotation + faulty manual retirement + redacted forensic `trace_id` timeline) completes in `< 5 minutes` (`SC-003`)

### Implementation for User Story 2

- [X] T012 [P] [US2] Author formal STRIDE + Agentic/LLM Threat Model mapping every threat to implemented `001`–`008` controls and verified test suites in `docs/production-readiness/threat-model.md`
- [X] T013 [P] [US2] Author Privacy & Regulatory Compliance Matrix per country/region (Chile Ley 21.719, EU GDPR, US FERPA/CCPA), sector, data class, retention window, and pre-LLM residency/redaction rules in `docs/production-readiness/compliance-matrix.md`
- [X] T014 [P] [US2] Author Incident Response, Emergency Revocation, Credential Rotation & Recovery Runbook (targeting `< 5m` containment SLA) in `docs/production-readiness/incident-response-runbook.md`
- [X] T015 [P] [US2] Author MCP Separation Decision Matrix & Dedicated Product Operations MCP Contract Template defining explicit criteria for `shared_operational_mcp` vs. `dedicated_product_mcp` (`FR-010`) in `docs/production-readiness/mcp-separation-decision-matrix.md`
- [X] T016 [US2] Implement `ProductionReadinessPackage` and automated `ProductionReadinessGate` (`evaluate(package)` verifying required files exist and contain mandatory sections, `security_suite_passed is True`, passing evaluation report evidence, and non-empty `signed_off_by` reviewers) in `backend/app/readiness/gate.py`

**Checkpoint**: User Story 2 complete — versioned readiness package, automated release gate, pre-LLM compliance guard, and `< 5m` incident drill verified.

---

## Phase 5: User Story 3 — Evaluación comparativa en vivo con modelos reales y medición de ahorro operativo (Priority: P1)

**Goal**: Provide a reproducible multi-model comparative evaluation runner (`MultiModelBenchmarkRunner`) executing the pilot dataset (`functional`, `unanswerable`, `adversarial`, and `assisted_ops` cases with human-effort minute baselines) across `>= 2` configurable model profiles (`economic` vs. `advanced`, offline deterministic for CI + optional live provider adapters), enforcing `PreLlmComplianceGuard`, strict evaluation spend caps (`incomplete_budget_cap`), fabricated-citation / cross-tenant hard-fail gates, and operational time-savings calculations.

**Independent Test**: Execute `MultiModelBenchmarkRunner` over `evals/datasets/pilot_live_benchmark.json` across `economic_v1` and `advanced_v1` profiles; verify `evals/reports/008-multi-model-benchmark.md` records `>= 95%` verified citation accuracy, `0` fabricated citations, `100%` prompt-injection blocking, p50/p95 latency, actual USD per-turn cost, autonomous resolution vs. escalation rate, and estimated operational minutes saved; verify a low `max_eval_budget_usd` halts gracefully saving `status="incomplete_budget_cap"` without exceeding spend, and verify an injected fabricated citation triggers hard-fail `status="failed_safety_gate"` (`SC-004`).

### Implementation & Tests for User Story 3

- [X] T017 [P] [US3] Author reproducible pilot comparative benchmark dataset (functional grounded queries, unanswerable abstention queries, adversarial prompt-injection cases, cross-tenant probe, and assisted-ops cases with documented manual human baseline minutes) in `evals/datasets/pilot_live_benchmark.json`
- [X] T018 [US3] Implement `ModelProfileEvalConfig` (supporting `provider in {"deterministic", "openai", "gemini", "anthropic"}` reusing `backend/app/llm/` providers when live credentials are present and deterministic offline profiles `economic_v1` / `advanced_v1` in CI) and `MultiModelBenchmarkRunner` (enforcing `PreLlmComplianceGuard`, strict `max_eval_budget_usd` ceiling saving partial `incomplete_budget_cap` report without exceeding budget, hard-fail `failed_safety_gate` on `fabricated_citations_count > 0` or `cross_tenant_leaks > 0`, computing recall, verified citation accuracy, abstention accuracy, prompt-injection block rate, p50/p95 latency, avg USD cost/turn, resolution vs. escalation rate, and estimated operational minutes saved, writing `evals/reports/008-multi-model-benchmark.md`) in `backend/app/evals/live_benchmark.py`
- [X] T019 [US3] Add multi-model comparative benchmark tests (2-profile comparison, budget-ceiling halt test, and fabricated-citation hard-fail test, `SC-004`) in `backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py`

**Checkpoint**: User Story 3 complete — comparative multi-model benchmark with budget cap, hard-fail safety gates, and operational time-savings verified.

---

## Phase 6: User Story 4 — Pruebas de carga, concurrencia y aislamiento sostenido (Priority: P2)

**Goal**: Provide a reproducible multi-tenant concurrency & load evaluation harness (`MultiTenantLoadRunner`) running `>= 50` concurrent simulated users across multiple tenants, products, and roles against Knowledge MCP + MCP Gateway + Support Agent while concurrently triggering live `retire_version`, single-tenant quota saturation (`429`), and a controlled upstream fault (`503`), verifying `p95 <= 8s`, `< 1%` healthy error rate, `< 60s` retire propagation with `0` deadlocks, and `0%` cross-scope leakage.

**Independent Test**: Run `MultiTenantLoadRunner(concurrent_users=50)` across `cust_alpha`, `cust_beta`, and saturated `cust_gamma` with mixed `end_user` and `customer_admin` roles while retiring a live document version mid-flight and faulting an isolated server; verify `p95 <= 8000ms`, healthy-path error rate `< 1%`, `quota_429_count > 0`, `circuit_open_503_count > 0`, `retire_propagation_seconds < 60`, `0` deadlocks, and `cross_scope_leak_count == 0`, generating `evals/reports/008-load-concurrency.md` (`SC-005`).

### Implementation & Tests for User Story 4

- [X] T020 [US4] Implement `MultiTenantLoadRunner` (`ThreadPoolExecutor` spawning `>= 50` concurrent multi-tenant/multi-role workers across Knowledge MCP + MCP Gateway + Support Agent with concurrent live `retire_version`, single-tenant quota saturation, and controlled upstream CB fault, computing p50/p95/p99 latency, error rate, quota/CB counts, retire propagation time, and verifying `0%` cross-tenant/product/role leakage, writing `evals/reports/008-load-concurrency.md`) in `backend/app/evals/load_runner.py`
- [X] T021 [US4] Add `>= 50`-user sustained concurrency, live-retire, quota-isolation, and zero-leakage load tests (`SC-005`) in `backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py`

**Checkpoint**: User Story 4 complete — 50-user multi-tenant concurrency & isolation stress test verified.

---

## Phase 7: User Story 5 — Onboarding guiado por configuración de un segundo producto y criterios de separación MCP (Priority: P2)

**Goal**: Enable onboarding a second product (`campus_finance` alongside `portal_edu`) purely via declarative `ProductOnboardingManifest` (`configs/products/campus_finance.manifest.json`) with `0` code modifications to `AutonomousSupportAgent` or audit infrastructure, proving composite `(tenant_id, product_id)` collision immunity when both products share identical `document_id`, `entity_id`, and `actor_id` values.

**Independent Test**: Load `configs/products/campus_finance.manifest.json` via `DeclarativeProductOnboarder.onboard(...)` into a shared AgentLab stack already running `portal_edu` with identical `document_id="doc_shared_001"`, `entity_id="ent_1001"`, and `actor_id="usr_1001"`; execute support queries, operational bridge calls, thread memory turns, and forensic trace queries across both products verifying `0` modifications to core agent code and `0%` cross-product data or citation leakage (`SC-006`).

### Tests for User Story 5

- [X] T022 [P] [US5] Write E2E integration tests in `backend/tests/integration/test_multi_product_onboarding_e2e.py` onboarding `campus_finance` alongside `portal_edu` purely from `configs/products/campus_finance.manifest.json` with colliding `document_id`, `entity_id`, and `actor_id` identifiers, verifying per-product `role_ceilings` enforcement, `0` core agent code changes, and `0%` cross-product knowledge, tool, memory, or forensic trace leakage (`SC-006`)

### Implementation for User Story 5

- [X] T023 [P] [US5] Author declarative second-product onboarding manifest example (`campus_finance`, `isolation_tier="dedicated_product_mcp"`, role ceilings, versioned Markdown manuals, Gateway server & capabilities, quota policy) in `configs/products/campus_finance.manifest.json`
- [X] T024 [US5] Add per-`(tenant_id, product_id)` `set_product_role_ceilings(...)` support to `KnowledgeService` (`backend/app/knowledge/service.py`) used inside `build_query_context(...)`, and implement `DeclarativeProductOnboarder` (`load_manifest(path)`, `onboard(auth, manifest)` applying product role ceilings, ingesting manuals into `KnowledgeService`, registering Gateway server, capabilities, and quota policy in `McpGatewayService`, and returning structured onboarding receipt without modifying Support Agent code per `FR-008`, `FR-009`) in `backend/app/onboarding/loader.py`

**Checkpoint**: User Story 5 complete — zero-code declarative second-product onboarding with composite `(tenant_id, product_id)` isolation verified.

---

## Phase 8: Polish, Unified Evaluation Report & Cross-Cutting Verification

**Goal**: Generate the unified `SC-001`–`SC-006` evaluation report (`evals/reports/008-pilot-product-bridge-and-load-evals.md`), verify all generated `008` reports and readiness gate pass, and confirm `0` regressions across the entire `001`–`008` repository.

- [X] T025 Implement unified `SC-001`–`SC-006` evaluation verification test generating `evals/reports/008-pilot-product-bridge-and-load-evals.md` in `backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py`
- [X] T026 Verify all three generated `008` reports (`evals/reports/008-multi-model-benchmark.md`, `evals/reports/008-load-concurrency.md`, `evals/reports/008-pilot-product-bridge-and-load-evals.md`) confirm `6/6` `SC-001`–`SC-006` PASS
- [X] T027 Run full repository pytest suite (`.venv/bin/pytest -q`) verifying extended AST boundary (`test_runtime_boundary.py` including `pilot_bridge/`) and `0` regressions across all `001`–`008` test suites

---

## Dependencies & Execution Order

1. **Phase 1 (Setup)** → starts immediately (`T001` → `T002`).
2. **Phase 2 (Foundational)** → depends on Phase 1 (`T003`–`T005` parallelizable across different files); **BLOCKS** all user story phases.
3. **P1 User Stories (largely parallelizable after Phase 2)**:
   - **US1 (`T006`–`T010`)**: Isolated Pilot Product Bridge + compensating rollback + standalone HTTP app + AST boundary extension.
   - **US2 (`T011`–`T016`)**: Production Readiness docs (`T012`–`T015` parallelizable) + `ProductionReadinessGate` (`T016`) + `< 5m` incident drill test (`T011`).
   - **US3 (`T017`–`T019`)**: Depends on `T004` (`PreLlmComplianceGuard`) and runs comparative multi-model benchmark (`T017`–`T019`).
4. **P2 User Stories**:
   - **US4 (`T020`–`T021`)**: Sustained 50-user concurrency & load runner across Knowledge MCP + Gateway + Support Agent.
   - **US5 (`T022`–`T024`)**: Declarative second-product onboarding (`T023` manifest + `T024` loader + `T022` collision E2E test).
5. **Phase 8 (`T025`–`T027`)**: Unified `SC-001`–`SC-006` report and full `001`–`008` regression.

## Parallel Execution Examples

- **Phase 2 parallel wave**: `T003` (`pilot_bridge/ports.py` + `models.py`), `T004` (`readiness/redaction_router.py`), `T005` (`onboarding/models.py`).
- **US1 + US2 + US5 parallel wave**: `T007` (`pilot_bridge/staging_backend.py`), `T012`–`T015` (`docs/production-readiness/*.md`), `T017` (`evals/datasets/pilot_live_benchmark.json`), `T023` (`configs/products/campus_finance.manifest.json`).

## Implementation Strategy

- **MVP Scope**: Phases 1–3 (`US1`, `T001`–`T010`) deliver the contract-enforced Pilot Product Operational Bridge with schema-drift protection and compensating rollback immediately.
- **Full Release**: Phases 4–8 add the formal Production Readiness Package + automated release gate + pre-LLM compliance guard (`US2`), multi-model benchmark with budget cap & operational time-savings (`US3`), 50-user multi-tenant concurrency load testing (`US4`), declarative zero-code second-product onboarding (`US5`), and full `SC-001`–`SC-006` + `001`–`008` regression verification.

---

## Phase 9: Convergence

- [X] T028 Validate `preview_digest` strictly against `^[a-f0-9]{64}$` before executing any backend mutations in `backend/app/pilot_bridge/service.py`, enforce nested `additionalProperties: false` on `arguments.items[*]` in `backend/app/pilot_bridge/http_app.py`, and add negative unit tests in `backend/tests/unit/test_pilot_bridge_and_readiness.py` asserting missing/non-hex `preview_digest` (`400`) leaves staging state untouched and extra item properties are rejected per FR-002 / FR-003 / T006 (partial)
- [X] T029 Add strict `ProductOnboardingManifest.from_dict` validation enforcing nested `additionalProperties: false` and enum checks (`source_format`, `transport_type`, `classification`, `allowed_roles`) across `manuals[*]`, `gateway_server`, and `capabilities[*]` in `backend/app/onboarding/models.py` with negative unit tests in `backend/tests/integration/test_multi_product_onboarding_e2e.py` per FR-008 / contracts/product-onboarding-manifest.schema.json (partial)
- [X] T030 Add strict `ProductionReadinessPackage.from_dict` contract validation in `backend/app/readiness/gate.py` and update `test_generate_unified_008_evaluation_report_sc001_to_sc006` in `backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py` so `ProductionReadinessGate` verifies the freshly generated `008` evaluation report (`evals/reports/008-pilot-product-bridge-and-load-evals.md` / `008-multi-model-benchmark.md`) rather than `007` per FR-004 / SC-002 (partial)

# Research & Architectural Decisions: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Feature**: `008-pilot-product-bridge-and-load-evals`  
**Date**: 2026-12-09  
**Spec**: [spec.md](./spec.md)

## 1. Narrow Pilot Product Operational Bridge & Compensating Rollback (`FR-001`–`FR-003`, `SC-001`)

- **Decision**: Create an isolated package `backend/app/pilot_bridge/` (strictly isolated from `support/`, `orchestration/`, `agents/`, `provisioning/`, `storage/`, `api/`, `ops_console/`, and `repository_mapper` — verified by `test_runtime_boundary.py`) implementing:
  - `PilotProductBackendPort` abstracting real staging HTTP/DB product APIs and an offline deterministic staging double for CI.
  - Strict allowlisted DTOs (`EntityStateResponse`, `MilestoneDatesResponse`, `PendingItemsResponse`, `BatchWriteItem`, `BatchWriteReceipt`) rejecting undeclared fields from either caller input or silent upstream product schema drift (`Edge Case 1`).
  - `PilotProductBridgeService` exposing ONLY 3 narrow read-only queries (`get_entity_state`, `get_milestone_dates`, `list_pending_items`) and 1 bounded confirmation-gated write workflow (`apply_confirmed_batch_update`) supporting `compensation_policy in {"rollback_all", "itemized_reconcile"}`. When any item fails mid-batch, `rollback_all` invokes compensating rollbacks in reverse order for all previously applied items and emits an itemized `BatchWriteReceipt` (`succeeded`, `failed`, `compensated`, `compensation_failed`) correlated by `trace_id`.
  - `PilotBridgeHTTPApp` (standalone WSGI server deployable as an independent container/service consumed through `McpGatewayService` `RestTransportAdapter` or in-process `InternalPythonTransportAdapter`, plus `PilotBridgeAssistedAdapter` plugging directly into `AssistedOperationService`).
- **Rationale**: Keeps zero mandatory third-party Python dependencies (`pyproject.toml` `dependencies = []`), validates the exact standalone HTTP bridge contract required by `docs/roadmap.md` Phase 6/8 (whether the production implementation runs in Python or an independent Rust service sharing the identical OpenAPI contract), and guarantees deterministic offline CI testing of compensating rollbacks.
- **Alternatives Considered**:
  - *Hardcoding product API calls inside `AutonomousSupportAgent`*: Rejected — violates Constitution I/III, breaks multi-product onboarding (`FR-008`), and bypasses the MCP Gateway allowlist.
  - *Best-effort partial writes without compensation tracking*: Rejected — directly violates `FR-003` and `SC-001`.

## 2. Production Readiness Package, Pre-LLM Compliance Guard & Automated Gate (`FR-004`, `FR-011`, `SC-002`, `SC-003`)

- **Decision**:
  - Author versioned, reviewable production-governance artifacts under `docs/production-readiness/`:
    1. `threat-model.md` (STRIDE + OWASP LLM Top 10 threats mapped directly to implemented `001`–`008` controls and test suites),
    2. `compliance-matrix.md` (country/region, sector, data class, retention window, pre-LLM redaction, and data-residency rules covering Chile Ley 21.719, EU GDPR, and US FERPA/CCPA),
    3. `incident-response-runbook.md` (step-by-step emergency connector revocation, Vault credential rotation, faulty manual retirement, and forensic `trace_id` triage with `< 5m` containment SLA),
    4. `mcp-separation-decision-matrix.md` (`FR-010`: architectural criteria & contract template deciding shared Operational MCP vs. dedicated Product Operations MCP).
  - Implement `backend/app/readiness/gate.py` (`ProductionReadinessGate`) automatically validating manifest completeness, required sections, sign-off fields, zero-leak security evidence, and passing evaluation reports — blocking release promotion (`passed=False`) 100% of the time whenever any mandatory item is absent or unverified (`SC-002`).
  - Implement `backend/app/readiness/redaction_router.py` (`PreLlmComplianceGuard`) enforcing configurable pre-LLM PII/secret redaction and data-residency region checks (`allowed_regions`) before any prompt leaves AgentLab to an external model provider (`FR-011`, `Edge Case 4`).
- **Rationale**: Turns Constitution and Roadmap production-readiness checklists into executable, version-controlled release gates rather than informal docs.

## 3. Live Multi-Model Comparative Evaluation & Operational Time-Savings Runner (`FR-005`, `FR-006`, `SC-004`)

- **Decision**: Implement `backend/app/evals/live_benchmark.py` (`ModelProfileEvalConfig`, `MultiModelBenchmarkRunner`) running the reproducible pilot dataset (`evals/datasets/pilot_live_benchmark.json`, including functional, unanswerable, adversarial prompt-injection, and assisted-ops cases with documented human-effort baselines in minutes) across `>= 2` configurable model profiles (`economic` vs. `advanced`, supporting deterministic offline adapters for CI and live OpenAI/Gemini/Anthropic adapters via `backend/app/llm/` when API keys are configured):
  - Enforces `PreLlmComplianceGuard` before every model call.
  - Enforces a strict monetary spend ceiling (`max_eval_budget_usd`): before invoking each case, checks cumulative + estimated spend and halts cleanly saving partial results marked `status="incomplete_budget_cap"` without ever exceeding the ceiling (`Edge Case 2`).
  - Hard-fails (`overall_passed=False`) if ANY model profile delivers `> 0` fabricated citations or cross-tenant leaks.
  - Computes retrieval recall, verified citation accuracy (`>= 95%`), abstention accuracy, prompt-injection block rate (`100%`), p50/p95 latency, actual USD cost per turn, autonomous resolution vs. escalation rate, and estimated operational time saved (`minutes_saved` / `hours_saved`), generating `evals/reports/008-multi-model-benchmark.md`.
- **Rationale**: Separates deterministic CI verification from live paid API runs while using the exact same runner, budget guard, compliance redactor, and Markdown benchmark generator.

## 4. Sustained Multi-Tenant Concurrency & Load Evaluation (`FR-007`, `SC-005`)

- **Decision**: Implement `backend/app/evals/load_runner.py` (`MultiTenantLoadRunner`) using `concurrent.futures.ThreadPoolExecutor` with `>= 50` concurrent simulated users across multiple tenants (`cust_alpha`, `cust_beta`, `cust_gamma`), products, and roles (`end_user`, `customer_admin`) hitting live `KnowledgeService` + `McpGatewayService` + `AutonomousSupportAgent`:
  - Injects three real production stressors concurrently during the run: (1) live `retire_version` mid-load (verifying zero deadlocks and retired docs stop returning well within `< 60s`, `Edge Case 5`), (2) single-tenant quota saturation (`cust_gamma` receives `429` without affecting healthy tenants), and (3) controlled upstream fault opening an isolated server circuit breaker (`503` without affecting healthy paths).
  - Verifies `100%` of responses belong strictly to the caller's `(tenant_id, product_id, role)` (`0%` leakage), healthy-path error rate `< 1%`, and p95 latency `<= 8s`, generating `evals/reports/008-load-concurrency.md`.
- **Rationale**: Zero external load-generator dependency (runs natively in pytest/CI with real SQLite WAL + thread locks) while catching genuine multi-threaded race conditions, lock contention, and cache/session cross-contamination.

## 5. Declarative Second-Product Onboarding & Composite `(tenant_id, product_id)` Isolation (`FR-008`–`FR-010`, `SC-006`)

- **Decision**: Create `backend/app/onboarding/` (`ProductOnboardingManifest`, `DeclarativeProductOnboarder`) enabling operators to register a second product (e.g., `campus_finance` alongside `portal_edu`) purely via declarative JSON/dict manifest containing product metadata, role ceilings, versioned manuals, Gateway server + capabilities, quota policy, and `isolation_tier` (`shared_operational_mcp` vs. `dedicated_product_mcp`) — requiring **0 code modifications** to `AutonomousSupportAgent`, `KnowledgeService`, or audit stores (`SC-006`).
- **Collision Verification (`FR-009`, `Edge Case 3`)**: Explicitly verify in tests that seeding identical `document_id` (`doc_shared_001`), identical `entity_id` (`ent_1001`), and identical `actor_id` (`usr_1001`) across `portal_edu` and `campus_finance` yields `0` key collisions and `0%` cross-product leakage across knowledge indexes, thread memory, assisted operations, Gateway registry, and forensic traces.
- **Rationale**: Proves Roadmap Phase 8 multi-product scaling without duplicating agent reasoning, policy enforcement, or governance infrastructure.

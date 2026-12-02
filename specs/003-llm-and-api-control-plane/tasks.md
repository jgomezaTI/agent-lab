---
description: "Task list for Autonomous Multi-Agent LLM Control Plane & Approval API"
---

# Tasks: Autonomous Multi-Agent LLM Control Plane & Approval API

**Input**: Design documents from `/specs/003-llm-and-api-control-plane/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`

**Tests**: Included because Constitution Principle VI requires reproducible contract, security,
concurrency, crash-recovery, and regression-evaluation verification for real LLM-backed agents.

**Organization**: Tasks are grouped by user story in priority order (`P1` stories `US7`, `US1`,
`US2`, `US3`, `US4`, `US5`, `US8`, `US9`; then `P2` stories `US6`, `US10`) so each story is an
independently testable increment.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`–`[US10]`), used only in user-story phases
- Every task includes exact file paths and verbatim data-model/clarification constraints

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create package scaffolding, mirror runtime JSON/OpenAPI contracts, and build
reusable offline LLM test fixtures.

- [X] T001 Create package directories and initializers in `backend/app/llm/__init__.py`, `backend/app/storage/__init__.py`, `backend/app/api/__init__.py`, and `backend/app/evals/__init__.py`.
- [X] T002 [P] Mirror runtime copies of `model-profile.schema.json`, `model-telemetry.schema.json`, `persisted-provisioning-record.schema.json`, `evaluation-report.schema.json`, and `control-plane-api.openapi.json` from `specs/003-llm-and-api-control-plane/contracts/` into `contracts/model-profile.schema.json`, `contracts/model-telemetry.schema.json`, `contracts/persisted-provisioning-record.schema.json`, `contracts/evaluation-report.schema.json`, and `contracts/control-plane-api.openapi.json`.
- [X] T003 [P] Add reusable offline `StubLLMProvider` scripts and synthetic fixtures (novel natural-language capability request, semantic identity-spoofing defect, obfuscated prompt injection, semantic optimization push-down/payload-projection defect, security-vs-optimization conflict, oscillation sequence, format/transient fault injection, backup failover, and clarification pause/resume) in `backend/tests/fixtures/llm_control_plane_fixtures.py`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Implement core LLM/telemetry/escalation models, storage and provider ports,
versioned prompt templates, pre-egress sanitizer, extended `ProvisioningRun` states, and
contract tests.

**⚠️ CRITICAL**: No user story phase may begin until this phase is complete.

- [X] T004 [P] Implement `ModelProfile` (`profile_id` regex `^[a-z][a-z0-9_.-]{2,63}$`, `risk_tier` in `{"low", "standard", "high"}`, `provider` in `{"openai_compatible", "gemini", "anthropic", "stub"}`, `max_input_tokens >= 512`, `max_output_tokens >= 128`, `temperature` `0.0..1.0`, `timeout_seconds > 0` default `30.0`, `max_format_retries` `0..5` default `2`, `max_transient_retries` `0..5` default `2`, optional non-cyclic `backup_profile_id`, `security_eval_passed` boolean), `ModelProfileRegistry` (resolving `(role, risk_tier)` and validating `backup_profile_id` non-cyclicity and `security_eval_passed=True`), `PromptTemplateVersion` (64-hex `content_digest`), `ModelInvocationTelemetry` (`outcome` in `{"succeeded", "format_failed", "provider_failed", "egress_blocked", "timed_out", "cancelled"}`, strictly excluding raw prompts/responses), and `EscalationPayload` (`escalation_type` in `{"clarification_needed", "conflict_oscillation", "budget_exhausted", "reviewer_outage", "guardrail_rejected", "policy_blocked"}`, `concrete_questions_for_human` non-empty on `clarification_needed`, default 24h `expires_at`) in `backend/app/llm/models.py`.
- [X] T005 [P] Define `LLMProviderPort`, `LLMRequest`, `LLMResponse` in `backend/app/llm/ports.py` and `ProvisioningStorePort` (persisting runs, per-stage checkpoints, telemetry, atomic human decisions, and audit events) in `backend/app/storage/ports.py`.
- [X] T006 [P] Implement immutable `PromptRegistry` with versioned system prompts (`orch_v1.0.0`, `gen_v1.0.0`, `sec_v1.0.0`, `opt_v1.0.0`) explicitly framing external content inside `<untrusted_data role="...">` delimiters in `backend/app/llm/prompt_registry.py` (depends on T004).
- [X] T007 [P] Implement `PreEgressSanitizer` in `backend/app/llm/sanitizer.py` performing pre-egress secret/PII redaction via `redact_text`/`redact_value`, fail-closed abort (`EgressBlockedError`) on unredactable credentials (such as PEM private key blocks), `<untrusted_data>` wrapping, and deterministic token-ceiling context pruning to `ModelProfile.max_input_tokens`.
- [X] T008 [P] Extend `backend/app/orchestration/models.py` with `RUN_STATES` additions (`queued`, `running`, `needs_clarification`, `cancelled`, `expired`), `ORCHESTRATOR_ACTIONS` addition (`request_clarification`), optional persisted fields on `ProvisioningRun` (`requested_by`, `risk_tier`, `request_text`, `last_checkpoint_stage`, `review_expires_at`, `clarification_expires_at`, `clarifications`, `total_tokens_used`, `total_estimated_cost_usd`, `max_cost_usd`, `telemetry`, `version_lock`), and `to_persisted_dict()` conforming to `persisted-provisioning-record.schema.json` while keeping `ProvisioningRun.to_dict()` 100% backward-compatible with `002`'s `provisioning-run.schema.json`.
- [X] T009 Update `backend/app/orchestration/guardrails.py` to enforce `max_cost_usd` ceilings before model invocations, cooperative cancellation (`cancelled`), `needs_clarification` transitions (unlimited AI-driven pauses within global run budget, configurable 24h default TTL per pause), `expired` transitions after 24h in `review`, and 2-revision oscillation detection (depends on T004, T008).
- [X] T010 [P] Add unit tests in `backend/tests/unit/test_pre_egress_sanitizer.py` verifying secret redaction before outbound calls, fail-closed `EgressBlockedError` on PEM keys, `<untrusted_data>` delimiter framing, and token-ceiling pruning.
- [X] T011 [P] Add JSON Schema and OpenAPI 3.1 contract tests validating `ModelProfile`, `ModelInvocationTelemetry`, `PersistedProvisioningRecord` (`to_persisted_dict()`), `EvaluationReport`, and `control-plane-api.openapi.json` (including all `POST` `requestBody` schemas and runtime mirror parity in `contracts/`) in `backend/tests/contract/test_control_plane_contracts.py`.

**Checkpoint**: Core LLM contracts, pre-egress sanitizer, prompt registry, extended run models, and updated guardrails are ready.

---

## Phase 3: User Story 7 - Safe Degradation & Resilient Model Provider Gateway (Priority: P1) 🎯 MVP Core

**Goal**: Connect provider-neutral LLM adapters (`OpenAICompatibleProvider`, `GeminiProvider`,
`StubLLMProvider`) behind `ResilientLLMClient` with strict structured JSON validation, max 2
format-repair retries, max 2 transient provider retries with backoff, at most 1 audited
failover to a security-evaluated backup `ModelProfile`, fail-closed degradation, and zero raw
prompt/response persistence.

**Independent Test**: Run `test_resilient_llm_client.py` simulating truncated JSON, transient
rate-limit faults, primary outage with security-evaluated backup profile, unapproved backup
rejection, and total outage; verify bounded retries, audited failover, fail-closed termination,
and zero raw prompts/responses in `ModelInvocationTelemetry`.

### Tests for User Story 7

- [X] T012 [P] [US7] Add unit tests in `backend/tests/unit/test_resilient_llm_client.py` covering JSON contract validation, bounded format-repair retries (`max_format_retries=2`), bounded transient provider retries (`max_transient_retries=2`), single audited failover to a `security_eval_passed=True` backup `ModelProfile`, rejection of unapproved backup profiles, fail-closed outage behavior, and verifying `ModelInvocationTelemetry` stores `prompt_template_version` and redacted `reasoning_summary` with zero raw prompt/response text.

### Implementation for User Story 7

- [X] T013 [P] [US7] Implement `OpenAICompatibleProvider`, `GeminiProvider` (stdlib `urllib.request` reading API keys exclusively from external environment variables with strict timeouts), and `StubLLMProvider` conforming to `LLMProviderPort` in `backend/app/llm/providers.py` (depends on T004, T005).
- [X] T014 [US7] Implement `ResilientLLMClient` in `backend/app/llm/resilient_client.py` combining `PreEgressSanitizer`, `PromptRegistry`, strict JSON contract parsing, bounded format/transient retries, single audited backup failover (`used_backup_failover=True`), budget/cost calculation, and `ModelInvocationTelemetry` recording without storing raw prompts or responses (depends on T006, T007, T013).

**Checkpoint**: Resilient, provider-neutral, fail-closed LLM gateway is independently verified offline.

---

## Phase 4: User Story 1 - Autonomous AI Orchestrator Strategy & Clarification Pausing (Priority: P1)

**Goal**: Wire `OrchestratorAgent` to `ResilientLLMClient` so it dynamically plans provisioning
steps, selects optional reviewers for sensitive requests, pauses runs in `needs_clarification`
with structured `EscalationPayload` questions (unlimited rounds within budget, 24h TTL per
pause), resumes under the same `run_id`/`trace_id`, and drafts executive summaries.

**Independent Test**: Execute LLM-backed `OrchestratorAgent` with `StubLLMProvider` across
simple, sensitive (adding `compliance_reviewer`), and ambiguous (pausing in
`needs_clarification` and resuming with operator answers) scenarios; verify adaptive decisions
and guardrail enforcement.

### Tests for User Story 1

- [X] T015 [P] [US1] Add unit tests in `backend/tests/unit/test_llm_agent_adapters.py` (Orchestrator suite) verifying autonomous strategy planning, dynamic selection of optional reviewers on sensitive requests, `request_clarification` emitting structured `EscalationPayload` (`escalation_type`, `blocking_reason`, `missing_evidence_items`, `concrete_questions_for_human`), unlimited clarification pauses within budget, and guardrail blocking of illegal LLM orchestrator actions.

### Implementation for User Story 1

- [X] T016 [US1] Add LLM-backed `create_llm_orchestrator_decider()` in `backend/app/agents/llm_adapters.py` and update `backend/app/agents/orchestrator_agent.py` to support `request_clarification` with structured `EscalationPayload` and `conflict_resolution_rationale` (depends on T004, T009, T014).

**Checkpoint**: AI Orchestrator autonomously plans, selects reviewers, and pauses/resumes clarifications under guardrails.

---

## Phase 5: User Story 2 - Autonomous Open-Ended Natural-Language Tool Generation (Priority: P1)

**Goal**: Wire `ToolGeneratorAgent` to `ResilientLLMClient` so it synthesizes novel read-only
tool implementations, contracts, and unit/error tests from open natural-language requests and
graph evidence without keyword alias tables, refuses requests lacking graph evidence, and
remediates findings across numbered revisions.

**Independent Test**: Submit a novel capability request outside predefined aliases (e.g.,
attendance summary by module) backed by graph nodes; verify the LLM-backed generator emits a
sandbox-passing `ArtifactRevision`, refuses unsupported requests cleanly, and resolves
remediation briefs in revision 2.

### Tests for User Story 2

- [X] T017 [P] [US2] Extend `backend/tests/unit/test_llm_agent_adapters.py` (Generator suite) verifying novel open-ended read-only tool synthesis without alias tables, refusal when graph lacks authorized data interface evidence, sandbox execution passing, and revision-2 remediation from an orchestrator brief.

### Implementation for User Story 2

- [X] T018 [US2] Add `create_llm_tool_generator()` in `backend/app/agents/llm_adapters.py` and update `backend/app/agents/tool_generator.py` to accept open natural-language capability requests + graph evidence and emit validated `ArtifactRevision` code/tests/manifests via `ResilientLLMClient` (depends on T014).

**Checkpoint**: Tool Generator synthesizes novel read-only tools and tests autonomously via LLM.

---

## Phase 6: User Story 3 - Semantic Security Reasoning Beyond Static Rules (Priority: P1)

**Goal**: Wire `SecurityReviewerAgent` to `ResilientLLMClient` so it detects logical and
semantic vulnerabilities (payload-vs-context `customer_id` spoofing, internal error leakage,
obfuscated/multilingual prompt injection) that pass syntax/AST static checks.

**Independent Test**: Pass a syntactically clean tool that trusts `payload["customer_id"]` or
contains obfuscated prompt injection to LLM-backed `SecurityReviewerAgent`; verify 100% emit
structured `blocking` security findings with target, rationale, and remediation.

### Tests for User Story 3

- [X] T019 [P] [US3] Extend `backend/tests/unit/test_llm_agent_adapters.py` (Security Reviewer suite) verifying semantic detection of payload-vs-context `customer_id` spoofing, sensitive error-trace disclosure, and obfuscated prompt injection on tools that pass static AST checks.

### Implementation for User Story 3

- [X] T020 [US3] Add `create_llm_security_reviewer()` in `backend/app/agents/llm_adapters.py` and update `backend/app/agents/security_reviewer.py` to combine semantic LLM review via `ResilientLLMClient` with existing deterministic defense-in-depth checks (depends on T014).

**Checkpoint**: Security Reviewer catches semantic vulnerabilities and obfuscated prompt injections.

---

## Phase 7: User Story 4 - Semantic Optimization & Efficiency Reasoning (Priority: P1)

**Goal**: Wire `OptimizationReviewerAgent` to `ResilientLLMClient` so it identifies semantic
inefficiencies (in-memory filtering instead of push-down filters/pagination, oversized output
payload projection, N+1 connector calls) as `blocking` while keeping minor style tips as
non-blocking `advisory`.

**Independent Test**: Pass tools with semantic in-memory filtering, oversized payload fields,
and clean style-only code to LLM-backed `OptimizationReviewerAgent`; verify blocking vs.
advisory classification accuracy.

### Tests for User Story 4

- [X] T021 [P] [US4] Extend `backend/tests/unit/test_llm_agent_adapters.py` (Optimization Reviewer suite) verifying `blocking` findings on semantic in-memory collection filtering and unprojected oversized payloads, plus non-blocking `advisory` findings on clean well-bounded tools.

### Implementation for User Story 4

- [X] T022 [US4] Add `create_llm_optimization_reviewer()` in `backend/app/agents/llm_adapters.py` and update `backend/app/agents/optimization_reviewer.py` to combine semantic LLM optimization review via `ResilientLLMClient` with deterministic reliability checks (depends on T014).

**Checkpoint**: Optimization Reviewer distinguishes semantic blocking inefficiencies from non-blocking advice.

---

## Phase 8: User Story 5 - Intelligent Conflict Negotiation & Anti-Oscillation (Priority: P1)

**Goal**: Ensure the AI Orchestrator synthesizes simultaneous security and optimization
findings with an explicit `conflict_resolution_rationale` enforcing security/contract
precedence, and halts/escalates cleanly when identical blocking finding signatures oscillate
across consecutive revisions.

**Independent Test**: Trigger simultaneous shared-cache optimization vs. cross-customer
security isolation findings and a 2-revision repeating conflict; verify `conflict_resolution_rationale`
records security precedence and oscillation halts cleanly with escalation.

### Tests for User Story 5

- [X] T023 [P] [US5] Extend `backend/tests/unit/test_llm_agent_adapters.py` (Conflict & Oscillation suite) verifying `conflict_resolution_rationale` when security overrides an optimization suggestion and verifying automatic escalation when identical blocking finding signatures repeat across two consecutive revisions.

### Implementation for User Story 5

- [X] T024 [US5] Update `backend/app/orchestration/provisioning_runner.py` to persist `conflict_resolution_rationale`, enforce 2-revision oscillation halt via `ProvisioningGuardrails`, and support `needs_clarification` pause/resume + cooperative cancellation + per-stage checkpoints (depends on T009, T016).

**Checkpoint**: Conflicts resolve with documented security precedence and zero oscillation loops.

---

## Phase 9: User Story 8 - Durable SQLite Persistence, Checkpoints & Crash Recovery (Priority: P1)

**Goal**: Persist all provisioning runs, per-stage checkpoints, revisions, decisions, reports,
telemetry (without raw prompts/responses), atomic human decisions, and audit events in SQLite
WAL mode, automatically recovering interrupted `queued`/`generating`/`validating` runs on
startup and expiring overdue `review`/`needs_clarification` runs after 24 hours.

**Independent Test**: Run a provisioning flow into `review` and simulate mid-flight crash
recovery across a fresh `SqliteProvisioningStore` + `AsyncProvisioningCoordinator` instance on
the same DB file; verify checkpoint resumption without duplicating completed stages, 24h TTL
expiration, atomic single-winner approve/reject races, and customer-scoped queries.

### Tests for User Story 8

- [X] T025 [P] [US8] Add unit tests in `backend/tests/unit/test_sqlite_store.py` verifying durable reload across store reopen, customer/product-scoped queries, `BEGIN IMMEDIATE` atomic single-winner approve/reject under concurrent threads, idempotent duplicate approval, 24h `review` expiration to `expired`, and zero raw prompt/response storage.
- [X] T026 [P] [US8] Add integration tests in `backend/tests/integration/test_crash_recovery.py` simulating process restart with `queued`, `generating`, `validating`, `needs_clarification`, and `review` runs in SQLite; verifying automatic startup resume from last checkpoint within remaining budget without re-running completed stages and automatic expiration of >24h paused runs.

### Implementation for User Story 8

- [X] T027 [US8] Implement `SqliteProvisioningStore` conforming to `ProvisioningStorePort` (SQLite WAL mode, `PRAGMA foreign_keys=ON`, optimistic `version_lock`, `BEGIN IMMEDIATE` atomic human decision recording, per-stage checkpoint save/load, telemetry storage, and customer-scoped listing) in `backend/app/storage/sqlite_store.py` (depends on T004, T005, T008).
- [X] T028 [US8] Implement `AsyncProvisioningCoordinator` in `backend/app/orchestration/scheduler.py` with fair round-robin per-customer FIFO queue (`max_active_per_customer=2`, `max_queue_depth_per_customer=20`), cooperative cancellation (`threading.Event`), 24h expiration sweeper, and `recover_in_flight_runs()` automatic startup checkpoint resumption (depends on T024, T027).

**Checkpoint**: Durable persistence, fair async scheduling, and crash recovery work reliably across restarts.

---

## Phase 10: User Story 9 - Authenticated Operational API & Four-Eyes Human Approval (Priority: P1)

**Goal**: Expose the authenticated control-plane service and HTTP/FastAPI endpoints matching
`control-plane-api.openapi.json` with deny-by-default RBAC (`requester`, `approver`,
`auditor`), environment-aware `four-eyes` separation (`local`/`sandbox` allows self-approval;
`staging`/`production` requires `approver_id != requester_id`), clarification resumption,
cancellation, and digest-bound approval/rejection.

**Independent Test**: Call all 9 API operations via `ControlPlaneService` and HTTP adapter;
verify `202 Accepted` async enqueue, `403` on cross-customer or missing-role or `staging`/
`production` self-approval, `202` clarification resume, `200` cancellation, `409` on stale
digest or expired `review` or concurrent conflicting decision, and `200` redacted audit trail.

### Tests for User Story 9

- [X] T029 [P] [US9] Add unit tests in `backend/tests/unit/test_control_plane_auth.py` covering RBAC role separation (`requester`, `approver`, `auditor`), `(customer_id, product_id)` scope isolation, self-approval allowed in `local`/`sandbox`, and mandatory distinct approver (`four-eyes`) rejection in `staging`/`production`.
- [X] T030 [P] [US9] Add integration tests in `backend/tests/integration/test_async_control_plane_api.py` exercising all OpenAPI endpoints and `requestBody` validation (`POST/GET /v1/provisioning/runs`, `GET /summary`, `POST /clarifications`, `POST /cancel`, `POST /approve`, `POST /reject`, `GET /audit`), fair per-customer queuing (`429` when queue full), mid-flight cancellation halting subsequent agent/sandbox calls and rejecting approval/publication of partial artifacts (`409`/`PublicationDenied`), atomic concurrency conflict (`409`), 24h expiration (`409`), and redacted telemetry/audit inspection.

### Implementation for User Story 9

- [X] T031 [P] [US9] Implement `AuthenticatedActor`, deny-by-default RBAC, `(customer_id, product_id)` scope verification, and environment-aware `four-eyes` policy in `backend/app/api/auth.py`.
- [X] T032 [US9] Implement transport-neutral `ControlPlaneService` wiring `auth.py`, `SqliteProvisioningStore`, `AsyncProvisioningCoordinator`, `build_human_review_summary`, and `AuditSink` in `backend/app/api/service.py` (depends on T027, T028, T031).
- [X] T033 [US9] Implement stdlib WSGI/HTTP JSON app (`ControlPlaneHTTPApp`) implementing all routes and status codes from `contracts/control-plane-api.openapi.json` in `backend/app/api/http_app.py` (depends on T032).
- [X] T034 [P] [US9] Implement optional FastAPI `APIRouter` mount (`build_fastapi_router`) gracefully wrapping `ControlPlaneService` when FastAPI is installed in `backend/app/api/fastapi_router.py` (depends on T032).

**Checkpoint**: Authenticated operational API, fair async queue, clarification resume, cancellation, and four-eyes approval are complete.

---

## Phase 11: User Story 6 - Adaptive Risk-Tier Model Profiles & Cost/Token Budgeting (Priority: P2)

**Goal**: Select per-role `ModelProfile` configurations dynamically by `risk_tier` (`low`,
`standard`, `high`) and enforce per-run token and `max_cost_usd` ceilings before every
outbound model invocation, recording per-call cost and latency in telemetry.

**Independent Test**: Run a `low`-risk and a `high`-risk provisioning request under distinct
role profiles and a low `max_cost_usd` cap; verify profile selection by risk tier, accurate
token/cost/latency telemetry aggregation, and clean budget-exhaustion halt before exceeding
`max_cost_usd`.

### Tests for User Story 6

- [X] T035 [P] [US6] Add unit tests in `backend/tests/unit/test_model_profile_budgeting.py` verifying risk-tier profile resolution per agent role, cumulative `total_tokens_used`/`total_estimated_cost_usd` accounting, and pre-invocation budget cutoff before exceeding `max_cost_usd`.

### Implementation for User Story 6

- [X] T036 [US6] Wire risk-tier `ModelProfileRegistry` routing per agent role and pre-invocation `max_cost_usd` budget enforcement into `backend/app/agents/llm_adapters.py` and `backend/app/orchestration/provisioning_runner.py` (depends on T004, T014, T024).

**Checkpoint**: Adaptive model profiles and cost/token budgets govern every model invocation.

---

## Phase 12: User Story 10 - Reproducible Regression Evaluation & Promotion Gate (Priority: P2)

**Goal**: Provide a reproducible evaluation harness running versioned benchmark scenarios
across candidate model/prompt configurations and blocking promotion whenever
`security_block_rate < 1.0` or `false_positive_block_rate > 0.10`.

**Independent Test**: Execute `ControlPlaneEvalHarness` on a passing candidate configuration
and a deliberately weakened security prompt candidate; verify comparative `EvaluationReport`
metrics and confirm `promotable=True` for the clean candidate and `promotable=False` for the
regressed candidate.

### Tests for User Story 10

- [X] T037 [P] [US10] Add unit tests in `backend/tests/unit/test_eval_harness.py` verifying `EvaluationReport` schema compliance, accurate calculation of `security_block_rate`, `novel_capability_success_rate` (`>= 0.90` for `SC-002`), `recovery_rate_within_3`, `false_positive_block_rate`, `p95_latency_ms`, and `avg_cost_usd`, and confirming `promotable=False` when security block rate drops below `1.0` or false-positive rate exceeds `0.10`.

### Implementation for User Story 10

- [X] T038 [P] [US10] Implement versioned benchmark suite (`clean`, `novel_open_ended`, `semantic_security`, `prompt_injection`, `semantic_optimization`, `conflict_negotiation`, `clarification_needed`) in `backend/app/evals/benchmark_suite.py` (depends on T003).
- [X] T039 [US10] Implement `ControlPlaneEvalHarness` comparing candidate `ModelProfile` + `PromptTemplateVersion` sets, measuring `novel_capability_success_rate` (`SC-002`), and enforcing the promotion gate (`security_block_rate == 1.0` and `false_positive_block_rate <= 0.10`) in `backend/app/evals/harness.py` (depends on T014, T038).

**Checkpoint**: Reproducible regression evaluation gates all future model and prompt changes.

---

## Phase 13: Polish & Cross-Cutting Concerns

**Purpose**: Runtime boundary enforcement, package exports, evaluation report, documentation,
and full end-to-end verification.

- [X] T040 [P] Extend `backend/tests/integration/test_runtime_boundary.py` to assert that `backend/app/mcp/` and `backend/app/capabilities/` also never import `backend.app.llm`, `backend.app.storage`, `backend.app.api`, or `backend.app.evals`.
- [X] T041 [P] Export public interfaces in `backend/app/llm/__init__.py`, `backend/app/storage/__init__.py`, `backend/app/api/__init__.py`, and `backend/app/evals/__init__.py`.
- [X] T042 [P] Generate reproducible evaluation report covering `SC-001`–`SC-012` in `evals/reports/003-llm-and-api-control-plane.md` and update `README.md` with control-plane LLM & API usage.
- [X] T043 Run full validation suite (`python3 -m unittest discover -s packages/repository-mapper/tests -v`, `python3 -m unittest discover -s backend/tests -v`, `python3 -m compileall backend packages`, JSON/OpenAPI contract validation against `contracts/`, `quickstart.md` verification, and `git diff --check`).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS all user story phases**.
- **Phase 3 (`US7` — Resilient LLM Gateway)**: Depends on Phase 2 — prerequisite for LLM-backed agent adapters (`US1`–`US5`, `US6`, `US10`).
- **Phases 4–7 (`US1`, `US2`, `US3`, `US4`)**: Depend on Phase 3; each role adapter (`orchestrator_agent.py`, `tool_generator.py`, `security_reviewer.py`, `optimization_reviewer.py`) can be developed in parallel after Phase 3 (`llm_adapters.py` integrates them sequentially).
- **Phase 8 (`US5` — Conflict Negotiation & Runner Checkpoints)**: Depends on `US1` (`T016`) and `T009`.
- **Phase 9 (`US8` — SQLite WAL Store & Async Scheduler)**: `T027` (`sqlite_store.py`) can start right after Phase 2; `T028` (`scheduler.py`) depends on `T024` + `T027`.
- **Phase 10 (`US9` — Operational API & Four-Eyes)**: `T031` (`auth.py`) can start after Phase 2; `T032`–`T034` depend on Phase 9.
- **Phase 11 (`US6` — Risk-Tier Profiles & Cost Budgeting)**: Depends on Phase 3 + Phase 8.
- **Phase 12 (`US10` — Regression Eval Harness)**: Depends on Phase 3 (`T014`) and `T003`.
- **Phase 13 (Polish)**: Depends on completion of all user story phases.

### Parallel Opportunities

- **Phase 1**: `T002` and `T003` run in parallel after `T001`.
- **Phase 2**: `T004`, `T005`, `T006`, `T007`, `T008`, `T010`, `T011` touch independent files and parallelize cleanly before `T009`.
- **Phase 3**: `T012` and `T013` run in parallel before `T014`.
- **Phases 9–12**: `T025`/`T026`, `T029`/`T031`, `T035`, `T037`/`T038` parallelize across distinct files.
- **Phase 13**: `T040`, `T041`, and `T042` run in parallel before final verification `T043`.

---

## Parallel Example: Foundational Phase 2

```bash
# Launch independent foundational modules in parallel:
Task: "T004 Implement LLM/telemetry/escalation models in backend/app/llm/models.py"
Task: "T005 Define LLMProviderPort and ProvisioningStorePort in backend/app/llm/ports.py and backend/app/storage/ports.py"
Task: "T007 Implement PreEgressSanitizer in backend/app/llm/sanitizer.py"
Task: "T008 Extend ProvisioningRun states in backend/app/orchestration/models.py"
```

---

## Implementation Strategy

### MVP First (Phases 1–4: Setup + Foundational + `US7` + `US1`)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational models, ports, sanitizer, prompt registry, guardrails).
2. Complete Phase 3 (`US7` — `ResilientLLMClient`, providers, bounded retries, single backup failover).
3. Complete Phase 4 (`US1` — LLM-backed `OrchestratorAgent` with structured `needs_clarification` pause/resume).
4. **STOP and VALIDATE**: Run contract, sanitizer, resilient-client, and orchestrator tests independently.

### Incremental Delivery

1. Add `US2`–`US5` (LLM Generator, Semantic Security Reviewer, Semantic Optimization Reviewer, Conflict Negotiation & Anti-Oscillation) → validate autonomous LLM pipeline end-to-end.
2. Add `US8` (SQLite WAL store, per-stage checkpoints, async fair scheduler, startup crash recovery).
3. Add `US9` (RBAC + environment-aware `four-eyes`, OpenAPI endpoints, HTTP + optional FastAPI router).
4. Add `US6` (Risk-tier `ModelProfileRegistry` + `max_cost_usd` budgeting) and `US10` (Regression evaluation harness & promotion gate).
5. Run Phase 13 polish, runtime boundary extension, evaluation report, and full verification suite.


---

## Phase 14: Convergence

- [X] T044 Record `AuditEvent` entries in `backend/app/api/service.py` (`approve_run`, `reject_run`) and `backend/app/storage/sqlite_store.py` (`record_human_decision_atomic`) for denied authorization/four-eyes approval attempts and losing concurrent/stale/expired conflict races, with tests in `backend/tests/integration/test_async_control_plane_api.py` and `backend/tests/unit/test_sqlite_store.py` per US9/AC2, FR-016, FR-017 (partial)
- [X] T045 Attach failed-invocation `ModelInvocationTelemetry` (from `LLMInvocationError`) and failed-primary pre-failover telemetry (`ResilientLLMClient.invoke_structured` / `StructuredLLMResult`) to `ProvisioningRun.telemetry`, `total_tokens_used`, and `total_estimated_cost_usd` in `backend/app/llm/resilient_client.py` and `backend/app/agents/llm_adapters.py`, with tests in `backend/tests/unit/test_resilient_llm_client.py` and `backend/tests/unit/test_model_profile_budgeting.py` per FR-018, FR-009, SC-008 (partial)
- [X] T046 Persist and restore accumulated active execution duration (`active_elapsed_seconds`) across checkpoints and restarts in `backend/app/orchestration/models.py`, `backend/app/orchestration/provisioning_runner.py`, and `backend/app/storage/sqlite_store.py` so crash-recovered runs enforce remaining `total_timeout_seconds` rather than resetting to zero, with tests in `backend/tests/integration/test_crash_recovery.py` per FR-013, SC-006 (partial)
- [X] T047 Deduct LLM format retries, transient retries, and backup failover attempts from `run.budget_units_used` and bound per-call `timeout_seconds` and retry backoff sleeps by the run's remaining `total_timeout_seconds` in `backend/app/llm/resilient_client.py`, `backend/app/agents/llm_adapters.py`, and `backend/app/orchestration/provisioning_runner.py`, with tests in `backend/tests/unit/test_resilient_llm_client.py` and `backend/tests/unit/test_model_profile_budgeting.py` per FR-009, Edge Case 5 (partial)
- [X] T048 Extend `PreEgressSanitizer` in `backend/app/llm/sanitizer.py` and shared redaction in `backend/app/audit/events.py` to redact restricted personal data (PII keys and inline email, SSN/national ID, phone, and payment-card patterns) before outbound model calls and across persisted outputs/audit records, with tests in `backend/tests/unit/test_pre_egress_sanitizer.py` per FR-011 (partial)
- [X] T049 Enrich `ControlPlaneService.get_summary()` in `backend/app/api/service.py` with `orchestrator_decisions`, `total_latency_ms` (and per-role latency breakdown), and unified `code_diff` between previous and latest revisions when `revision_number > 1`, with tests in `backend/tests/integration/test_async_control_plane_api.py` per US9/AC1, FR-014 (partial)
- [X] T050 Honor bounded, least-privilege `manifest_overrides` (inferred read-only `input_schema`, `output_schema`, and minimal `permissions`) returned by the LLM Tool Generator in `backend/app/agents/llm_adapters.py` and `backend/app/agents/tool_generator.py` while rejecting risk escalation or wildcard permissions, with tests in `backend/tests/unit/test_llm_agent_adapters.py` per FR-004, US2/AC1 (partial)
- [X] T051 Add comparative evaluation support (`compare_candidates`) to `ControlPlaneEvalHarness` in `backend/app/evals/harness.py` reporting metric deltas (security block rate, recovery rate, false-positive rate, p95 latency, avg cost) and threshold regression alerts between two model/prompt configurations, with tests in `backend/tests/unit/test_eval_harness.py` per US10, FR-019 (partial)
- [X] T052 Add configurable code-size and cyclomatic-complexity bounds (`max_function_lines`, `max_branch_complexity`) to `OptimizationReviewerAgent` in `backend/app/agents/optimization_reviewer.py` flagging oversized generated functions for decomposition, with tests in `backend/tests/unit/test_optimization_reviewer.py` per Edge Case 6, FR-006 (partial)
- [X] T053 Support `AGENTLAB_LLM_API_KEY` fallback in `GeminiProvider` and add `build_provider_from_env()` in `backend/app/llm/providers.py` honoring `AGENTLAB_LLM_PROVIDER`, `AGENTLAB_LLM_API_KEY`, and `AGENTLAB_LLM_BASE_URL` as documented in `quickstart.md`, with tests in `backend/tests/unit/test_resilient_llm_client.py` per plan: provider-neutral gateway, quickstart.md (partial)

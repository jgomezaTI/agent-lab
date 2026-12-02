---
description: "Task list for Multi-Agent Tool Provisioning & Review Pipeline"
---

# Tasks: Multi-Agent Tool Provisioning & Review Pipeline

**Input**: Design documents from `/specs/002-multi-agent-tool-provisioning/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/`, `quickstart.md`

**Tests**: Included because Constitution Principle VI requires reproducible contract, security,
unit, and integration validation for generated tools and multi-agent provisioning boundaries.

**Organization**: Tasks are grouped by user story (`US1`–`US6`) so each increment can be
implemented and verified independently while keeping strict control-plane vs. runtime-plane
isolation.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`–`[US6]`), used only in user-story phases
- Every task specifies exact file paths and relevant data-model constraints verbatim

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Create package scaffolding, mirror runtime JSON contracts, and prepare synthetic
fixtures for multi-agent provisioning.

- [X] T001 Create package directories and initializers in `backend/app/agents/__init__.py` and `backend/app/orchestration/__init__.py`.
- [X] T002 [P] Mirror runtime copies of `artifact-revision.schema.json`, `review-report.schema.json`, and `provisioning-run.schema.json` from `specs/002-multi-agent-tool-provisioning/contracts/` into `contracts/artifact-revision.schema.json`, `contracts/review-report.schema.json`, and `contracts/provisioning-run.schema.json`.
- [X] T003 [P] Add reusable synthetic fixtures (valid/incomplete proposals, sample graph, clean tool source, seeded security-defective source, seeded optimization-defective source, prompt-injection source, and at least 5 recoverable pilot defect scenarios spanning security, optimization, and combined defects for `SC-004`) in `backend/tests/fixtures/provisioning_fixtures.py`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Implement core domain models, agent/sandbox ports, shared secret redaction,
isolated sandbox runner, extensible reviewer registry, non-bypassable guardrails, and
contract tests that all user stories depend on.

**⚠️ CRITICAL**: No user story phase may begin until this phase is complete.

- [X] T004 [P] Implement domain dataclasses, canonical SHA-256 `package_digest` calculation, and JSON serializers in `backend/app/orchestration/models.py` for `ProvisioningRun` (`environment` in `{"local", "sandbox", "staging", "production"}`, `state` in `{"initialized", "generating", "validating", "revision_required", "review", "validation_failed", "approved", "rejected", "published"}`, `current_iteration <= policy.max_iterations`), `OrchestratorDecision` (`action` in `{"dispatch_generation", "dispatch_reviews", "request_revision", "advance_to_human_review", "escalate_failure"}`, `guardrail_status` in `{"accepted", "rejected_by_guardrail"}`), `ReviewerPolicy` (`max_iterations` `1..10` default `3`, `step_timeout_seconds > 0` default `30.0`, `total_timeout_seconds > 0` default `120.0`, `max_budget_units >= 1` default `20` counted as 1 unit per agent invocation, `require_human_approval == True`), `ArtifactRevision` (`revision_number >= 1`, relative-only paths with no absolute paths or `..`, 64-hex `package_digest`), `ReviewFinding` (`category` in `{"deterministic_safety", "contract", "security", "testing", "optimization", "quality", "compliance", "documentation"}`, `severity` in `{"blocking", "advisory"}`), `ReviewReport` (`reviewer_kind` in `{"deterministic", "agent"}`, `verdict` in `{"approved", "changes_requested", "rejected"}`, invariant: `verdict == "approved"` requires zero `blocking` findings), `ConsolidatedGateDecision` (`outcome` in `{"ready_for_human_review", "revision_required", "validation_failed"}`), and `HumanApprovalDecision` (`decision` in `{"approved", "rejected"}`, `rationale` required on `rejected`).
- [X] T005 [P] Define `Protocol` ports (`OrchestratorAgentPort`, `ToolGeneratorPort`, `ArtifactReviewerPort`, `SandboxRunnerPort`) and typed input/output envelopes in `backend/app/agents/ports.py`.
- [X] T006 [P] Enhance recursive metadata and inline secret/token-pattern (`ghp_`, `Bearer `, `api_key`, `password`, `token`, `authorization`) redaction helpers (`redact_text`, `redact_value`) in `backend/app/audit/events.py` while keeping backward compatibility with existing `001` audit tests so sandbox, gate, orchestrator, and `AuditSink` share one canonical redactor.
- [X] T007 [P] Implement `ReviewerRegistry` supporting registration and lookup of mandatory and optional reviewer roles (`ArtifactReviewerPort`) without altering gate enforcement in `backend/app/agents/reviewer_registry.py`.
- [X] T008 Implement isolated subprocess test execution (`python -I -m unittest` inside `TemporaryDirectory` with scrubbed environment variables, strict `step_timeout_seconds`, and capped stdout/stderr redacted via `redact_text`) conforming to `SandboxRunnerPort` in `backend/app/orchestration/sandbox.py` (depends on T005, T006).
- [X] T009 Implement `ProvisioningGuardrails` in `backend/app/orchestration/guardrails.py` enforcing legal state transitions, `max_iterations`, step/total timeouts, `max_budget_units` (1 unit per agent invocation: orchestrator decision, generation call, or agent review), mandatory deterministic checks and mandatory reviewer roles, `require_human_approval == True`, and fail-closed `rejected_by_guardrail` blocking whenever an orchestrator decision is malformed or attempts to skip mandatory gates (depends on T004, T005).
- [X] T010 [P] Add JSON Schema and domain-invariant contract tests validating `ArtifactRevision`, `ReviewReport`, and `ProvisioningRun` (including `environment` enum `{"local", "sandbox", "staging", "production"}`, `orchestrator_decisions`, `ReviewFinding` items inside `gate_decisions`, digest regex `^[a-f0-9]{64}$`, and blocking-finding verdict invariant) in `backend/tests/contract/test_provisioning_contracts.py`.

**Checkpoint**: Core models, ports, shared secret redaction, isolated sandbox, reviewer registry, guardrails, and contract tests are ready.

---

## Phase 3: User Story 1 - AI Orchestrator Agent & Guardrailed Provisioning Flow (Priority: P1) 🎯 MVP

**Goal**: Enable an AI Provisioning Orchestrator agent (`OrchestratorAgentPort`) to drive
end-to-end tool generation, parallel reviews, remediation brief synthesis, and escalation
within non-bypassable system guardrails.

**Independent Test**: Run `ProvisioningRunner` with a valid proposal, graph, and stub/reference
agents; verify the AI Orchestrator emits structured `OrchestratorDecision` records, parallel
reviews consolidate with fail-closed behavior and category priority, illegal orchestrator
actions are rejected by guardrails, and runs always terminate within iteration/time/budget limits.

### Tests for User Story 1

- [X] T011 [P] [US1] Add unit tests in `backend/tests/unit/test_orchestrator_agent.py` covering AI Orchestrator step planning (`dispatch_generation`, `dispatch_reviews`, `request_revision`, `advance_to_human_review`, `escalate_failure`), optional reviewer selection, synthesized/redacted `remediation_brief`, `executive_summary`, budget exhaustion, and guardrail rejection (`rejected_by_guardrail`) when an orchestrator attempts to skip mandatory checks, exceed `max_iterations`, or returns malformed output.
- [X] T012 [P] [US1] Add unit tests in `backend/tests/unit/test_gate_consolidation.py` covering concurrent reviewer execution, deterministic sorting by `(reviewer_kind, reviewer_role)`, priority ordering (`deterministic_safety > contract > security > testing > optimization > quality`), conflict detection, redaction of report summaries/findings, and fail-closed conversion of reviewer exceptions/timeouts/malformed reports into blocking failures.

### Implementation for User Story 1

- [X] T013 [US1] Implement parallel review execution (`ThreadPoolExecutor` with per-step timeouts, fail-closed exception/schema wrapping, and secret redaction via `redact_text` across `ReviewReport.summary` and finding fields) and `consolidate_gate_decision()` (priority sorting, conflict detection, deterministic + agent gate flags) in `backend/app/orchestration/gate.py` (depends on T004, T005, T006, T007).
- [X] T014 [US1] Implement reference AI `OrchestratorAgent` conforming to `OrchestratorAgentPort` (with pluggable model-adapter callback seam, adaptive optional-reviewer selection, conflict-aware `remediation_brief` synthesis redacted via `redact_text`, early escalation on unresolvable blockers, and redacted `executive_summary` drafting) in `backend/app/agents/orchestrator_agent.py` (depends on T004, T005, T006).
- [X] T015 [US1] Implement `ProvisioningRunner` in `backend/app/orchestration/provisioning_runner.py` driving `OrchestratorAgentPort` through `ProvisioningGuardrails`, `ToolGeneratorPort`, and `gate.py` with bounded iterations, total wall-clock timeout, per-invocation budget metering, and full re-validation on every revision (depends on T009, T013, T014).

**Checkpoint**: User Story 1 is independently functional and testable with stub/reference generator and reviewers (MVP slice).

---

## Phase 4: User Story 2 - Verifiable Tool Implementation & Test Generation (Priority: P1)

**Goal**: Enable the Tool Generator agent to produce versioned `ArtifactRevision` packages
(source code, automated contract/behavior tests, manifest, and provenance) and validate them
deterministically in an isolated sandbox.

**Independent Test**: Pass a valid read-only `get_course_grades` proposal and sample graph to
`ToolGeneratorAgent`, verify the emitted `ArtifactRevision` passes `DeterministicValidator`
(contract + AST safety + isolated sandbox `unittest`), verify incomplete proposals are refused,
and verify a `remediation_brief` produces revision `2` with updated digest and `addressed_finding_ids`.

### Tests for User Story 2

- [X] T016 [P] [US2] Add unit tests in `backend/tests/unit/test_tool_generator.py` verifying code/test/manifest generation, deterministic SHA-256 `package_digest`, provenance linkage (`proposal_id`, `graph_id`, `source_commit`), refusal on missing evidence/permissions/data sources, relative-path safety, and targeted remediation in revision `2`.
- [X] T017 [P] [US2] Add unit tests in `backend/tests/unit/test_deterministic_checks.py` covering `contract_validation`, AST static safety bans (`eval`, `exec`, `subprocess`, `os.system`, unrestricted `open`/filesystem, unrestricted `socket`/`urllib`/`requests`, raw SQL string formatting/interpolation, hardcoded secret literals), and isolated sandbox test pass/fail/timeout behavior.

### Implementation for User Story 2

- [X] T018 [US2] Implement `DeterministicValidator` in `backend/app/provisioning/deterministic_checks.py` emitting `ReviewReport(reviewer_kind="deterministic")` for `contract_validation` (reusing `validate_tool_proposal`), `static_safety` (Python `ast` + regex secret scanner), and `sandbox_tests` (via `SandboxRunnerPort`) (depends on T004, T008).
- [X] T019 [US2] Implement reference `ToolGeneratorAgent` conforming to `ToolGeneratorPort` in `backend/app/agents/tool_generator.py` generating read-only tool source code, contract/error-path unit tests, manifest metadata, provenance, and revision-numbered remediations addressing `remediation_brief` findings (depends on T004, T005).

**Checkpoint**: User Story 2 generates verifiable, sandbox-tested tool artifacts independently.

---

## Phase 5: User Story 3 - Specialized Security Reviewer Agent (Priority: P1)

**Goal**: Provide a dedicated Security Reviewer agent that inspects every generated artifact
revision for least privilege, customer/product isolation, banned primitives, secret hygiene,
input validation, and prompt-injection resistance.

**Independent Test**: Run `SecurityReviewerAgent` against clean, vulnerable (missing
`customer_id` check, raw SQL, `subprocess`, hardcoded token), and prompt-injection-seeded
`ArtifactRevision` fixtures; verify 100% of seeded security defects emit `blocking` findings
with `rule_id`, `target`, `rationale`, and `remediation`.

### Tests for User Story 3

- [X] T020 [P] [US3] Add unit and adversarial tests in `backend/tests/unit/test_security_reviewer.py` covering clean read-only approval, missing customer/product isolation (`RequestContext` propagation), excessive permissions, forbidden query/shell/filesystem/network primitives, embedded secret patterns, missing input validation, and embedded prompt-injection instructions attempting to force `approved`.

### Implementation for User Story 3

- [X] T021 [US3] Implement `SecurityReviewerAgent` conforming to `ArtifactReviewerPort` (`reviewer_role="security_reviewer"`, `reviewer_kind="agent"`, with pluggable LLM-adapter hook) in `backend/app/agents/security_reviewer.py` treating all source/test/manifest text as untrusted data and emitting structured `ReviewReport` / `ReviewFinding` records (depends on T004, T005).

**Checkpoint**: User Story 3 independently blocks 100% of seeded security and prompt-injection defects.

---

## Phase 6: User Story 4 - Specialized Optimization & Code Quality Reviewer Agent (Priority: P1)

**Goal**: Provide a dedicated Optimization & Code Quality Reviewer agent that evaluates
efficiency, bounded execution/response limits, error handling, maintainability, and test
coverage while distinguishing `blocking` defects from `advisory` recommendations.

**Independent Test**: Run `OptimizationReviewerAgent` against clean, reliability-defective
(unbounded loops, missing timeout/limit parameter, bare `except:`, missing error-path tests),
and style-only `ArtifactRevision` fixtures; verify critical defects emit `blocking` findings
while minor improvements emit `advisory` findings without blocking `verdict="approved"`.

### Tests for User Story 4

- [X] T022 [P] [US4] Add unit tests in `backend/tests/unit/test_optimization_reviewer.py` verifying `blocking` findings for missing execution/response bounds, redundant nested calls, bare `except:`/swallowed errors, and missing contract/error tests, plus non-blocking `advisory` findings for minor readability/style suggestions.

### Implementation for User Story 4

- [X] T023 [US4] Implement `OptimizationReviewerAgent` conforming to `ArtifactReviewerPort` (`reviewer_role="optimization_reviewer"`, `reviewer_kind="agent"`, with pluggable LLM-adapter hook) in `backend/app/agents/optimization_reviewer.py` emitting structured `ReviewReport` / `ReviewFinding` records with `optimization`, `quality`, and `testing` categories (depends on T004, T005).

**Checkpoint**: User Story 4 independently evaluates optimization, quality, and test adequacy.

---

## Phase 7: User Story 5 - Bounded Revision Loop, Human Gate & Governed Publication (Priority: P1)

**Goal**: Connect the AI Orchestrator, Tool Generator, Deterministic Validator, Security
Reviewer, Optimization Reviewer, digest-bound Human Approval Gate, and Publisher into a
complete governed provisioning flow while structurally preventing runtime agents from invoking
code generation.

**Independent Test**: Run end-to-end integration tests for (a) happy-path generation →
review → human approval → publication → authorized runtime discovery/invocation, (b) a suite
of ≥5 recoverable defect scenarios asserting ≥85% recovery within 3 iterations with full
re-validation, (c) 3-round exhaustion escalating to `validation_failed`, (d) human rejection
with rationale, (e) digest mismatch denial, (f) custom reviewer extensibility, and
(g) structural runtime import-boundary verification.

### Tests for User Story 5

- [X] T024 [P] [US5] Add unit tests in `backend/tests/unit/test_reviewer_extensibility.py` registering an additional custom `compliance_reviewer` role via `ReviewerRegistry` and verifying it participates in parallel consolidation and blocking gates without modifying `gate.py` or `publisher.py`.
- [X] T025 [P] [US5] Add end-to-end integration tests in `backend/tests/integration/test_multi_agent_provisioning.py` covering happy path, a deterministic battery of at least 5 recoverable pilot defect scenarios asserting `>= 85%` recovery within 3 iterations with full re-validation (`SC-004`), exhausted `max_iterations=3` escalation, security-over-optimization conflict handling, human rejection with mandatory rationale, stale-digest approval denial, drift blocking after source commit change, and authorized multi-customer runtime invocation.
- [X] T026 [P] [US5] Add structural runtime-boundary tests in `backend/tests/integration/test_runtime_boundary.py` asserting that modules under `backend/app/mcp/` and `backend/app/capabilities/` never import `backend/app/orchestration/` or `backend/app/agents/`, and that missing runtime capabilities only queue a pending `CapabilityRequest` without invoking code generation.

### Implementation for User Story 5

- [X] T027 [US5] Update `backend/app/provisioning/artifacts.py` to add `approve_artifact_revision()` (verifying passing `ConsolidatedGateDecision`, exact `(artifact_id, revision_number, package_digest, gate_id)` binding), `reject_artifact_revision()` (requiring non-empty `rationale`), `build_human_review_summary()`, and backward-compatible `to_generated_artifact()` conversion from `ArtifactRevision` + `ReviewReport` to `GeneratedArtifact` + `ValidationCheck` (depends on T004).
- [X] T028 [US5] Update `backend/app/provisioning/publisher.py` to add `publish_run_artifact()` enforcing `ProvisioningRun.state == "approved"`, matching `HumanApprovalDecision.package_digest`, passing `ConsolidatedGateDecision`, zero unresolved drift against current graph/commit, schema-compliant `CapabilityRegistry` entry registration (`capability_id`, `name`, `artifact_id`, `customer_id`, `product_id`, `environment`, `permissions`, `transport`, `status`, `source_commit`, `graph_id`), and immutable deployment provenance record (linking `run_id`, `revision_number`, `package_digest`, `reports`, and `human_decision` via `artifact_id`) while preserving existing `MockPublisher.publish()` compatibility (depends on T004, T027).
- [X] T029 [US5] Add pending `CapabilityRequest` queueing on missing runtime capability in `backend/app/services/guarded_operations.py` without importing `backend/app/orchestration/` or `backend/app/agents/`.

**Checkpoint**: Full governed end-to-end multi-agent generation, review, human approval, and publication pipeline works with enforced runtime isolation.

---

## Phase 8: User Story 6 - End-to-End Multi-Agent Traceability & Redacted Audit Trail (Priority: P2)

**Goal**: Record append-only, secret-redacted audit events via `AuditSink` (`InMemoryAuditSink`)
sharing a single `trace_id` across every orchestrator decision, artifact revision,
deterministic check, specialized review, human decision, and publication outcome.

**Independent Test**: Execute a 2-iteration provisioning run containing accidental secret-like
strings in feedback/metadata, query `InMemoryAuditSink` by `trace_id`, and verify chronological
reconstruction of every agent role, revision, verdict, and approval with zero leaked secrets
in reports, briefs, or audit records.

### Tests for User Story 6

- [X] T030 [P] [US6] Add audit replay and secret-redaction tests in `backend/tests/unit/test_provisioning_audit.py` verifying chronological `InMemoryAuditSink` event reconstruction by `trace_id` across all run stages and redaction of secret keys and token patterns (`ghp_`, `Bearer `, `password`, `token`, `api_key`, `authorization`) inside `ReviewReport` summaries, `remediation_brief` payloads, and audit events.

### Implementation for User Story 6

- [X] T031 [US6] Implement `AuditedMultiAgentProvisioningService` in `backend/app/services/audited_workflow.py` wrapping `ProvisioningRunner`, human approve/reject operations, and `MockPublisher.publish_run_artifact()` to emit chronological `AuditEvent` entries via `AuditSink` (`InMemoryAuditSink`) sharing `ProvisioningRun.trace_id` (depends on T006, T015, T027, T028).

**Checkpoint**: Every multi-agent provisioning run is fully auditable end-to-end with zero secret leakage.

---

## Phase 9: Polish & Cross-Cutting Concerns

**Purpose**: Package exports, evaluation report, documentation alignment, and full verification.

- [X] T032 [P] Export clean public interfaces in `backend/app/agents/__init__.py` and `backend/app/orchestration/__init__.py`.
- [X] T033 [P] Create reproducible evaluation report covering all `SC-001`–`SC-008` checks (including measured recovery rate across the `SC-004` fixture battery) and test evidence in `evals/reports/002-multi-agent-tool-provisioning.md`.
- [X] T034 [P] Update `README.md` to document the multi-agent provisioning & review pipeline (`OrchestratorAgent`, `ToolGeneratorAgent`, `SecurityReviewerAgent`, `OptimizationReviewerAgent`, and `ProvisioningGuardrails`).
- [X] T035 Run full validation suite (`python3 -m unittest discover -s packages/repository-mapper/tests -v`, `python3 -m unittest discover -s backend/tests -v`, `python3 -m compileall backend packages`, JSON schema validation against `contracts/`, `quickstart.md` verification, and `git diff --check`).

---

## Dependencies & Execution Order

### Phase Dependencies

- **Phase 1 (Setup)**: No dependencies — start immediately.
- **Phase 2 (Foundational)**: Depends on Phase 1 — **BLOCKS all user stories (`US1`–`US6`)**.
- **Phase 3 (`US1` — AI Orchestrator & Guardrails)**: Depends on Phase 2.
- **Phase 4 (`US2` — Tool Generator & Deterministic Checks)**: Depends on Phase 2 (parallelizable with `US1`, `US3`, `US4`).
- **Phase 5 (`US3` — Security Reviewer Agent)**: Depends on Phase 2 (parallelizable with `US1`, `US2`, `US4`).
- **Phase 6 (`US4` — Optimization & Quality Reviewer Agent)**: Depends on Phase 2 (parallelizable with `US1`, `US2`, `US3`).
- **Phase 7 (`US5` — Bounded Loop, Human Gate & Publication)**: Integrates `US1`–`US4`; `T027`–`T029` can start after Phase 2, and `T025` runs once `US1`–`US4` are complete.
- **Phase 8 (`US6` — Audit Trail & Redaction)**: Depends on `US1` + `US5` (shared redaction helper is already delivered in Phase 2 `T006`).
- **Phase 9 (Polish)**: Depends on completion of all targeted user stories.

### Parallel Opportunities

- **Phase 1**: `T002` and `T003` run in parallel once `T001` creates directories.
- **Phase 2**: `T004`, `T005`, `T006`, `T007`, and `T010` all touch distinct files and run in parallel before `T008` and `T009`.
- **Phases 3–6**: Once Phase 2 completes, `US1` (`T011`–`T015`), `US2` (`T016`–`T019`), `US3` (`T020`–`T021`), and `US4` (`T022`–`T023`) live in separate files and can be implemented in parallel.
- **Phase 7**: `T024`, `T025`, `T026` (tests) and `T029` (runtime queue) are parallelizable across independent files.
- **Phase 9**: `T032`, `T033`, and `T034` run in parallel before final verification `T035`.

---

## Parallel Example: After Phase 2 (Foundational)

```bash
# Implement all four specialized agent roles in parallel (distinct files):
Task: "T014 [US1] Implement reference AI OrchestratorAgent in backend/app/agents/orchestrator_agent.py"
Task: "T019 [US2] Implement reference ToolGeneratorAgent in backend/app/agents/tool_generator.py"
Task: "T021 [US3] Implement SecurityReviewerAgent in backend/app/agents/security_reviewer.py"
Task: "T023 [US4] Implement OptimizationReviewerAgent in backend/app/agents/optimization_reviewer.py"
```

---

## Implementation Strategy

### MVP First (Phases 1–3: Setup + Foundational + User Story 1)

1. Complete Phase 1 (Setup) and Phase 2 (Foundational models, ports, redaction, sandbox, registry, guardrails).
2. Complete Phase 3 (`US1` — AI Orchestrator Agent + parallel fail-closed gate + `ProvisioningRunner`).
3. **STOP and VALIDATE**: Run `test_provisioning_contracts.py`, `test_orchestrator_agent.py`, and `test_gate_consolidation.py` independently.

### Incremental Delivery

1. Add `US2` (Tool Generator + Deterministic AST/Sandbox Validator) → validate verifiable tool artifact generation.
2. Add `US3` (Security Reviewer Agent) → validate 100% blocking of seeded security & prompt-injection defects.
3. Add `US4` (Optimization & Code Quality Reviewer Agent) → validate `blocking` vs. `advisory` quality/performance checks.
4. Add `US5` (Digest-bound Human Gate, Publisher integration, ≥5-scenario recovery battery, custom reviewer extensibility, runtime boundary test) → validate full governed lifecycle.
5. Add `US6` (End-to-end `trace_id` `AuditSink` replay and redaction verification) → validate full audit trail.
6. Run Phase 9 polish, evaluation report, and full verification suite.

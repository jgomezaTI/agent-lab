# Implementation Plan: Multi-Agent Tool Provisioning & Review Pipeline

**Branch**: `002-multi-agent-tool-provisioning` | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/002-multi-agent-tool-provisioning/spec.md`

## Summary

AgentLab will extend the `001-dynamic-tool-provisioning` foundation with a multi-agent
provisioning and review pipeline in the control plane. An **AI Provisioning Orchestrator
Agent** (`OrchestratorAgentPort`) drives step-by-step coordination across a **Tool
Generator** agent (which produces versioned tool implementations, automated tests, and
manifests), **Deterministic Validators** (contract schema, provenance, AST static safety
rules, and isolated subprocess test execution), a **Security Reviewer** agent, and an
**Optimization & Code Quality Reviewer** agent (plus optional extra reviewers selected by
the Orchestrator).

The AI Orchestrator Agent decides routing, selects optional domain reviewers, synthesizes
multi-reviewer findings into a cohesive remediation brief for the Tool Generator, chooses
whether to iterate or escalate early, and prepares an executive summary for the Human
Approver. It runs inside a thin, non-bypassable **Guardrail Kernel** (`guardrails.py` +
`provisioning_runner.py`) that enforces hard Constitution invariants: `max_iterations`
(default 3), step/total timeouts, execution budgets, mandatory deterministic + security +
optimization checks, fail-closed rejection on invalid or illegal orchestrator actions, full
re-validation on every new revision, and explicit `HumanApprovalDecision` bound to
`(artifact_id, revision_number, package_digest)`. All AI agent roles (Orchestrator,
Generator, Security Reviewer, Optimization Reviewer) sit behind clean `Protocol` ports so
offline reference implementations work with zero external dependencies while LLM/LangGraph
adapters plug in seamlessly.

## Technical Context

**Language/Version**: Python 3.12+ (validated locally on Python 3.14.4)

**Primary Dependencies**: Python standard library only (`dataclasses`, `typing.Protocol`,
`ast`, `concurrent.futures`, `subprocess`, `tempfile`, `hashlib`, `json`, `re`, `time`)
for the core provisioning engine, orchestrator, deterministic validators, sandbox runner,
and reference reviewer implementations. External LLM SDKs, LangGraph adapters, FastAPI,
and containerized sandboxes remain optional adapters behind explicit ports.

**Storage**: In-memory run/registry/audit stores and versioned JSON artifacts for the
foundation slice; persistent storage (PostgreSQL/object storage) remains behind repository
ports for future deployment phases.

**Testing**: `unittest` (standard library, runnable out of the box) and `pytest` (optional
dev dependency) covering contract schema validation, unit tests per agent/validator role,
adversarial security scenarios, bounded loop/conflict tests, end-to-end integration tests,
and runtime/control-plane import-boundary checks.

**Target Platform**: Linux/macOS/Windows local development environments and Linux CI/runtime
services.

**Project Type**: Modular Python monolith extending `backend/app/` with `orchestration/` and
`agents/` packages plus JSON Schema contracts in `contracts/`.

**Performance Goals**: Complete a full local 1-to-3 iteration provisioning run (generation +
parallel deterministic/security/optimization reviews + isolated unittest subprocess) in
under 5 seconds locally, with configurable per-step (`30s`) and total (`120s`) timeouts.

**Constraints**: Zero mandatory third-party runtime dependencies; never execute unreviewed
generated code inside the orchestrator process; fail closed on reviewer crash, timeout, or
malformed report; enforce strict control-plane vs. runtime-plane separation; never waive
deterministic checks or mandatory human approval; redact all secrets across reports and
audit logs.

**Scale/Scope**: One pilot read-only capability (`get_course_grades`) plus seeded security,
optimization, conflict, and extensible-reviewer scenarios on synthetic fixtures, designed
to scale to additional reviewer roles (e.g., compliance, documentation) and multiple
products via registration without changing core gate enforcement.

## Constitution Check

*GATE: Evaluated before Phase 0 research and re-evaluated after Phase 1 design.*

- **I. Contract-First and Library-First Design**: PASS (Pre-research & Post-design).
  `ArtifactRevision`, `ReviewReport`/`ReviewFinding`, and `ProvisioningRun` are defined as
  JSON Schema draft 2020-12 contracts in `specs/002-multi-agent-tool-provisioning/contracts/`
  and as independently testable Python modules behind `Protocol` ports.
- **II. Repository Analysis Is Evidence, Not Runtime Authority**: PASS (Pre-research &
  Post-design). Generated artifacts carry `(proposal_id, graph_id, source_commit,
  package_digest)` provenance and publish as standalone versioned artifacts; runtime
  discovery/invocation never accesses the repository or provisioning orchestrator.
- **III. Least Privilege and Customer Isolation**: PASS (Pre-research & Post-design).
  Deterministic AST checks and the Security Reviewer enforce customer/product isolation,
  least-privilege permissions, and zero arbitrary SQL/shell/filesystem/network access;
  sandbox test execution runs in an isolated subprocess with a scrubbed environment.
- **IV. Human-Governed Generation and Publication**: PASS (Pre-research & Post-design).
  Agentic reviewers complement—never replace—deterministic checks and explicit human
  approval bound to `(artifact_id, revision_number, package_digest, gate_id)`. Runtime
  support agents cannot trigger provisioning inline.
- **V. Untrusted Content and Defensive Agent Boundaries**: PASS (Pre-research & Post-design).
  Generated code, proposals, and test output are treated as untrusted data; prompt-injection
  markers are flagged by the Security Reviewer; runs enforce bounded iterations, timeouts,
  and execution budgets with fail-closed reviewer error handling.
- **VI. Traceability, Evaluation, and Reproducibility**: PASS (Pre-research & Post-design).
  Every run shares a single `trace_id`, records append-only redacted `AuditEvent` entries
  for every stage/revision/decision, and computes deterministic SHA-256 package digests.
- **VII. Incremental Delivery and Operational Simplicity**: PASS (Pre-research & Post-design).
  Implemented inside the existing modular monolith (`backend/app/`) for read-only pilot
  tools with zero external service sprawl before adding external LLM/container adapters.

## Project Structure

### Documentation (this feature)

```text
specs/002-multi-agent-tool-provisioning/
├── spec.md                                   # Feature specification
├── plan.md                                   # This implementation plan
├── research.md                               # Phase 0 architectural & technical decisions
├── data-model.md                             # Phase 1 entities, invariants, state machine
├── quickstart.md                             # Phase 1 validation & runnable scenario guide
├── checklists/
│   └── requirements.md                       # Spec quality validation checklist
├── contracts/
│   ├── artifact-revision.schema.json         # ArtifactRevision JSON Schema
│   ├── review-report.schema.json             # ReviewReport & ReviewFinding JSON Schema
│   └── provisioning-run.schema.json          # ProvisioningRun, Policy, Gate, Approval Schema
└── tasks.md                                  # Phase 2 output ($speckit-tasks — not created here)
```

### Source Code (repository root)

```text
agent-lab/
├── backend/
│   ├── app/
│   │   ├── agents/                           # NEW: Specialized AI agent roles & ports
│   │   │   ├── __init__.py
│   │   │   ├── ports.py                      # OrchestratorAgentPort, ToolGeneratorPort, ArtifactReviewerPort, SandboxRunnerPort
│   │   │   ├── orchestrator_agent.py         # AI Provisioning Orchestrator agent (routing, synthesis, escalation, summary)
│   │   │   ├── tool_generator.py             # Tool Generator agent (code + tests + revision loop from remediation brief)
│   │   │   ├── security_reviewer.py          # Security Reviewer agent (isolation, secrets, injection, bans)
│   │   │   ├── optimization_reviewer.py      # Optimization & Code Quality Reviewer agent
│   │   │   └── reviewer_registry.py          # Extensible registry for mandatory/optional reviewer roles
│   │   ├── orchestration/                    # NEW: Non-bypassable guardrail kernel, parallel gate & sandbox
│   │   │   ├── __init__.py
│   │   │   ├── models.py                     # ProvisioningRun, OrchestratorDecision, ReviewerPolicy, ArtifactRevision, ReviewReport, etc.
│   │   │   ├── guardrails.py                 # Hard policy/state-transition enforcer wrapping the AI Orchestrator Agent
│   │   │   ├── gate.py                       # Parallel review execution, fail-closed handling, priority consolidation
│   │   │   ├── sandbox.py                    # Isolated subprocess unittest runner with scrubbed env & timeout
│   │   │   └── provisioning_runner.py        # Audited execution harness driving OrchestratorAgentPort inside guardrails
│   │   ├── provisioning/                     # UPDATED: Backward-compatible deterministic checks & revision-bound approval
│   │   │   ├── deterministic_checks.py       # NEW: Contract, provenance, AST static safety & sandbox test checks
│   │   │   ├── artifacts.py                  # UPDATED: Digest-bound revision approval & summary export
│   │   │   ├── models.py                     # Existing 001 models (preserved for compatibility)
│   │   │   ├── proposal_builder.py           # Existing 001 proposal builder
│   │   │   ├── publisher.py                  # UPDATED: Verify passing gate + exact revision digest; keep CapabilityRegistry schema-valid and store full provenance on deployment/run record
│   │   │   ├── provenance.py                 # Existing 001 provenance hashing
│   │   │   ├── drift.py                      # Existing 001 drift detection
│   │   │   └── validation.py                 # Existing 001 proposal validation
│   │   ├── audit/                            # UPDATED: Shared recursive + inline-token redaction helper used by sandbox, gate, orchestrator & AuditSink
│   │   ├── capabilities/                     # Existing CapabilityRegistry & discovery (NO import of orchestration/agents)
│   │   ├── mcp/                              # Existing MockRuntime/Gateway (NO import of orchestration/agents)
│   │   ├── policies/                         # Existing deny-by-default PolicyEngine & RequestContext
│   │   └── services/                         # UPDATED: Audited multi-agent provisioning facade + runtime request queue
│   └── tests/
│       ├── fixtures/
│       │   └── provisioning_fixtures.py       # NEW: Synthetic proposals, graph & >=5 seeded recoverable/adversarial tool fixtures
│       ├── contract/
│       │   ├── test_provisioning_contracts.py # NEW: JSON Schema & invariant tests for 002 contracts
│       │   ├── test_publication.py            # Existing 001 publication contract tests
│       │   └── test_tool_proposal.py          # Existing 001 proposal contract tests
│       ├── unit/
│       │   ├── test_orchestrator_agent.py     # NEW: AI Orchestrator decisions, synthesis, early escalation & guardrail blocking of illegal actions
│       │   ├── test_deterministic_checks.py   # NEW: AST bans, secret detection, sandbox timeout/failure
│       │   ├── test_security_reviewer.py      # NEW: Security defects & prompt-injection resistance
│       │   ├── test_optimization_reviewer.py  # NEW: Blocking vs. advisory optimization/quality findings
│       │   ├── test_gate_consolidation.py     # NEW: Priority order, conflict detection, fail-closed crash/timeout
│       │   ├── test_tool_generator.py         # NEW: Generation, refusal on missing evidence, revision updates
│       │   ├── test_reviewer_extensibility.py # NEW: Registering custom reviewer roles without changing gate
│       │   └── test_provisioning_audit.py     # NEW: AuditSink chronological trace replay & secret redaction across reports/briefs/logs
│       └── integration/
│           ├── test_multi_agent_provisioning.py # NEW: Happy path, >=5 recoverable defect scenarios, max-iter escalation, human reject/approve, audit replay
│           ├── test_runtime_boundary.py         # NEW: Structural check that runtime modules never import orchestration/agents
│           └── test_runtime_invocation.py       # Existing 001 runtime invocation tests
├── contracts/
│   ├── artifact-revision.schema.json         # NEW: Runtime copy of ArtifactRevision schema
│   ├── review-report.schema.json             # NEW: Runtime copy of ReviewReport schema
│   └── provisioning-run.schema.json          # NEW: Runtime copy of ProvisioningRun schema
├── evals/
│   └── reports/
│       └── 002-multi-agent-tool-provisioning.md # NEW: Reproducible evaluation report for SC-001..SC-008
└── docs/
    └── architecture/
        ├── dynamic-tool-provisioning.md      # Already updated for multi-agent workflow
        └── security-boundaries.md            # Already updated for multi-agent boundaries
```

**Structure Decision**: Place all AI agent implementations and their `Protocol` ports
(`OrchestratorAgentPort`, `ToolGeneratorPort`, `ArtifactReviewerPort`, `SandboxRunnerPort`)
in `backend/app/agents/`, the thin non-bypassable guardrail kernel, parallel gate
consolidation, runner harness, and isolated subprocess sandbox in
`backend/app/orchestration/`, and deterministic static/contract checks in
`backend/app/provisioning/deterministic_checks.py`. This keeps the Orchestrator as a
first-class AI agent while ensuring no agent can weaken safety invariants, preserves 100%
backward compatibility with `001`, and enforces an explicit one-way dependency boundary so
`backend/app/mcp/` and `backend/app/capabilities/` never import control-plane orchestration
or agent code.

## Research Decisions

Detailed rationale and alternatives are recorded in [research.md](./research.md):

1. **AI Orchestrator Agent + non-bypassable Guardrail Kernel**: Make the Provisioning
   Orchestrator a genuine AI agent (`OrchestratorAgentPort`) for adaptive routing,
   multi-reviewer synthesis, early escalation, and executive summaries, wrapped by
   `guardrails.py` so loop caps, timeouts, mandatory checks, and human publication gates
   remain strictly enforced outside the model.
2. **Concurrent reviews on immutable `ArtifactRevision`**: Run deterministic validators,
   Security Reviewer, and Optimization Reviewer in parallel via `ThreadPoolExecutor` with
   per-step timeouts; convert any crash, timeout, or invalid report into a blocking failure.
3. **Dual-layer validation sharing `ReviewReport`**: Deterministic AST/contract/sandbox
   checks run independently and cannot be waived by any agentic reviewer.
4. **Isolated subprocess sandbox (`python -I -m unittest`)**: Never `import`/`exec` generated
   code in the orchestrator process; isolate behind `SandboxRunnerPort` for future Docker/CI
   sandboxes.
5. **Strict priority order**: `deterministic_safety > contract > security > testing >
   optimization > quality`, escalating unresolved conflicts or exhausted iterations.
6. **Digest-bound human approval**: `HumanApprovalDecision` binds to `(artifact_id,
   revision_number, package_digest, gate_id)` so stale approvals can never publish a newer
   revision.
7. **Structural runtime isolation**: Automated boundary test guarantees runtime modules
   never import `orchestration` or `agents`.

## Complexity Tracking

No constitution violations identified. Adding `backend/app/agents/` and
`backend/app/orchestration/` within the existing modular monolith aligns with Principle I
(library-first modules behind ports), Principle IV (separated reviewer/approver roles), and
Principle VII (modular monolith without premature microservices).

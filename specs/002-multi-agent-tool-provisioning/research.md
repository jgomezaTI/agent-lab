# Research: Multi-Agent Tool Provisioning & Review Pipeline

**Feature**: `002-multi-agent-tool-provisioning`
**Date**: 2026-12-01

## 1. AI Orchestrator Agent Wrapped by a Thin Guardrail Kernel

- **Decision**: Model the Provisioning Orchestrator as an **AI agent** behind `OrchestratorAgentPort` (`backend/app/agents/orchestrator_agent.py`), wrapped by a thin, non-bypassable execution harness (`backend/app/orchestration/provisioning_runner.py` + `guardrails.py`).
  - **What the AI Orchestrator Agent decides**: step-by-step planning (`OrchestratorDecision`), selecting optional extra reviewers beyond the mandatory baseline (e.g., compliance or documentation), synthesizing multi-reviewer findings into a coherent prioritized remediation brief for the Tool Generator, deciding whether to request another revision or escalate early on unresolvable blockers, and drafting the executive summary for the Human Approver.
  - **What the Guardrail Kernel enforces**: hard invariants from the Constitution that *no agent* (including the Orchestrator) may override — `max_iterations`, step/total timeouts, budget caps, mandatory deterministic checks + mandatory security/optimization reviewers, fail-closed rejection on invalid/hallucinated orchestrator actions, full re-validation on every new revision, and digest-bound human approval before publication.
  - **Offline/CI testability**: Ship a local reference `OrchestratorAgent` behind `OrchestratorAgentPort` (plus a clean LLM/LangGraph adapter seam) so the full pipeline runs deterministically in `unittest`/`pytest` without requiring external API keys, while allowing an LLM-backed Orchestrator Agent to be swapped in with zero changes to the guardrail kernel or publication gate.
- **Rationale**: Making the Orchestrator a genuine AI agent gives adaptive reasoning where judgment helps most (synthesizing conflicting feedback from Security and Optimization reviewers, choosing extra domain reviewers, deciding when to escalate early, and summarizing trade-offs for humans), while keeping the hard safety boundaries enforced outside the model in accordance with Constitution Principles IV and V.
- **Alternatives considered**:
  - *Purely deterministic hardcoded orchestrator*: Rejected because it cannot reason about multi-reviewer trade-offs, synthesize cohesive generator briefs, adaptively pick optional reviewers, or produce executive summaries for human approvers.
  - *Unconstrained AI orchestrator without external guardrails*: Rejected because an LLM orchestrator could skip security checks, loop infinitely, or be manipulated by prompt injection inside repository/tool code to auto-approve publication.

## 2. Parallel Review Execution and Fail-Closed Consolidation

- **Decision**: Execute independent review stages (deterministic checks, Security Reviewer, Optimization & Code Quality Reviewer, and any registered optional reviewers) concurrently on each immutable `ArtifactRevision` using bounded worker threads (`concurrent.futures.ThreadPoolExecutor`) with per-reviewer timeouts, then merge outputs in a pure `consolidate_gate_decision()` function.
- **Rationale**: Reviewers only read an immutable `ArtifactRevision` snapshot and return a `ReviewReport`, so concurrent execution reduces wall-clock latency without shared mutable state. Any raised exception, timeout, or schema-invalid `ReviewReport` is converted into a blocking `reviewer_failure` finding (`verdict = "rejected"`), enforcing deny-by-default semantics (FR-015).
- **Alternatives considered**:
  - *Sequential-only review execution*: Rejected as default because Security and Optimization reviews are independent on a given revision and parallel execution keeps feedback cycles fast while preserving deterministic ordering when sorting reports by reviewer role in the consolidated output.
  - *Best-effort / skip-on-error reviewers*: Rejected because skipping a crashed security reviewer violates Constitution Principle III (Least Privilege) and IV (Human-Governed Publication).

## 3. Dual-Layer Validation: Deterministic Controls + Specialized Agent Reviewers

- **Decision**: Separate validation into two mandatory layers that both produce the same `ReviewReport` contract:
  1. **Deterministic Validators** (`backend/app/provisioning/deterministic_checks.py`): JSON contract & provenance validation, Python AST static safety checks (blocking `eval`/`exec`, `subprocess`, `os.system`, arbitrary filesystem/network calls, raw SQL string interpolation, and hardcoded secret patterns), and isolated subprocess test execution with a clean temporary working directory, scrubbed environment variables, and strict timeout.
  2. **Specialized Agent Reviewers** (`backend/app/agents/security_reviewer.py`, `backend/app/agents/optimization_reviewer.py`): implement `ArtifactReviewerPort`, with deterministic rule-assisted local reference implementations for offline/CI execution and prompt/model adapter hooks for LLM-backed review.
- **Rationale**: Constitution Principle IV and V prohibit letting an LLM reviewer waive a deterministic safety check or trusting generated code as safe input. Having both deterministic validators and agent reviewers emit the exact same `ReviewReport` / `ReviewFinding` contract satisfies FR-009, FR-010, and FR-024 (easy registration of future reviewers like compliance or documentation).
- **Alternatives considered**:
  - *LLM-only code review*: Rejected because probabilistic review alone cannot guarantee 100% blocking of forbidden primitives or test execution failures (SC-001, SC-003).
  - *Static analysis only (no reviewer roles)*: Rejected because the goal is to model specialized review perspectives (security vs. optimization/quality), structured remediation feedback for the generator, and future LLM-backed reviewer reasoning.

## 4. Isolated Sandbox Execution for Generated Tool Tests

- **Decision**: Execute generated tool unit/contract tests inside a temporary directory (`tempfile.TemporaryDirectory`) via `subprocess.run([sys.executable, "-I", "-m", "unittest", ...], env=<minimal scrubbed env>, timeout=<step_timeout>)` with no access to repository secrets or host credentials, capturing stdout/stderr with size caps and secret redaction.
- **Rationale**: Never `import` or `exec` unreviewed generated code in the orchestrator's own Python process (preserving isolation and preventing side effects on in-memory registries/policies). Using Python's isolated mode (`-I`), minimal environment, and strict timeout provides a portable local sandbox that works on Linux/macOS/Windows without requiring Docker during unit testing, while leaving a `SandboxRunnerPort` interface ready for container/microVM sandboxes in CI/production.
- **Alternatives considered**:
  - *In-process `exec()` / `importlib`*: Rejected because generated code could mutate process state, inspect environment variables, or bypass policy objects.
  - *Mandatory Docker container per unit test*: Deferred behind `SandboxRunnerPort` for CI/production; requiring Docker locally would break zero-dependency local testing.

## 5. Priority Resolution Between Conflicting Review Findings

- **Decision**: Encode a strict category priority order in `ReviewerPolicy`: `deterministic_safety > contract > security > testing > optimization > quality`. When consolidating findings for a revision:
  - All `blocking` findings across all mandatory reviewers must be resolved before advancing to `review`.
  - Feedback sent to the Tool Generator explicitly tags security/contract constraints as non-negotiable so optimization changes cannot violate them.
  - If a finding recurs or oscillates across revisions (conflict detected) or the iteration cap (`max_iterations = 3`) is exhausted, the orchestrator stops cleanly, transitions to `validation_failed` with `escalation_required = True`, and preserves the full revision history for human inspection.
- **Rationale**: Directly satisfies FR-012, FR-013, FR-014, and SC-005 without brittle heuristics.
- **Alternatives considered**:
  - *Majority voting among agents*: Rejected because two non-security reviewers could outvote a security finding.

## 6. Revision-Bound Human Approval and Drift Safety

- **Decision**: Bind `HumanApprovalDecision` cryptographically to `(artifact_id, revision_number, package_digest, consolidated_gate_id)` and verify `is_approved()` against the active revision and passing gate before `Publisher.publish()` succeeds. Extend `ArtifactRevision` with provenance (`source_commit`, `graph_id`, `proposal_id`) so existing `detect_drift()` continues to flag stale published tools when source contracts change.
- **Rationale**: Prevents time-of-check/time-of-use (TOCTOU) approval mismatches where a human approves revision 1 while revision 2 is published, directly enforcing FR-017, FR-018, FR-019, and SC-003.
- **Alternatives considered**:
  - *Boolean `approved: true` on mutable artifact*: Rejected because post-approval edits or re-generations would silently inherit stale approval.

## 7. Control Plane vs. Runtime Plane Hard Isolation

- **Decision**: Keep all new orchestration, generator, reviewer, and sandbox modules strictly under `backend/app/orchestration/` and `backend/app/agents/`, with zero imports from `backend/app/mcp/` or `backend/app/capabilities/` into those packages. Add a dedicated contract/architecture test verifying that runtime discovery/invocation modules never import provisioning/orchestration modules and that missing capabilities only create a pending `CapabilityRequest` record.
- **Rationale**: Enforces Constitution Principle II & IV and FR-020 structurally, not just by convention.
- **Alternatives considered**:
  - *Documentation-only boundary*: Rejected because accidental imports easily erode runtime/control separation over time.

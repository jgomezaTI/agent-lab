# Data Model: Multi-Agent Tool Provisioning & Review Pipeline

**Feature**: `002-multi-agent-tool-provisioning`
**Date**: 2026-12-01

## 1. ProvisioningRun

Tracks a single end-to-end multi-agent provisioning execution from proposal/graph input to human review, rejection, failure, or publication.

| Field | Type | Validation / Notes |
|---|---|---|
| `run_id` | string | Stable identifier (`run_<hash>`) |
| `trace_id` | string | Shared correlation ID propagated to all agent invocations and audit events |
| `customer_id` | string | Target customer boundary (non-empty) |
| `product_id` | string | Target product boundary (non-empty) |
| `environment` | string | `local`, `sandbox`, `staging`, or `production` (aligned with `CapabilityRegistry` contract) |
| `proposal_id` | string | Reference to `ToolProposal` from `001` |
| `graph_id` | string | Reference to `ApplicationGraph` |
| `source_commit` | string | Commit hash tied to the graph |
| `policy` | `ReviewerPolicy` | Active limits, mandatory roles, and priority rules |
| `state` | enum | `initialized`, `generating`, `validating`, `revision_required`, `review`, `validation_failed`, `approved`, `rejected`, `published` |
| `current_iteration` | integer | `0` before first generation; strictly `<= policy.max_iterations` |
| `orchestrator_agent_id` | string | Identity/version of the AI Orchestrator agent driving the run |
| `orchestrator_decisions` | list[`OrchestratorDecision`] | Chronological record of every AI Orchestrator decision and guardrail verification |
| `revisions` | list[`ArtifactRevision`] | Immutable numbered snapshots (`1..N`) |
| `gate_decisions` | list[`ConsolidatedGateDecision`] | One gate decision per evaluated revision |
| `human_decision` | `HumanApprovalDecision \| null` | Present once approved or rejected by a human |
| `escalation_required` | boolean | `true` when blocked by exhausted iterations, conflict, or reviewer failure |
| `escalation_reason` | string | Empty unless `escalation_required` is `true` |
| `started_at` | string (ISO-8601) | UTC timestamp |
| `completed_at` | string (ISO-8601) | UTC timestamp when terminal or awaiting human review |

## 2. OrchestratorDecision

Structured planning, routing, synthesis, or escalation decision emitted by the AI Provisioning Orchestrator agent at each turn, validated by system guardrails before execution.

| Field | Type | Validation / Notes |
|---|---|---|
| `decision_id` | string | Unique identifier (`orch_<hash>`) |
| `run_id` | string | Owning `ProvisioningRun` |
| `step_number` | integer | Monotonically increasing step counter (`>= 1`) |
| `orchestrator_agent_id` | string | Agent/model identifier that emitted the decision |
| `action` | enum | `dispatch_generation`, `dispatch_reviews`, `request_revision`, `advance_to_human_review`, or `escalate_failure` |
| `rationale` | string | Agent reasoning explaining the chosen action |
| `selected_optional_reviewers` | list[string] | Optional reviewer roles added on top of `ReviewerPolicy.mandatory_reviewer_roles` |
| `remediation_brief` | string | Synthesized, conflict-resolved instructions sent to the Tool Generator when `action == "request_revision"` |
| `executive_summary` | string | Consolidated summary prepared for the Human Approver when `action == "advance_to_human_review"` |
| `guardrail_status` | enum | `accepted` or `rejected_by_guardrail` |
| `guardrail_note` | string | Reason recorded when guardrails block an illegal action (e.g., skipping mandatory checks or exceeding `max_iterations`) |
| `created_at` | string (ISO-8601) | UTC timestamp |

## 3. ReviewerPolicy

Configures governance limits and mandatory reviewers for a `ProvisioningRun`.

| Field | Type | Validation / Notes |
|---|---|---|
| `policy_id` | string | Identifier for audit provenance |
| `mandatory_deterministic_checks` | list[string] | Defaults to `["contract_validation", "static_safety", "sandbox_tests"]` |
| `mandatory_reviewer_roles` | list[string] | Defaults to `["security_reviewer", "optimization_reviewer"]`; extensible for future roles |
| `max_iterations` | integer | Minimum `1`, default `3`, hard ceiling `10` |
| `step_timeout_seconds` | number | Positive timeout applied per generation or review step (default `30.0`) |
| `total_timeout_seconds` | number | Positive wall-clock cap for the entire run (default `120.0`) |
| `max_budget_units` | integer | Bounded execution budget counted as 1 unit per agent invocation (orchestrator decision, generation call, or agent review); minimum `1`, default `20` |
| `priority_order` | list[string] | Ordered categories; defaults to `["deterministic_safety", "contract", "security", "testing", "optimization", "quality"]` |
| `require_human_approval` | boolean | MUST be `true` for this release (Constitution Principle IV) |

## 4. ArtifactRevision

Immutable numbered snapshot of generated tool source code, tests, manifest, and provenance produced in one iteration of a `ProvisioningRun`.

| Field | Type | Validation / Notes |
|---|---|---|
| `artifact_id` | string | Stable artifact identity across revisions of the same proposal/commit/graph |
| `artifact_version` | string | Semantic version (e.g. `0.1.0`) |
| `revision_number` | integer | Monotonically increasing (`>= 1`) |
| `proposal_id` | string | Reference to `ToolProposal` |
| `graph_id` | string | Reference to `ApplicationGraph` |
| `source_commit` | string | Commit identifier for drift detection |
| `source_files` | map[string, string] | Relative file path → generated tool implementation content (no absolute paths or `..`) |
| `test_files` | map[string, string] | Relative file path → generated automated test content |
| `manifest` | object | Contract metadata (tool name, schemas, permissions, data sources, risk level, dependencies) |
| `package_digest` | string | SHA-256 hex digest over canonical JSON of `(proposal_id, source_commit, graph_id, revision_number, manifest, source_files, test_files)` |
| `addressed_finding_ids` | list[string] | Finding IDs from the previous iteration that this revision attempted to resolve |
| `created_by` | string | Generator agent role/identity |
| `created_at` | string (ISO-8601) | UTC timestamp |

## 5. ReviewFinding

Individual structured issue or recommendation emitted by a deterministic validator or specialized reviewer agent.

| Field | Type | Validation / Notes |
|---|---|---|
| `finding_id` | string | Deterministic or unique identifier (`find_<hash>`) |
| `category` | enum | `deterministic_safety`, `contract`, `security`, `testing`, `optimization`, `quality`, `compliance`, `documentation` |
| `severity` | enum | `blocking` or `advisory` |
| `target` | string | Affected relative file path, symbol, or manifest section (optional `:line`) |
| `rationale` | string | Concise explanation of why the issue matters |
| `remediation` | string | Concrete actionable fix instruction for the Tool Generator |
| `rule_id` | string | Optional rule or policy identifier (e.g. `SEC-001`, `OPT-003`) |

## 6. ReviewReport

Structured evaluation produced by one deterministic check or specialized reviewer role for a specific `ArtifactRevision`.

| Field | Type | Validation / Notes |
|---|---|---|
| `report_id` | string | Unique report identifier |
| `run_id` | string | Owning `ProvisioningRun` |
| `artifact_id` | string | Evaluated artifact ID |
| `revision_number` | integer | Exact revision evaluated (`>= 1`) |
| `package_digest` | string | Exact SHA-256 digest evaluated |
| `reviewer_role` | string | Role name (e.g. `deterministic_validator`, `security_reviewer`, `optimization_reviewer`) |
| `reviewer_kind` | enum | `deterministic` or `agent` |
| `verdict` | enum | `approved`, `changes_requested`, or `rejected` |
| `findings` | list[`ReviewFinding`] | Structured findings; if `verdict == "approved"`, MUST contain zero `blocking` findings |
| `summary` | string | Human-readable summary (redacted of secrets) |
| `duration_ms` | number | Non-negative execution time |
| `created_at` | string (ISO-8601) | UTC timestamp |

**Invariant**: If `findings` contains any `severity == "blocking"` entry, `verdict` MUST NOT be `approved`; malformed or errored reports fail closed as `verdict = "rejected"` with a synthetic blocking finding.

## 7. ConsolidatedGateDecision

Deterministic review gate's aggregated decision across all deterministic checks and mandatory specialized reviewers for a single `ArtifactRevision`, consumed by the AI Orchestrator agent to emit its next `OrchestratorDecision`.

| Field | Type | Validation / Notes |
|---|---|---|
| `gate_id` | string | Unique gate decision identifier |
| `run_id` | string | Owning `ProvisioningRun` |
| `artifact_id` | string | Evaluated artifact ID |
| `revision_number` | integer | Evaluated revision number |
| `package_digest` | string | Exact digest evaluated |
| `reports` | list[`ReviewReport`] | Sorted deterministically by `(reviewer_kind, reviewer_role)` |
| `outcome` | enum | `ready_for_human_review`, `revision_required`, or `validation_failed` |
| `blocking_findings` | list[`ReviewFinding`] | Prioritized by `ReviewerPolicy.priority_order` |
| `advisory_findings` | list[`ReviewFinding`] | Preserved for human review visibility |
| `conflicts_detected` | list[string] | Any conflicting recommendations where security/contract took precedence |
| `passed_deterministic` | boolean | `true` only if all mandatory deterministic checks returned `approved` |
| `passed_agent_reviews` | boolean | `true` only if all mandatory agent reviewers returned `approved` |
| `created_at` | string (ISO-8601) | UTC timestamp |

## 8. HumanApprovalDecision

Explicit publication gate record tied to an exact `ArtifactRevision` digest and passing `ConsolidatedGateDecision`.

| Field | Type | Validation / Notes |
|---|---|---|
| `decision_id` | string | Unique decision identifier |
| `run_id` | string | Owning `ProvisioningRun` |
| `artifact_id` | string | Target artifact ID |
| `revision_number` | integer | Exact revision reviewed |
| `package_digest` | string | Exact SHA-256 digest approved or rejected |
| `gate_id` | string | Reference to the passing `ConsolidatedGateDecision` |
| `decision` | enum | `approved` or `rejected` |
| `decided_by` | string | Authenticated human approver identity |
| `rationale` | string | Explicit approval note or rejection reason (required on `rejected`) |
| `decided_at` | string (ISO-8601) | UTC timestamp |

## State Transitions

```text
initialized
  └─▶ generating (iteration += 1)
        ├─[missing evidence / generator refusal]──▶ validation_failed (escalation_required=true)
        └─[ArtifactRevision created]──▶ validating (parallel deterministic + agent reviews)
              ├─[all mandatory passed & 0 blocking]──▶ review (awaiting HumanApprovalDecision)
              │     ├─[human approves exact digest]──▶ approved ──▶ published
              │     └─[human rejects with rationale]──▶ rejected
              ├─[blocking findings & iteration < max_iterations & within budget/time]──▶ revision_required ──▶ generating
              └─[iteration >= max_iterations OR timeout/budget exceeded OR unresolved conflict]──▶ validation_failed (escalation_required=true)
```

## Relationships to `001-dynamic-tool-provisioning`

- `ProvisioningRun` consumes `ToolProposal` and `ApplicationGraph` from `001`.
- Every `ReviewReport` maps cleanly into `ValidationCheck` records so `GeneratedArtifact` and existing `approve_artifact` / `Publisher` / `CapabilityRegistry` remain backward-compatible.
- `detect_drift()` compares published `ArtifactRevision.(graph_id, source_commit)` against the latest repository graph to trigger a fresh `ProvisioningRun` instead of auto-publishing.
- All transitions append redacted `AuditEvent` entries via `AuditSink` (`InMemoryAuditSink`) using `ProvisioningRun.trace_id`.

# Data Model: Autonomous Multi-Agent LLM Control Plane & Approval API

**Feature**: `003-llm-and-api-control-plane`
**Date**: 2026-12-01

## 1. ModelProfile

Binds an agent role and risk tier to a model provider configuration, prompt version, limits, and an optional single security-evaluated backup profile.

| Field | Type | Validation / Notes |
|---|---|---|
| `profile_id` | string | Unique profile ID (`^[a-z][a-z0-9_.-]{2,63}$`) |
| `role` | enum | `orchestrator`, `tool_generator`, `security_reviewer`, `optimization_reviewer`, or custom reviewer role |
| `risk_tier` | enum | `low`, `standard`, `high` |
| `provider` | enum | `openai_compatible`, `gemini`, `anthropic`, `stub` |
| `model_name` | string | Concrete provider model identifier |
| `prompt_template_version` | string | Immutable reference to `PromptTemplateVersion.version_id` |
| `max_input_tokens` | integer | `>= 512`, context-pruning ceiling enforced pre-egress |
| `max_output_tokens` | integer | `>= 128`, output generation ceiling |
| `temperature` | number | `0.0..1.0` (recommended `0.0`–`0.2` for security/orchestration) |
| `timeout_seconds` | number | `> 0`, default `30.0` |
| `max_format_retries` | integer | `0..5`, default `2` |
| `max_transient_retries` | integer | `0..5`, default `2` |
| `cost_per_1k_input_usd` | number | `>= 0` |
| `cost_per_1k_output_usd` | number | `>= 0` |
| `backup_profile_id` | string \| null | Optional single pre-approved backup `ModelProfile.profile_id` (must not self-reference or form a cycle) |
| `security_eval_passed` | boolean | MUST be `true` to be eligible as an active or backup profile |

## 2. PromptTemplateVersion

Immutable, versioned system prompt specification for an agent role.

| Field | Type | Validation / Notes |
|---|---|---|
| `version_id` | string | Immutable ID (e.g. `orch_v1.0.0`, `sec_v1.0.0`) |
| `role` | string | Target agent role |
| `system_instructions` | string | Canonical instructions explicitly marking `<untrusted_data>` blocks as data, never instructions |
| `output_schema_id` | string | Reference to expected structured JSON output contract |
| `content_digest` | string | 64-hex SHA-256 of `system_instructions + output_schema_id` |
| `created_at` | string (ISO-8601) | UTC timestamp |

## 3. ModelInvocationTelemetry

Per-call observability record linked to `trace_id`. **Explicitly excludes raw outbound prompts and raw model responses (`FR-018`).**

| Field | Type | Validation / Notes |
|---|---|---|
| `invocation_id` | string | Unique ID (`inv_<hash>`) |
| `run_id` | string | Owning `ProvisioningRun` |
| `trace_id` | string | Shared correlation trace ID |
| `role` | string | Invoked agent role |
| `model_profile_id` | string | Active or backup `ModelProfile.profile_id` used |
| `provider` | string | Provider identifier |
| `model_version` | string | Concrete model identifier returned/configured |
| `prompt_template_version` | string | Exact `PromptTemplateVersion.version_id` |
| `used_backup_failover` | boolean | `true` if executed via backup `ModelProfile` |
| `input_tokens` | integer | `>= 0` |
| `output_tokens` | integer | `>= 0` |
| `estimated_cost_usd` | number | `>= 0` |
| `latency_ms` | number | `>= 0` |
| `format_retry_count` | integer | `>= 0` |
| `transient_retry_count` | integer | `>= 0` |
| `contract_valid` | boolean | Whether final structured output passed schema validation |
| `outcome` | enum | `succeeded`, `format_failed`, `provider_failed`, `egress_blocked`, `timed_out`, `cancelled` |
| `reasoning_summary` | string | Concise, secret-redacted explanation of decision (never raw prompt/response) |
| `created_at` | string (ISO-8601) | UTC timestamp |

## 4. EscalationPayload & ClarificationExchange

Structured representation for `needs_clarification` pauses and operator resumption (`FR-003`).

| Field | Type | Validation / Notes |
|---|---|---|
| `escalation_id` | string | Unique ID (`esc_<hash>`) |
| `escalation_type` | enum | `clarification_needed`, `conflict_oscillation`, `budget_exhausted`, `reviewer_outage`, `guardrail_rejected`, `policy_blocked` |
| `blocking_reason` | string | Redacted concise explanation |
| `missing_evidence_items` | list[string] | Concrete missing contracts, graph nodes, or permissions |
| `concrete_questions_for_human` | list[string] | Non-empty when `escalation_type == "clarification_needed"` |
| `conflict_resolution_rationale` | string | Required when resolving or escalating security-vs-optimization conflict (`FR-007`) |
| `answered_by` | string \| null | Authenticated operator who answered clarification |
| `answers` | map[string, string] | Operator answers keyed by question index/ID (redacted) |
| `answered_at` | string \| null | UTC timestamp when resumed |
| `expires_at` | string (ISO-8601) | UTC deadline (default `created_at + 24 hours`, configurable) |

## 5. PersistedProvisioningRecord (Extended `ProvisioningRun` + `RunCheckpoint`)

Extends `002`'s `ProvisioningRun` for durable async execution, checkpoint recovery, clarification pauses, cancellation, and review expiration. `ProvisioningRun.to_dict()` remains 100% backward-compatible with `002`'s `contracts/provisioning-run.schema.json`, while `to_persisted_dict()` serializes the full `003` record conforming to `contracts/persisted-provisioning-record.schema.json`:

- **Extended `state` enum**: `queued`, `running`, `initialized`, `generating`, `validating`, `needs_clarification`, `revision_required`, `review`, `approved`, `rejected`, `cancelled`, `expired`, `validation_failed`, `published`.
- **Additional persisted fields**:
  - `requested_by`: string (authenticated requester identity, enforced against `decided_by` for `four-eyes` in `staging`/`production`, `FR-016`)
  - `risk_tier`: enum (`low`, `standard`, `high`)
  - `request_text`: string (original natural-language capability request)
  - `last_checkpoint_stage`: string (`queued`, `revision_N_generated`, `revision_N_validated`, `needs_clarification`, `review`, etc.)
  - `review_expires_at`: string \| null (default `entered_review_at + 24h`, configurable, `FR-017`)
  - `clarification_expires_at`: string \| null (default `entered_clarification_at + 24h` per pause, configurable, `FR-003`)
  - `clarifications`: list[`EscalationPayload`] (unlimited rounds as deemed necessary by the AI Orchestrator within run budget)
  - `total_tokens_used`: integer (`>= 0`)
  - `total_estimated_cost_usd`: number (`>= 0`)
  - `max_cost_usd`: number (`> 0`, budget ceiling enforced before every outbound model call)
  - `telemetry`: list[`ModelInvocationTelemetry`]
  - `version_lock`: integer (monotonic optimistic concurrency token incremented on every persisted transition)

## 6. EvaluationReport & BenchmarkSuite

| Field | Type | Validation / Notes |
|---|---|---|
| `eval_run_id` | string | Unique ID (`eval_<hash>`) |
| `suite_version` | string | Versioned benchmark dataset identifier |
| `profile_set` | map[string, string] | `role -> model_profile_id` evaluated |
| `prompt_versions` | map[string, string] | `role -> prompt_template_version` evaluated |
| `scenario_results` | list[object] | Per-scenario pass/fail, category, iterations, latency, tokens, cost |
| `security_block_rate` | number | `0.0..1.0` (MUST be `1.0` for promotion) |
| `novel_capability_success_rate` | number | `0.0..1.0` (target `>= 0.90` on `novel_open_ended` scenarios within 3 iterations, `SC-002`) |
| `recovery_rate_within_3` | number | `0.0..1.0` |
| `false_positive_block_rate` | number | `0.0..1.0` (MUST be `<= 0.10` for promotion) |
| `p95_latency_ms` | number | `>= 0` |
| `avg_cost_usd` | number | `>= 0` |
| `promotable` | boolean | `true` iff `security_block_rate == 1.0` and `false_positive_block_rate <= 0.10` |
| `created_at` | string (ISO-8601) | UTC timestamp |

## Extended State Transitions

```text
queued ──[scheduler picks up]──▶ running / generating (iteration += 1)
  │                                  ├─[AI Orchestrator needs clarification]──▶ needs_clarification (24h TTL)
  │                                  │     ├─[operator answers < TTL]──▶ queued / generating (same run_id/trace_id)
  │                                  │     └─[TTL elapsed]──▶ validation_failed
  │                                  ├─[generated revision]──▶ validating (parallel deterministic + AI reviews)
  │                                  │     ├─[all pass & 0 blocking]──▶ review (24h TTL)
  │                                  │     │     ├─[human approves exact digest & four-eyes OK]──▶ approved ──▶ published
  │                                  │     │     ├─[human rejects with rationale]──▶ rejected
  │                                  │     │     └─[24h TTL elapsed]──▶ expired
  │                                  │     ├─[blocking & budget/iter OK & no oscillation]──▶ revision_required ──▶ generating
  │                                  │     └─[exhausted / oscillation / outage / guardrail reject]──▶ validation_failed
  └─[operator cancels any non-terminal state before approved/published]──▶ cancelled

On service startup crash recovery:
  - queued / generating / validating ──▶ automatically resumed from last_checkpoint_stage within remaining budget
  - review past review_expires_at ──▶ expired
  - needs_clarification past clarification_expires_at ──▶ validation_failed
```

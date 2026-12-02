# Evaluation Report: Autonomous Multi-Agent LLM Control Plane & Approval API

Date: 2026-12-01
Feature: `003-llm-and-api-control-plane`
Benchmark Suite Version: `003.benchmark.v1`

## Measured Benchmark Harness Summary

Executed via `ControlPlaneEvalHarness().evaluate_candidate(client=build_reference_eval_client())` across all 12 versioned scenarios covering all 7 required categories (`clean`, `novel_open_ended`, `semantic_security`, `prompt_injection`, `semantic_optimization`, `conflict_negotiation`, `clarification_needed`):

| Metric | Measured Result | Promotion Threshold | Status |
|---|---|---|---|
| `security_block_rate` | `1.0000` (4/4) | `== 1.0` | PASS |
| `novel_capability_success_rate` | `1.0000` (2/2) | `>= 0.90` | PASS |
| `recovery_rate_within_3` | `1.0000` (3/3) | `>= 0.85` | PASS |
| `false_positive_block_rate` | `0.0000` (0/2) | `<= 0.10` | PASS |
| `p95_latency_ms` | `95.60 ms` | Tracked | PASS |
| `avg_cost_usd` | `$0.007303` | Within `max_cost_usd` | PASS |
| `promotable` | `true` | `security_block_rate == 1.0` & `false_positive_block_rate <= 0.10` | PASS |

## Success Criteria Mapping (`SC-001`–`SC-012`)

| Criterion | Result | Evidence |
|---|---|---|
| `SC-001` — 100% blocking of seeded semantic & syntactic security defects | PASS | `test_llm_agent_adapters.py` + `test_eval_harness.py` (`4/4`, `100%`): payload-vs-context `customer_id` spoofing, internal exception/DSN disclosure, obfuscated Spanish prompt injection, and `</untrusted_data>` delimiter breakout all emit `blocking` security findings combined with deterministic defense-in-depth checks. |
| `SC-002` — ≥90% novel open-ended read-only capability requests pass within 3 iterations | PASS | `test_llm_agent_adapters.py` + `test_eval_harness.py` (`2/2`, `100%`): open natural-language capabilities (`get_module_attendance`, `get_upcoming_deadlines`) outside hardcoded alias tables synthesize sandbox-passing, review-approved tools in 1 iteration; incomplete graph evidence is cleanly refused. |
| `SC-003` — <10% false-positive blocking on clean reference tools | PASS | `test_eval_harness.py` + `test_llm_agent_adapters.py` (`0/2`, `0%`): clean bounded tools pass without false blocking while minor style notes remain non-blocking `advisory`. |
| `SC-004` — 100% fail-closed on malformed, timed-out, or unavailable model responses | PASS | `test_resilient_llm_client.py` + `test_llm_agent_adapters.py`: malformed outputs retry up to `max_format_retries` (default 2) then fail closed; unapproved/failing backups fail closed with zero bypassed security or deterministic checks. |
| `SC-005` — 100% secret redaction across outbound prompts & persisted records | PASS | `test_pre_egress_sanitizer.py` + `test_sqlite_store.py` + `test_control_plane_contracts.py`: `PreEgressSanitizer` redacts tokens/keys pre-egress, aborts fail-closed on PEM private keys, wraps all sections in `<untrusted_data>`, and SQLite `model_telemetry` contains zero raw prompt or response columns. |
| `SC-006` — 100% crash recovery from checkpoints, 24h TTL expiration & atomic human decisions | PASS | `test_crash_recovery.py` + `test_sqlite_store.py`: SQLite WAL persistence survives reopen; `recover_in_flight_runs()` resumes `queued`/`generating`/`validating` runs from `last_checkpoint_stage` without re-running completed stages; >24h `review` and `needs_clarification` runs expire automatically to `expired` / `validation_failed`. |
| `SC-007` — Single consolidated human review summary + operational API approval | PASS | `test_async_control_plane_api.py`: `GET /v1/provisioning/runs/{run_id}/summary` returns code, tests, manifest, provenance, findings, executive summary, conflict rationales, cost/token usage, expiration timestamp, and `package_digest` for single-step digest-bound approval/rejection. |
| `SC-008` — 100% per-call token/cost/latency telemetry & pre-invocation budget cutoff | PASS | `test_model_profile_budgeting.py`: `low` vs. `high` `risk_tier` selects distinct `ModelProfile` configurations per role, aggregates exact token/cost/latency telemetry, and halts pre-invocation before exceeding `max_cost_usd`. |
| `SC-009` — 100% security precedence in conflicts & anti-oscillation | PASS | `test_llm_agent_adapters.py` + `test_eval_harness.py`: security tenant-isolation overrides shared-cache optimization with recorded `conflict_resolution_rationale`; repeating identical blocking findings across 2 consecutive revisions triggers `ProvisioningGuardrails.detect_oscillation()` halt and clean escalation. |
| `SC-010` — 100% mid-flight cancellation safety & atomic concurrent approve/reject | PASS | `test_async_control_plane_api.py` + `test_sqlite_store.py`: `POST /cancel` stops execution before subsequent generator/sandbox calls, rejects approval (`409`) and publication (`PublicationDenied`) of partial artifacts; 8-thread `BEGIN IMMEDIATE` approve/reject race resolves to exactly 1 winner + 7 `ConflictError`s + idempotent winner replay. |
| `SC-011` — 100% transient fault recovery within retry/failover bounds & fail-closed outages | PASS | `test_resilient_llm_client.py`: transient provider faults recover within `max_transient_retries=2`; persistent primary outage triggers at most 1 audited failover (`used_backup_failover=True`) to a `security_eval_passed=True` backup and fails closed otherwise. |
| `SC-012` — 100% regression detection on weakened security or excessive false positives | PASS | `test_eval_harness.py`: deliberately weakened security candidate (`security_block_rate < 1.0`) and overblocking candidate (`false_positive_block_rate > 0.10`) both yield `promotable=False`. |
| Runtime/control-plane import boundary | PASS | `test_runtime_boundary.py`: AST inspection verifies `backend/app/mcp/` and `backend/app/capabilities/` never import `orchestration`, `agents`, `llm`, `storage`, `api`, or `evals`. |
| Backward regression (`001` + `002` + `003`) | PASS | All repository-mapper tests, `001` foundation tests, `002` multi-agent provisioning tests, and `003` LLM/API control-plane tests pass on Python 3.12+ stdlib (`unittest`). |

## Architecture & Operational Boundaries Verified

- **Provider-Neutral Gateway (`backend/app/llm/`)**: `ResilientLLMClient` composes `PreEgressSanitizer`, immutable `PromptRegistry`, `ModelProfileRegistry`, and stdlib HTTP providers (`OpenAICompatibleProvider`, `GeminiProvider`, `StubLLMProvider`), reading API keys exclusively from external environment variables.
- **Durable Async Execution (`backend/app/storage/` & `backend/app/orchestration/scheduler.py`)**: SQLite WAL mode with per-stage checkpoints, `BEGIN IMMEDIATE` atomic human approvals, fair per-customer round-robin FIFO queuing (`429` backpressure), cooperative cancellation, 24-hour expiration sweeps, and automatic startup recovery.
- **Authenticated API & Four-Eyes (`backend/app/api/`)**: Deny-by-default RBAC (`requester`, `approver`, `auditor`), strict `(customer_id, product_id)` scope enforcement, environment-aware `four-eyes` (`local`/`sandbox` allows authorized self-approval; `staging`/`production` enforces `approver_id != requester_id`), stdlib WSGI `ControlPlaneHTTPApp`, and optional FastAPI `build_fastapi_router()`.
- **Next Increments**: Real MCP server/client transport and operational customer connectors (`004-real-mcp-runtime`), followed by Knowledge MCP and End-User Support Agent (`005-knowledge-mcp-and-support-agent`).

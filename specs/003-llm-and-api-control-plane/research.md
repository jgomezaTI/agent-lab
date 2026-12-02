# Research: Autonomous Multi-Agent LLM Control Plane & Approval API

**Feature**: `003-llm-and-api-control-plane`
**Date**: 2026-12-01

## 1. Provider-Neutral LLM Adapter Layer & Structured Output Enforcement

- **Decision**: Implement a provider-neutral LLM gateway under `backend/app/llm/` (`LLMProviderPort`, `ResilientLLMClient`, `PreEgressSanitizer`, `PromptRegistry`) with:
  1. Built-in HTTP JSON provider adapters using Python standard library `urllib.request` for OpenAI-compatible (`/v1/chat/completions`) and Gemini (`generateContent`) REST endpoints (reading API keys exclusively from external environment/secret references, never source code or logs), plus optional SDK adapters behind `LLMProviderPort`.
  2. A deterministic `StubLLMProvider` / replayable fixture provider for zero-network CI and offline unit/integration testing.
  3. Strict JSON schema extraction and validation on every response, with bounded format-repair retries (default max `2`), bounded transient HTTP/rate-limit retries with exponential backoff (default max `2`), and at most **1 audited failover** to a single pre-approved, security-evaluated backup `ModelProfile` — failing closed if the backup also fails.
- **Rationale**: Satisfies `FR-001`, `FR-007`, `FR-009`, `FR-010`, and `SC-004`/`SC-011` without locking AgentLab to one vendor SDK or breaking the project's zero-mandatory-dependency testability.
- **Alternatives considered**:
  - *Direct vendor SDK calls inside each agent*: Rejected because it couples domain agents to one vendor, duplicates retry/redaction/telemetry logic, and breaks offline testing.
  - *Unstructured free-text LLM outputs parsed with brittle regexes*: Rejected because guardrails and contracts require validated JSON envelopes (`OrchestratorDecision`, `ReviewReport`, generated files/tests).

## 2. Pre-Egress Sanitization, Context-Budget Pruning & Zero Raw Prompt Storage

- **Decision**: Run `PreEgressSanitizer` before every outbound model invocation:
  1. Redact sensitive keys and inline token patterns (`redact_text`/`redact_value`), aborting fail-closed (`EgressBlockedError`) if a high-risk unredactable credential marker (e.g., PEM private key block) is detected.
  2. Wrap all untrusted repository/code/proposal/test data inside explicit `<untrusted_data role="...">...</untrusted_data>` delimiters so system prompts treat external payloads strictly as data (`FR-012`).
  3. Enforce each role's `max_input_tokens` context ceiling via deterministic token estimation + priority pruning (keeping proposal contract and active findings verbatim, truncating oversized context with explicit truncation markers).
  4. Never persist full raw outbound prompts or raw model responses (`FR-018`): store only structured contract outputs, `prompt_template_version`, `model_profile_id`, redacted `reasoning_summary`, and usage telemetry.
- **Rationale**: Directly enforces `FR-011`, `FR-012`, `FR-018`, `SC-005`, and Constitution Principles V & VI while protecting customer proprietary source code.
- **Alternatives considered**:
  - *Storing full redacted prompts in the database*: Rejected per explicit clarification (minimizes proprietary code exposure and storage growth).

## 3. Durable Persistence, Per-Stage Checkpoints & Atomic Single-Winner Decisions

- **Decision**: Define `ProvisioningStorePort` (`backend/app/storage/ports.py`) and implement `SqliteProvisioningStore` (`backend/app/storage/sqlite_store.py`) using Python 3.12+ stdlib `sqlite3` in WAL mode (`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`), with PostgreSQL kept as a drop-in adapter behind the exact same port.
  - Persist `ProvisioningRun`, per-stage checkpoints (`last_completed_stage`, `pending_remediation_brief`, `clarification_history`, `budget_units_used`, `review_expires_at`, `clarification_expires_at`), immutable `ArtifactRevision`, `OrchestratorDecision`, `ReviewReport`, `ConsolidatedGateDecision`, `HumanApprovalDecision`, `ModelInvocationTelemetry`, and append-only `AuditEvent` records.
  - Enforce atomic single-winner human approval/rejection via `BEGIN IMMEDIATE` transaction checking `(state == 'review', latest_digest == expected_digest, now < review_expires_at, human_decision IS NULL)` with idempotency on identical `(actor, decision, digest)` submissions (`FR-017`).
- **Rationale**: Gives genuine crash-safe durability across process restarts, true atomic concurrency control, and zero external DB setup for local dev/CI while matching the future PostgreSQL repository contract.
- **Alternatives considered**:
  - *JSON flat files on disk*: Rejected because concurrent approve/reject races and multi-run queries cannot be made cleanly atomic without full locking semantics.
  - *Requiring live PostgreSQL for unit tests*: Rejected for `003` foundation because it violates Principle VII (operational simplicity) when `ProvisioningStorePort` cleanly isolates SQLite vs. PostgreSQL.

## 4. Asynchronous Fair Per-Customer Scheduler & Automatic Startup Crash Recovery

- **Decision**: Implement `AsyncProvisioningCoordinator` (`backend/app/orchestration/scheduler.py`) managing:
  1. Fair round-robin per-customer FIFO queuing with configurable `max_active_per_customer` (default `2`), `max_global_workers` (default `4`), and `max_queue_depth_per_customer` (default `20`), immediately returning `(run_id, state='queued'|'running')`.
  2. Cooperative in-flight cancellation (`cancel_run`) using per-run `threading.Event` checked before every model/sandbox step, transitioning cleanly to `cancelled` without publishing partial artifacts (`FR-015`).
  3. Startup recovery (`recover_in_flight_runs()`): scans durable store on boot, transitions overdue `review` runs (>24h default) to `expired` and overdue `needs_clarification` runs (>24h default) to `validation_failed`, and automatically re-enqueues interrupted `queued`/`generating`/`validating` runs from their last persisted checkpoint within remaining budget without re-running already-completed stages (`FR-013`).
- **Rationale**: Satisfies all four async/durability/clarification decisions (`FR-003`, `FR-013`, `FR-014`, `FR-015`, `SC-006`, `SC-010`) with clean, deterministic threading primitives.
- **Alternatives considered**:
  - *External Celery/Redis broker required upfront*: Deferred behind `RunSchedulerPort`; unnecessary operational weight for the single-node control plane slice.

## 5. Operational Control-Plane API, RBAC & Environment-Aware Four-Eyes

- **Decision**: Implement transport-independent `ControlPlaneService` (`backend/app/api/service.py`) plus a thin HTTP adapter (`backend/app/api/http_app.py` with stdlib WSGI/HTTP support and optional FastAPI router mount in `backend/app/api/fastapi_router.py`).
  - Endpoints: `POST /v1/provisioning/runs`, `GET /v1/provisioning/runs`, `GET /v1/provisioning/runs/{run_id}`, `GET /v1/provisioning/runs/{run_id}/summary`, `POST /v1/provisioning/runs/{run_id}/clarifications`, `POST /v1/provisioning/runs/{run_id}/cancel`, `POST /v1/provisioning/runs/{run_id}/approve`, `POST /v1/provisioning/runs/{run_id}/reject`, `GET /v1/provisioning/runs/{run_id}/audit`.
  - Enforce deny-by-default RBAC (`requester`, `approver`, `auditor`) scoped by `(customer_id, product_id)` and environment-aware separation of duties (`local`/`sandbox`: authorized approver may self-approve; `staging`/`production`: `approver_id != requester_id` mandatory, `FR-016`).
- **Rationale**: Keeps business logic, auth, and four-eyes enforcement 100% testable in pure Python without requiring FastAPI installed, while exposing a clean OpenAPI 3.1 contract and drop-in FastAPI mount.
- **Alternatives considered**:
  - *Putting auth/approval logic directly inside FastAPI route handlers*: Rejected because it violates Principle I (library-first, transport-neutral domain logic).

## 6. Reproducible Regression Evaluation & Promotion Gate

- **Decision**: Build `ControlPlaneEvalHarness` (`backend/app/evals/harness.py`) running versioned benchmark suites (`clean`, `semantic_security`, `prompt_injection`, `semantic_optimization`, `conflict_negotiation`, `clarification_needed`) against candidate `ModelProfile` + `PromptTemplateVersion` sets, emitting `EvaluationReport` JSON (`evals/reports/`) and enforcing hard promotion thresholds: `security_block_rate == 1.0` AND `false_positive_block_rate <= 0.10` (`FR-019`, `FR-020`, `SC-012`).
- **Rationale**: Prevents silent security regressions or cost explosions whenever prompts or models are upgraded.
- **Alternatives considered**:
  - *Ad-hoc manual prompt testing*: Rejected because it violates Constitution Principle VI (reproducible evaluation).

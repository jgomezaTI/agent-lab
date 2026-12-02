# Quickstart: Autonomous Multi-Agent LLM Control Plane & Approval API

This guide validates the LLM-backed multi-agent control plane, durable SQLite checkpoint
persistence, asynchronous fair per-customer scheduler, authenticated approval API, and
regression evaluation harness locally without requiring live cloud credentials (and shows
how to enable a live provider via environment variables).

## Prerequisites

- Python 3.12 or newer.
- A checkout of this repository with `001` and `002` tests passing.

## 1. Run offline LLM control-plane & API test suites

```bash
PYTHONPATH=packages/repository-mapper/src:. \
python3 -m unittest discover -s backend/tests -v
```

Expected outcome: all `001`, `002`, and `003` contract, unit, security, concurrency, crash
recovery, and API tests pass offline using `StubLLMProvider` with zero leaked secrets.

## 2. Validate pre-egress redaction, retries & backup failover

Exercise `ResilientLLMClient` with simulated provider responses:
1. Verify secrets inside repository context are redacted pre-egress and PEM private keys
   abort fail-closed before any outbound HTTP request.
2. Verify truncated/invalid JSON triggers up to 2 bounded format-repair retries, and
   persistent failure fails closed.
3. Verify transient provider 429/503 faults retry up to 2 times and trigger at most 1
   audited failover to a security-evaluated backup `ModelProfile` when configured.
4. Confirm persisted `ModelInvocationTelemetry` records `prompt_template_version` and
   redacted `reasoning_summary`, and never stores raw outbound prompts or raw responses.

## 3. Validate async queuing, clarification pause/resume, crash recovery & 24h TTL

1. Submit a provisioning run via `ControlPlaneService` / HTTP endpoint `POST /v1/provisioning/runs`:
   confirm immediate `202` response with `run_id` and `queued`/`running` state.
2. Verify an ambiguous request pauses in `needs_clarification` with structured questions;
   submit answers via `POST /v1/provisioning/runs/{run_id}/clarifications` and confirm the
   same `run_id`/`trace_id` resumes to `review`.
3. Simulate a service restart by instantiating a new `SqliteProvisioningStore` +
   `AsyncProvisioningCoordinator` against the same SQLite DB file: confirm `review` and
   `needs_clarification` runs survive intact, interrupted `queued`/`generating`/`validating`
   runs automatically resume from their last checkpoint within remaining budget, and runs
   older than 24 hours transition to `expired` / `validation_failed`.
4. Verify `local`/`sandbox` permits authorized self-approval while `staging`/`production`
   rejects self-approval (`four-eyes` enforced) and concurrent approve/reject races resolve
   atomically to a single winner.

## 4. Run the regression evaluation harness

Run the versioned benchmark suite (`clean`, `semantic_security`, `prompt_injection`,
`semantic_optimization`, `conflict_negotiation`, `clarification_needed`) via
`ControlPlaneEvalHarness`:

- Confirm `promotable=true` only when `security_block_rate == 1.0` and
  `false_positive_block_rate <= 0.10`.
- Confirm a deliberately weakened security prompt candidate is flagged `promotable=false`.

## 5. Optional: Connect a live LLM provider locally

Set provider credentials exclusively via environment variables (never in source files or git):

- `AGENTLAB_LLM_PROVIDER=openai_compatible` or `gemini`
- `AGENTLAB_LLM_API_KEY=<runtime env secret>`
- `AGENTLAB_LLM_BASE_URL=<optional endpoint>`

## Expected boundary

This quickstart validates the complete LLM control plane, durable persistence, and human
approval API. Real MCP runtime execution and customer operational connectors follow in
`004-real-mcp-runtime`, and Knowledge MCP + Support Agent follow in
`005-knowledge-mcp-and-support-agent`.

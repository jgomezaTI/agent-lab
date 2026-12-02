# Quickstart: Multi-Agent Tool Provisioning & Review Pipeline

This guide describes how to validate the multi-agent tool provisioning, security review,
optimization review, bounded correction loop, and governed publication workflow locally
without external model APIs, customer credentials, or production runtimes.

## Prerequisites

- Python 3.12 or newer.
- A checkout of this repository with `001-dynamic-tool-provisioning` intact.

## 1. Verify existing foundation tests

Run the repository mapper and backend foundation test suites before validating `002`:

```bash
PYTHONPATH=packages/repository-mapper/src:. \
python3 -m unittest discover -s packages/repository-mapper/tests -v

PYTHONPATH=packages/repository-mapper/src:. \
python3 -m unittest discover -s backend/tests -v
```

Expected outcome: all foundation tests pass with zero external dependencies.

## 2. Validate multi-agent JSON contracts

Validate fixture payloads for `ArtifactRevision`, `ReviewReport`, and `ProvisioningRun`
against the schemas under `specs/002-multi-agent-tool-provisioning/contracts/` (and their
runtime copies in `contracts/` once implemented):

- `artifact-revision.schema.json`
- `review-report.schema.json`
- `provisioning-run.schema.json`

Expected outcome: malformed verdicts, missing provenance fields, or approved reports
containing `blocking` findings are rejected.

## 3. Run the happy-path multi-agent provisioning scenario

Execute the integration scenario for a read-only pilot capability (`get_course_grades`):

1. Start a `ProvisioningRun` from the scoped sample application graph and tool proposal.
2. Confirm the Tool Generator produces revision `1` with implementation code, tests, and a
   SHA-256 `package_digest`.
3. Confirm deterministic checks (`contract_validation`, `static_safety`, `sandbox_tests`),
   `security_reviewer`, and `optimization_reviewer` run concurrently and emit structured
   `ReviewReport` artifacts.
4. Confirm the run transitions to `review` and blocks publication until an explicit
   `HumanApprovalDecision` bound to `(artifact_id, revision_number, package_digest)` is
   recorded.
5. Record human approval, publish to the mock capability registry/runtime, and verify that
   only an authorized caller for the matching `(customer_id, product_id, environment)` can
   discover and invoke the tool.

## 4. Validate security blocking and bounded revision loop

Run the adversarial and defect-recovery test scenarios:

1. **Seeded security defect** (e.g., raw SQL interpolation, `subprocess` call, missing
   `customer_id` isolation, or embedded secret): verify the deterministic safety check and
   `security_reviewer` emit `blocking` findings and block progression to `review`.
2. **Recoverable defect within iteration cap**: start with a revision containing a blocking
   optimization or security finding, verify the orchestrator routes structured feedback to
   the generator, re-runs *all* checks on revision `2`, and advances to `review` once clean.
3. **Exhausted iteration cap / unresolved conflict**: verify that when blocking findings
   persist after `max_iterations` (default `3`), the run terminates cleanly in
   `validation_failed` with `escalation_required = true` and zero unbounded looping.
4. **Fail-closed reviewer or orchestrator failure / illegal action**: simulate a reviewer
   exception/timeout or an AI Orchestrator attempting to advance to human review while a
   mandatory deterministic/security check failed, and verify system guardrails block it
   (`rejected_by_guardrail`) and prevent approval and publication.

## 5. Verify audit trail and runtime isolation

1. Inspect the `AuditSink` (`InMemoryAuditSink`) entries for the run's `trace_id`: verify every step (run start,
   revisions, deterministic checks, agent reviews, revision transitions, human decision,
   and publication) is present in chronological order with secret values redacted.
2. Verify the runtime boundary test confirms `backend/app/mcp/` and
   `backend/app/capabilities/` do not import `backend/app/orchestration/` or
   `backend/app/agents/`, and that missing runtime capabilities only register a pending
   request without invoking code generation.

## Expected boundary

This quickstart validates the full multi-agent control plane using isolated local
subprocess test execution and deterministic/pluggable reviewer implementations. Connecting
external LLM providers, containerized CI sandboxes, remote MCP SDK transports, and
enterprise identity remains behind explicit ports for subsequent increments.

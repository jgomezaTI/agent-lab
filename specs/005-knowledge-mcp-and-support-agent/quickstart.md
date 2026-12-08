# Quickstart & Validation Guide: Knowledge MCP & Autonomous Support Agent (`005`)

**Feature**: `005-knowledge-mcp-and-support-agent`  
**Prerequisites**: Python 3.12+ (`.venv` active, zero third-party runtime dependencies required).

## 1. Run Full Offline Verification Suite

```bash
.venv/bin/pytest -q
```

Targeted `005` verification suites:

```bash
# Boundary & contract schemas
.venv/bin/pytest backend/tests/integration/test_runtime_boundary.py backend/tests/contract/test_knowledge_and_support_contracts.py -v

# Knowledge ingestion, PDF/Markdown parsing, hybrid FTS5+vector search & quarantine
.venv/bin/pytest backend/tests/unit/test_knowledge_ingestion_and_retrieval.py -v

# Citation verifier, role-based access, shared-thread isolation & assisted dry-run/confirm
.venv/bin/pytest backend/tests/unit/test_support_agent_and_assisted_ops.py -v

# Security: cross-tenant/classification filtering, retired-doc exclusion, prompt injection in manuals
.venv/bin/pytest backend/tests/security/test_knowledge_and_support_security.py -v

# End-to-end Knowledge MCP + Operational MCP (004) + Support Agent + Slack Events + Assisted Ops
.venv/bin/pytest backend/tests/integration/test_support_platform_e2e.py -v

# Adversarial & quality evaluation suite (SC-001..SC-012)
.venv/bin/pytest backend/tests/evals/test_support_eval_suite.py -v
```

## 2. End-to-End Pilot Validation Flow

1. **Ingest & Publish Manuals**: Ingest a Markdown manual and a PDF manual (`v1.0.0`, `v2.0.0`) with `public`, `internal`, and `confidential` sections; confirm corrupt/empty PDFs land in `failed_unreadable` (`requires_ocr=true`), adversarial manuals land in `quarantined_suspicious`, and retiring `v1.0.0` excludes it immediately from search.
2. **Verify Knowledge MCP Server-Side Filtering**: Call `POST /mcp` (`tools/call` `search_product_knowledge`) as `end_user` vs `customer_admin` vs `operator` and cross-tenant tokens — verify `0` fragments above role ceiling or across tenants/versions.
3. **Autonomous Support Agent Reasoning**:
   - Procedural question → queries Knowledge MCP, returns grounded answer with verified citations.
   - Hybrid question (*"Am I at risk of failing based on current rules and my grades?"*) → combines Knowledge MCP + `004` Operational MCP (`get_student_grades`), cites both.
   - Ambiguous question → returns `clarification_needed`.
   - Unsupported question → returns `insufficient_evidence` (0 fabricated citations).
   - Outage simulation (Knowledge MCP or `004` down) → returns `degraded_source_unavailable` naming the unreachable source.
4. **Assisted Operation Preview & Confirmation**:
   - `end_user` attempt → rejected (`403`).
   - `customer_admin` submits valid+invalid batch → dry-run `OperationPreview` (`preview_id`, `preview_digest`, `expected_state_fingerprint`).
   - Different actor confirms → rejected (`403`).
   - Underlying record changes before confirm → aborted (`409 stale_state_conflict`).
   - Valid same-actor confirm → executed once; duplicate confirm returns idempotent `OperationReceipt`.
5. **Shared Thread Isolation & Audit**: Send `customer_admin` and `end_user` messages into the same `(channel_id, thread_id)` via `POST /v1/support/channels/slack/events` — verify `0%` permission/data leakage across participants and full redacted `trace_id` audit via `GET /v1/support/audit/{trace_id}`.

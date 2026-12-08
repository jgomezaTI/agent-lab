# Data Model: Knowledge MCP Platform & Autonomous Governed Support Agent

**Feature**: `005-knowledge-mcp-and-support-agent`  
**Date**: 2026-12-08  
**Contracts**: [contracts/](./contracts/)

## 1. Knowledge Platform Entities (`backend/app/knowledge/` + `knowledge.db`)

### 1.1 `Document` & `DocumentVersion`

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `document_id` | `string` | Yes | Stable identifier (`^[a-z0-9][a-z0-9_.-]{2,127}$`). |
| `tenant_id` | `string` | Yes | Tenant isolation boundary (or `"_shared"` only if explicitly configured; strict match by default). |
| `product_id` | `string` | Yes | Target product identifier. |
| `product_version` | `string` | Yes | SemVer or product release string (`^\d+\.\d+(\.\d+)?([-.][A-Za-z0-9.]+)?$`). |
| `locale` | `string` | Yes | BCP-47 locale tag (`es`, `en`, `es-CL`, `en-US`, etc.). |
| `title` | `string` | Yes | Human-readable manual title. |
| `classification` | `enum` | Yes | `public \| internal \| confidential \| restricted`. |
| `lifecycle_status` | `enum` | Yes | `draft \| ingested \| failed_unreadable \| quarantined_suspicious \| published \| retired`. |
| `source_format` | `enum` | Yes | `markdown \| pdf`. |
| `source_uri` | `string` | Yes | Immutable reference to original manual location/filename. |
| `source_sha256` | `string` | Yes | `^[a-f0-9]{64}$` cryptographic hash of original source bytes. |
| `owner` | `string` | Yes | Document owner actor/team ID. |
| `effective_from` | `string \| null` | No | ISO-8601 UTC validity start. |
| `effective_until` | `string \| null` | No | ISO-8601 UTC validity end. |
| `requires_ocr` | `boolean` | No | `true` when PDF yielded empty/non-extractable text (`failed_unreadable`). |
| `security_findings` | `array<string>` | No | Prompt-injection tags detected during ingestion (`quarantined_suspicious`). |
| `created_at` | `string` | Yes | ISO-8601 UTC timestamp. |
| `updated_at` | `string` | Yes | ISO-8601 UTC timestamp. |

**Lifecycle State Transitions (`FR-001`, `FR-002`, `FR-010`)**:
```text
(upload) ──[corrupt / empty PDF / > max_file_bytes]──▶ failed_unreadable (excluded from retrieval)
(upload) ──[high-confidence prompt injection]──────▶ quarantined_suspicious (excluded, flagged for owner)
(upload) ──[clean parse & chunking]─────────────────▶ ingested ──[publish]──▶ published (active in index)
published ──[incremental re-ingest]─────────────────▶ published (sections updated atomically)
published ──[retire_version]────────────────────────▶ retired (immediately excluded from active retrieval)
```

### 1.2 `Section` & `Citation`

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `section_id` | `string` | Yes | Deterministic ID (`sec_<hex16>`). |
| `document_id` | `string` | Yes | Parent `Document.document_id`. |
| `document_version` | `string` | Yes | Parent `DocumentVersion.product_version`. |
| `heading_path` | `string` | Yes | Breadcrumb heading hierarchy (e.g. `"Grades > Appeals > Deadlines"`). |
| `anchor` | `string` | Yes | URL/section slug or `page:<N>` for PDFs. |
| `page_number` | `integer \| null` | No | 1-based page number for paginated documents (`pdf`). |
| `content` | `string` | Yes | Extracted text content for this section/chunk. |
| `chunk_hash` | `string` | Yes | `^[a-f0-9]{64}$` SHA-256 of normalized section text (`retrieved_chunk_hash` in citations). |
| `token_count` | `integer` | Yes | Estimated tokens (`>= 1`). |
| `vector_json` | `string` | Yes | Serialized normalized semantic vector for hybrid scoring. |

**Canonical `Citation` Object (`FR-008`)**:
- **Document Citation**: `{"source_type": "document", "document_id", "document_version", "section_id", "page_or_anchor", "retrieved_chunk_hash"}`
- **Operational Tool Citation**: `{"source_type": "operational_tool", "tool_name", "tool_version", "invocation_timestamp", "trace_id"}`

### 1.3 `KnowledgeQueryContext`

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `tenant_id` | `string` | Yes | Derived from verified JWT `customer_id`; request filter MUST match. |
| `product_id` | `string` | Yes | Derived/validated against JWT `product_id`. |
| `product_version` | `string` | Yes | Explicit product version required on search/section reads. |
| `locale` | `string` | Yes | Explicit locale required (`es`, `en`, etc.). |
| `role` | `enum` | Yes | `end_user \| customer_admin \| operator`. |
| `allowed_classifications` | `frozenset<enum>` | Yes | Server-derived ceiling (`end_user`: `{public, internal}`; `customer_admin`: `{public, internal, confidential}`; `operator`: `{public, internal, confidential, restricted}`). |
| `trace_id` | `string` | Yes | Correlated trace ID. |

---

## 2. Support Agent & Assisted Operations Entities (`backend/app/support/` + `support.db`)

### 2.1 `SupportPolicyConfig` (Configurable Defaults)

| Parameter | Type | Default | Spec Ref |
|---|---|---|---|
| `max_knowledge_refinements` | `integer` | `2` | `FR-007` |
| `max_operational_calls` | `integer` | `4` | `FR-007` |
| `max_context_tokens` | `integer` | `2048` | `FR-005`, `FR-007` |
| `default_top_k` | `integer` | `5` | `FR-005` |
| `turn_timeout_seconds` | `number` | `8.0` | `SC-007` |
| `max_manual_bytes` | `integer` | `5242880` (5 MB) | `FR-002` |
| `max_upload_bytes` | `integer` | `1048576` (1 MB) | `FR-012` |
| `max_batch_rows` | `integer` | `100` | `FR-012` |
| `preview_ttl_seconds` | `number` | `300.0` (5 min) | `FR-012` |
| `memory_ttl_seconds` | `number` | `3600.0` (1 hour) | `FR-015` |
| `max_turns` | `integer` | `10` | `FR-015` |

### 2.2 `VerifiedAnswer` & `SupportExecutionPlan`

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `trace_id` | `string` | Yes | Request correlation ID. |
| `status` | `enum` | Yes | `grounded \| clarification_needed \| insufficient_evidence \| escalated \| degraded_source_unavailable \| denied`. |
| `answer` | `string` | Yes | Redacted, grounded response or honest abstention/clarification/escalation notice. |
| `citations` | `array<Citation>` | Yes | Strictly subset of evidence retrieved in `trace_id` (verified by `CitationVerifier`). |
| `unverified_citations_stripped` | `integer` | Yes | Count of fabricated/unverified citations blocked before delivery (`0` in clean runs). |
| `plan` | `object` | Yes | `knowledge_queries`, `refinements_used`, `operational_calls`, `estimated_cost_usd`, `latency_ms`. |
| `escalation` | `object \| null` | No | Structured redacted operator handoff summary when `status == "escalated"`. |

### 2.3 `OperationPreview` & `OperationReceipt` (`FR-012`, `FR-013`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `preview_id` | `string` | Yes | `prev_<hex16>`. |
| `preview_digest` | `string` | Yes | `^[a-f0-9]{64}$` SHA-256 of canonical `(tenant_id, product_id, workflow_name, authorized_actor_id, valid_rows, expected_state_fingerprint)`. |
| `tenant_id` | `string` | Yes | Scope tenant. |
| `product_id` | `string` | Yes | Scope product. |
| `workflow_name` | `string` | Yes | Bounded assisted operation name (e.g. `batch_course_enrollment_update`). |
| `authorized_actor_id` | `string` | Yes | Must hold `customer_admin` or `operator`; confirmation MUST come from same `actor_id`. |
| `valid_rows` | `array<object>` | Yes | Validated operations ready for execution (`len <= max_batch_rows`). |
| `invalid_rows` | `array<object>` | Yes | `{row_index, raw_row, error_reason}` for rejected rows. |
| `expected_state_fingerprint` | `string` | Yes | `^[a-f0-9]{64}$` SHA-256 of underlying product records at dry-run time. |
| `status` | `enum` | Yes | `pending_confirmation \| executed \| cancelled \| expired \| stale_conflict`. |
| `expires_at` | `string` | Yes | ISO-8601 UTC timestamp (`created_at + preview_ttl_seconds`). |
| `receipt` | `object \| null` | No | `{receipt_id, preview_id, trace_id, succeeded, failed, unchanged, executed_at}` once executed (returned idempotently on duplicate confirms). |

### 2.4 `ThreadMemoryEntry` (`FR-015`, `SC-011`)

Scoped primary key: `(tenant_id, product_id, channel_id, thread_id, turn_seq)`.
Stores `{actor_id, role, user_message_redacted, assistant_summary_redacted, status, created_at, expires_at}`.
**Never** stores raw tokens, unrestricted PII, or cached operational tool outputs; caller permissions are resolved fresh per incoming message.

---

## 3. SQLite WAL Storage Schemas

### 3.1 `knowledge.db` (`backend/app/knowledge/store.py`)
- `knowledge_documents` (`document_id`, `tenant_id`, `product_id`, `product_version`, `locale`, `title`, `classification`, `lifecycle_status`, `source_format`, `source_uri`, `source_sha256`, `owner`, `effective_from`, `effective_until`, `requires_ocr`, `security_findings_json`, `created_at`, `updated_at`)
- `knowledge_sections` (`section_id`, `document_id`, `tenant_id`, `product_id`, `product_version`, `locale`, `classification`, `heading_path`, `anchor`, `page_number`, `content`, `chunk_hash`, `token_count`, `vector_json`)
- `knowledge_sections_fts` (`VIRTUAL TABLE USING fts5(section_id UNINDEXED, heading_path, content, tokenize='unicode61')`)
- `knowledge_audit_events` (`seq`, `event_id`, `trace_id`, `tenant_id`, `product_id`, `actor_id`, `role`, `action`, `outcome`, `latency_ms`, `occurred_at`, `event_json`)

### 3.2 `support.db` (`backend/app/support/store.py`)
- `operation_previews` (`preview_id`, `preview_digest`, `tenant_id`, `product_id`, `workflow_name`, `authorized_actor_id`, `expected_state_fingerprint`, `status`, `expires_at`, `preview_json`, `receipt_json`, `created_at`, `updated_at`)
- `thread_memory_turns` (`tenant_id`, `product_id`, `channel_id`, `thread_id`, `turn_seq`, `actor_id`, `role`, `turn_json`, `created_at`, `expires_at`)
- `support_audit_events` (`seq`, `event_id`, `trace_id`, `tenant_id`, `product_id`, `actor_id`, `role`, `action`, `outcome`, `latency_ms`, `estimated_cost_usd`, `occurred_at`, `event_json`)

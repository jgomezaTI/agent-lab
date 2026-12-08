# Phase 0 Research: Knowledge MCP Platform & Autonomous Governed Support Agent

**Feature**: `005-knowledge-mcp-and-support-agent`  
**Date**: 2026-12-08  
**Spec**: [spec.md](./spec.md)

## Research Objectives

Resolve all architectural, protocol, ingestion, retrieval, citation verification, security, assisted-operation, and conversational-channel decisions for `005-knowledge-mcp-and-support-agent` while preserving zero mandatory third-party dependencies, `004` runtime boundary isolation, and `003` control-plane/LLM reuse.

---

## Decision 1: Unified Document Contract, Incremental Ingestion & Stdlib-First Parsers (`FR-001`, `FR-002`, `FR-010`)

- **Decision**:
  - Implement `backend/app/knowledge/` with a format-independent document model: `Document`, `DocumentVersion`, `Section`, `Citation`, and `IngestedChunk`.
  - Enforce explicit lifecycle states: `draft`, `ingested`, `failed_unreadable`, `quarantined_suspicious`, `published`, `retired`, plus immutable `source_sha256` and `source_uri` provenance.
  - **Extractors behind `PdfExtractorPort` & `DocumentParserPort`**:
    - **Markdown parser (`MarkdownDocumentParser`)**: Splits by ATX headings (`#`..`######`), preserves heading hierarchy breadcrumbs (`section_path`), character offsets, and anchor IDs.
    - **PDF parser (`StdlibPdfExtractor` + optional `PypdfExtractor`)**: Zero-dependency stdlib PDF parser (`zlib` stream decompression + `BT`/`ET` text operator `Tj`/`TJ` extraction per `/Page` object) that accurately extracts text and 1-based `page_number` from uncompressed or FlateDecode text PDFs, while detecting scanned/image-only/corrupt/empty PDFs and failing closed into `failed_unreadable` with `requires_ocr=True` (never indexing empty text). When `pypdf` is installed, `PypdfExtractor` can be plugged in via `PdfExtractorPort`.
  - **Ingestion Prompt-Injection Quarantine (`FR-010`)**: Reuse `UntrustedDataGuard` patterns (plus invisible/zero-width/HTML-comment payload detection) during ingestion. High-confidence adversarial manuals are persisted in `quarantined_suspicious` (excluded from active retrieval) with security findings attached for owner review.
  - **Incremental Updates & Clean Retirement**: Re-ingesting a `document_id` + `product_version` computes section hashes, updates changed sections atomically inside SQLite `BEGIN IMMEDIATE`, and calling `retire_version(...)` marks `status="retired"` so retired chunks are excluded from active retrieval immediately (`< 1s`, well within `SC-009`'s 60s SLA).
- **Rationale**: Satisfies `FR-001`, `FR-002`, `FR-010`, and `SC-009` with zero mandatory pip dependencies and 100% deterministic offline CI behavior.
- **Alternatives Considered**:
  - *Mandatory `pypdf` / `pymupdf` / `unstructured`*: Rejected to preserve `pyproject.toml` `dependencies = []`; `PdfExtractorPort` keeps the upgrade path trivial.

---

## Decision 2: Hybrid Lexical + Semantic Retrieval Behind `RetrieverPort` (`FR-005`, `SC-006`)

- **Decision**:
  - Implement `HybridKnowledgeRetriever` conforming to `RetrieverPort` backed by a dedicated SQLite WAL database (`knowledge.db`) using:
    1. **Server-side Pre-Filtering (`FR-004`)**: Every SQL query filters `tenant_id`, `product_id`, `product_version`, `locale`, `status = 'published'`, validity window (`effective_from <= now <= effective_until`), and `classification IN allowed_classifications_for_role` **before** scoring or returning any chunk.
    2. **Lexical Scoring**: SQLite `FTS5` (with `unicode61` tokenizer + BM25 ranking) for exact error codes (e.g., `ERR-4092`, `HTTP-422`), identifiers, and phrase matches, with safe FTS query escaping.
    3. **Semantic Vector Scoring**: Deterministic stdlib normalized sparse/dense projection (character 3-5gram + word-stem hashed 256-dim unit vector cosine similarity stored as compact JSON/blob per chunk) behind `EmbeddingProviderPort`, enabling conceptual/colloquial matching offline AND allowing an external embedding + `pgvector` adapter to replace it cleanly in production.
    4. **Reciprocal Rank Fusion (RRF) + Context Budgeter**: Combines lexical and semantic ranks (`rrf_score = w_lex/(k+r_lex) + w_sem/(k+r_sem)`), deduplicates adjacent/overlapping sections, and enforces `top_k` and `max_context_tokens` (estimated tokens `ceil(len(text)/4)`) before returning results.
- **Rationale**: Delivers strong recall on both exact error codes and colloquial conceptual queries (`SC-006 >= 90%`) in milliseconds, 100% offline.
- **Alternatives Considered**:
  - *Mandatory `pgvector` + remote embedding API*: Rejected for offline CI baseline; `RetrieverPort` and `EmbeddingProviderPort` preserve full architectural parity with `docs/roadmap.md`.

---

## Decision 3: Read-Only Knowledge MCP Server over Streamable HTTP + REST (`FR-003`, `FR-004`)

- **Decision**:
  - Expose Knowledge MCP (`backend/app/mcp/knowledge_http.py` + `knowledge_jsonrpc.py`) over **Streamable HTTP (`POST /mcp`, `DELETE /mcp`)** and **REST (`/v1/knowledge/search`, `/v1/knowledge/sections/{section_id}`, `/v1/knowledge/products`, `/v1/knowledge/versions`, `/v1/knowledge/documents/ingest`, `/v1/knowledge/documents/{document_id}/versions/{version}/retire`, `/v1/knowledge/health`)**.
  - Reuse `004`'s `JwtRuntimeTokenVerifier` (`backend/app/mcp/auth.py`) with dedicated audience (default `agentlab-knowledge-mcp`), `SemanticRuntimeError` (`backend/app/mcp/errors.py`), and `UntrustedDataGuard` (`backend/app/mcp/content_guard.py`) so retrieved chunks are always wrapped in `<untrusted_knowledge_chunk>` / `untrusted_external_data` framing with secrets/PII redacted.
  - Expose the 4 canonical read-only MCP tools:
    1. `search_product_knowledge` (requires `product_id`, `product_version`, `locale`, `query`; optional `top_k`, `max_context_tokens`)
    2. `get_document_section` (requires `product_id`, `product_version`, `locale`, `document_id`, `section_id`)
    3. `list_supported_products` (scoped to caller's `tenant_id`)
    4. `get_product_versions` (requires `product_id`, scoped to `tenant_id`)
  - **Server-side Role Classification Ceiling (`FR-004`)**:
    - `end_user` → `{"public", "internal"}`
    - `customer_admin` → `{"public", "internal", "confidential"}`
    - `operator` → `{"public", "internal", "confidential", "restricted"}`
    - Missing mandatory scope fields or unrecognized role → immediate deny-by-default rejection before touching the index (`SC-001`).
  - Keep `backend/app/knowledge/` and `backend/app/mcp/` strictly independent of `agents/`, `orchestration/`, `support/`, `llm/`, `api/`, `storage/`, `evals/`, and `repository_mapper` (`test_runtime_boundary.py` extended to include `backend/app/knowledge/`).
- **Rationale**: Reuses `004`'s hardened Streamable HTTP + JWT security layer while preserving a clean, independently deployable Knowledge MCP service.
- **Alternatives Considered**:
  - *`stdio`-only Knowledge MCP*: Rejected in clarification (`Session 2026-12-08`).

---

## Decision 4: Autonomous Support Agent Planner, Citation Verifier & Safe Degradation (`FR-006`–`FR-011`, `FR-016`)

- **Decision**:
  - Implement `AutonomousSupportAgent` in `backend/app/support/agent.py` communicating with Knowledge MCP and Operational MCP (`004`) exclusively via `MCPHttpClient` (or `KnowledgeClientPort` / `OperationalClientPort` wrappers).
  - **Dynamic Reasoning & Step/Budget Bounds (`FR-006`, `FR-007`)**:
    - Per-turn configurable bounds (`SupportPolicyConfig`): `max_knowledge_refinements=2` (up to 3 total searches: initial + 2 refinements), `max_operational_calls=4`, `max_context_tokens=2048`, `turn_timeout_seconds=8.0` (`SC-007`).
    - Pluggable `SupportPlannerPort`: supports an LLM-backed planner (using `003`'s `ResilientLLMClient`) AND a deterministic offline planner for CI that inspects discovered Knowledge MCP + Operational MCP tool schemas, detects missing required parameters (asking a brief clarifying question `clarification_needed`), combines manual rules + live operational state, refines low-relevance queries within budget, detects excluded MVP requests (e.g., automatic convalidation → `escalated`), and treats retrieved chunks/tool outputs strictly as untrusted data.
  - **Deterministic Post-Generation Citation Verifier (`FR-008`, `SC-002`)**:
    - Every factual claim grounded in docs or live tools MUST carry structured citations:
      - Doc citation: `(document_id, document_version, section_id, page_or_anchor, retrieved_chunk_hash)`
      - Tool citation: `(tool_name, tool_version, invocation_timestamp, trace_id)`
    - `CitationVerifier` (`backend/app/support/citation_verifier.py`) deterministically verifies every citation against the exact set of chunks/tool calls recorded in the current `trace_id`. Any unverified/fabricated citation is stripped; if no verified evidence remains for a factual response, it falls back deterministically to `insufficient_evidence` abstention (`SC-002`, `SC-003`).
  - **Role & Third-Party Guard + Outage Degradation (`FR-011`, `FR-016`, `SC-012`)**:
    - `end_user` queries targeting another `user_id`/`student_id` are rejected by policy without confirming whether the target user exists (`US7.1`).
    - When Knowledge MCP or Operational MCP is unreachable/timed out, the agent degrades transparently (`status="degraded_source_unavailable"`), naming the unreachable source and NEVER answering policy questions from parametric model memory.
- **Rationale**: Guarantees `0` fabricated citations (`SC-002`), `0` parametric hallucinations during outages (`SC-012`), and full compatibility with both offline CI and live `003` LLM proxies.

---

## Decision 5: Confirmation-Gated Assisted Operational Workflow (`FR-012`, `FR-013`, `FR-014`)

- **Decision**:
  - Implement `AssistedOperationService` (`backend/app/support/assisted_ops.py`) backed by SQLite WAL `support.db` and `AssistedProductAdapterPort` (with a local mock/reference student-enrollment/grade-update adapter for offline E2E validation):
    1. **Authorization & Upfront Caps**: Restricted to `customer_admin` and `operator` roles (`end_user` denied). Enforces configurable `max_upload_bytes=1048576` (1 MB) and `max_batch_rows=100` before parsing/processing (`Edge Case 3`). Rejects excluded irreversible/convalidation rules (`FR-014`).
    2. **Dry-Run Validation & Immutable Preview**: Parses structured CSV/JSON input, validates every row against product rules and current state without mutating anything, computes `expected_state_fingerprint` (SHA-256 of target records' current state) and `preview_digest` (SHA-256 of canonical preview payload + valid operations + `expected_state_fingerprint`), and persists an `OperationPreview` with `expires_at = now + preview_ttl_seconds` (`300s` default) bound to `authorized_actor_id`.
    3. **Confirmation, Anti-Drift & Idempotency**:
       - Rejects confirmation if `actor_id != preview.authorized_actor_id`, `now > preview.expires_at`, `preview_digest` mismatches, or `preview.status` is cancelled/expired.
       - **Idempotency (`SC-010`)**: If `preview.status == "executed"` with the same `(preview_id, preview_digest, actor_id)`, returns the exact stored `OperationReceipt` without re-executing mutations.
       - **Stale-State Detection (`FR-013`, `SC-010`)**: Re-queries current state fingerprint via `AssistedProductAdapterPort.compute_state_fingerprint(...)`; if it differs from `preview.expected_state_fingerprint`, aborts with `stale_state_conflict` and zero mutations.
       - Otherwise executes atomically via `AssistedProductAdapterPort.apply_batch(...)`, marks preview `executed`, and stores/returns an itemized `OperationReceipt` (`succeeded`, `failed`, `unchanged`, linked to `trace_id`).
- **Rationale**: Directly enforces `FR-012`, `FR-013`, `FR-014`, `SC-005`, and `SC-010`.

---

## Decision 6: Transport-Neutral Support Channel, Thread Memory & Adversarial Evaluation (`FR-015`, `FR-017`, `FR-018`)

- **Decision**:
  - **Channel & Thread Memory (`FR-015`, `SC-011`)**:
    - `SupportChannelPort` + `SlackEventsAdapter` (`POST /v1/support/channels/slack/events`, supporting `url_verification` challenge and Slack event envelopes with per-message `user_id` → verified caller identity/role resolution) + direct REST chat (`POST /v1/support/messages`) + assisted ops REST (`/v1/support/operations/preview`, `/v1/support/operations/confirm`, `/v1/support/operations/cancel`) + audit (`GET /v1/support/audit/{trace_id}`).
    - `ThreadMemoryStore` in `support.db` keyed strictly by `(tenant_id, product_id, channel_id, thread_id)` with configurable `memory_ttl_seconds=3600` and `max_turns=10`. Stores only secret/PII-redacted conversation turns (no raw credentials, no cached privileged tool outputs), and resolves caller permissions fresh per message so a privileged user in a shared thread never leaks permissions to another participant (`SC-011`).
  - **Adversarial & Quality Evaluation Suite (`FR-018`, `SC-001`–`SC-012`)**:
    - Deterministic dataset (`evals/datasets/support_knowledge_scenarios.json`) + `backend/tests/evals/test_support_eval_suite.py` computing retrieval recall (`>= 90%`), citation accuracy (`>= 95%`, `0` fabricated), abstention accuracy (`>= 95%`), prompt-injection block rate (`100%`), cross-tenant/retired/shared-thread leakage (`0%`), p95 latency (`<= 8s`), estimated cost, and resolution vs. escalation rate, failing automatically on any security leak or unverified citation and generating `evals/reports/005-knowledge-mcp-and-support-agent.md`.
- **Rationale**: Completes the full end-to-end pilot vertical slice described in `docs/roadmap.md` and Constitution Principles I–VII.

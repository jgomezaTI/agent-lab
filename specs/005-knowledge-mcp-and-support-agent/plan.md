# Implementation Plan: Knowledge MCP Platform & Autonomous Governed Support Agent

**Branch**: `005-knowledge-mcp-and-support-agent` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/005-knowledge-mcp-and-support-agent/spec.md` (including all 5 clarified decisions from `Session 2026-12-08`).

## Summary

Deliver the complete pilot vertical slice combining:
1. **Versioned Knowledge Platform (`backend/app/knowledge/`)**: Format-independent `Document`, `DocumentVersion`, `Section`, and `Citation` contracts; incremental Markdown & stdlib PDF (`PdfExtractorPort`) ingestion with `failed_unreadable` / `quarantined_suspicious` safety gates; and hybrid lexical (`SQLite FTS5/BM25`) + semantic vector retrieval (`RetrieverPort`) with server-side pre-retrieval filtering and context-token budgeting.
2. **Read-Only Knowledge MCP Server (`backend/app/mcp/knowledge_*.py`)**: Streamable HTTP (JSON-RPC 2.0) + REST endpoints (`search_product_knowledge`, `get_document_section`, `list_supported_products`, `get_product_versions`) reusing `004`'s audience-bound JWT auth, semantic error envelopes, and untrusted-data framing, enforcing role-based classification ceilings (`end_user` / `customer_admin` / `operator`).
3. **Autonomous Governed Support Agent, Assisted Operations & Channel (`backend/app/support/`)**: Autonomous planner combining Knowledge MCP + `004` Operational MCP within per-turn bounds (`max_knowledge_refinements=2`, `max_operational_calls=4`, `max_context_tokens=2048`), deterministic post-generation `CitationVerifier` (`0` fabricated citations), transparent outage degradation, confirmation-gated assisted batch operations (`preview_digest`, `expected_state_fingerprint` anti-drift, idempotency, `max_batch_rows=100`, `max_upload_bytes=1MB`, `preview_ttl_seconds=300`), `SupportChannelPort` (Slack-compatible HTTP Events + REST chat) with thread-scoped short-term memory (`memory_ttl_seconds=3600`, `max_turns=10`), and a reproducible adversarial evaluation suite (`SC-001`–`SC-012`).

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4)  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3` with `FTS5`, `zlib`, `hashlib`, `hmac`, `json`, `re`, `math`, `threading`, `time`, `http.server`); zero mandatory third-party dependencies, with pluggable ports (`PdfExtractorPort`, `RetrieverPort`, `EmbeddingProviderPort`, `SupportPlannerPort`, `AssistedProductAdapterPort`, `SupportChannelPort`) for `pypdf`, `pgvector`, `003` `ResilientLLMClient`, and Slack.  
**Storage**: Dedicated SQLite WAL databases: `knowledge.db` (documents, versions, sections, FTS5 index, knowledge audit) and `support.db` (operation previews/receipts, thread-scoped memory, support audit).  
**Testing**: `pytest` + `unittest` across contract, unit, security, integration, boundary, and evaluation suites.  
**Target Platform**: Linux server (modular monolith preserving strict separation between Knowledge MCP / `004` Runtime and Support Agent / Control Plane).  
**Project Type**: Knowledge MCP server + Autonomous Support Agent HTTP service & Python modules.  
**Performance Goals**:
- Standard pilot support queries `<= 8s` p95 end-to-end (`SC-007`).
- Hybrid retrieval `>= 90%` top-K recall (`SC-006`); citation accuracy `>= 95%` with `0` fabricated citations (`SC-002`); abstention accuracy `>= 95%` (`SC-003`); retired documents excluded `< 60s` (target `< 1s`, `SC-009`).

**Constraints**:
- `backend/app/knowledge/` and `backend/app/mcp/` MUST remain free of `support`, `agents`, `orchestration`, `llm`, `api`, `storage`, `evals`, and `repository_mapper` imports (enforced by `test_runtime_boundary.py`).
- `0%` cross-tenant, cross-product, classification-ceiling, retired-document, or shared-thread leakage (`SC-001`, `SC-011`).
- `0` parametric policy answers during Knowledge MCP / Operational MCP outages (`SC-012`).
- `100%` backward compatibility with `001`–`004` (`136/136` existing tests passing).

**Scale/Scope**: Single-product pilot with curated Markdown/PDF manuals, `004` read-only operational tools, one bounded confirmation-gated assisted workflow, and Slack/REST conversational channel.

## Constitution Check

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | Schemas (`knowledge-document`, `operation-preview`, `support-response`) + 2 OpenAPI 3.1 specs; transport-neutral `KnowledgeService`, `AutonomousSupportAgent`, `AssistedOperationService`, `SupportChannelPort`. | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Knowledge MCP and Support Agent never touch source repositories; answers cite ingested versioned manuals + approved `004` tools. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Audience-bound JWT on Knowledge MCP & Support HTTP; server-side pre-retrieval filtering by `(tenant_id, product_id, product_version, locale, role_ceiling)`; per-message identity resolution in shared threads (`SC-011`). | **PASS** |
| **IV. Human-Governed Generation & Publication** | Assisted mutations restricted to `customer_admin`/`operator`, gated by dry-run `preview_digest`, `expected_state_fingerprint`, same-actor confirm, and `preview_ttl`; automatic convalidation excluded & escalated. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | Manuals quarantined on high-confidence injection; retrieved chunks wrapped in `<untrusted_knowledge_chunk>`; deterministic `CitationVerifier`; strict per-turn step/token/timeout bounds. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility** | Secret/PII-redacted `trace_id` audit in `knowledge.db` + `support.db`; reproducible `SC-001`–`SC-012` dataset + generated eval report. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero-dependency SQLite FTS5 + stdlib PDF baseline behind clean ports; single-product pilot scope; modular monolith. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/005-knowledge-mcp-and-support-agent/
├── spec.md                                           # Clarified feature specification
├── plan.md                                           # This file
├── research.md                                       # Phase 0 architectural decisions
├── data-model.md                                     # Phase 1 entities, lifecycle, SQLite DDL
├── quickstart.md                                     # Phase 1 validation guide
├── checklists/requirements.md                        # Spec quality checklist (16/16)
├── contracts/
│   ├── knowledge-document.schema.json
│   ├── operation-preview.schema.json
│   ├── support-response.schema.json
│   ├── knowledge-mcp-api.openapi.json
│   └── support-agent-api.openapi.json
└── tasks.md                                          # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
contracts/
├── knowledge-document.schema.json
├── operation-preview.schema.json
├── support-response.schema.json
├── knowledge-mcp-api.openapi.json
└── support-agent-api.openapi.json

backend/app/
├── knowledge/                                        # Knowledge Data Plane (isolated from support/agents/llm)
│   ├── __init__.py
│   ├── ports.py                                      # PdfExtractorPort, EmbeddingProviderPort, RetrieverPort
│   ├── models.py                                     # Document, DocumentVersion, Section, Citation, KnowledgeQueryContext
│   ├── parsers.py                                    # MarkdownDocumentParser, StdlibPdfExtractor, OptionalPypdfExtractor
│   ├── sanitizer.py                                  # Ingestion prompt-injection scanner & quarantine classifier
│   ├── store.py                                      # SqliteKnowledgeStore (WAL + FTS5 + semantic vector index)
│   └── service.py                                    # KnowledgeService (ingest, publish, retire, hybrid search, section read)
│
├── mcp/                                              # Knowledge MCP Server reusing 004 auth/errors/content_guard
│   ├── knowledge_jsonrpc.py                          # Streamable HTTP JSON-RPC 2.0 (4 read-only knowledge tools)
│   ├── knowledge_http.py                             # Runtime-style WSGI KnowledgeHTTPApp (/mcp + /v1/knowledge/*)
│   └── knowledge_server.py                           # Standalone KnowledgeMCPServer + client helper
│
└── support/                                          # Consumer/Application Plane
    ├── __init__.py
    ├── config.py                                     # SupportPolicyConfig (configurable bounds & ceilings)
    ├── ports.py                                      # SupportPlannerPort, AssistedProductAdapterPort, SupportChannelPort
    ├── store.py                                      # SqliteSupportStore (previews, thread memory, redacted audit)
    ├── citation_verifier.py                          # Deterministic post-generation CitationVerifier
    ├── assisted_ops.py                               # Dry-run, preview_digest, anti-drift, idempotent confirm/cancel
    ├── planner.py                                    # Offline schema/knowledge planner + optional 003 ResilientLLMClient hook
    ├── agent.py                                      # AutonomousSupportAgent (bounds, role guard, outage degradation)
    ├── channel.py                                    # SlackEventsAdapter + thread-scoped memory + per-message identity
    └── http_app.py                                   # SupportHTTPApp (/v1/support/*) + SupportServer

backend/tests/
├── contract/test_knowledge_and_support_contracts.py
├── unit/
│   ├── test_knowledge_ingestion_and_retrieval.py
│   └── test_support_agent_and_assisted_ops.py
├── security/test_knowledge_and_support_security.py
├── integration/
│   ├── test_runtime_boundary.py                      # Extended to protect backend/app/knowledge/
│   └── test_support_platform_e2e.py
└── evals/test_support_eval_suite.py

evals/
├── datasets/support_knowledge_scenarios.json
└── reports/005-knowledge-mcp-and-support-agent.md

docs/runbooks/
└── knowledge-support-operations.md
```

**Structure Decision**: Keep `backend/app/knowledge/` and `backend/app/mcp/knowledge_*` strictly isolated from `support/`, `agents/`, and `llm/` (verifiable via AST boundary tests), while `backend/app/support/` acts as the governed consumer orchestrating Knowledge MCP, `004` Operational MCP, assisted operations, and the Slack/REST conversational channel.

## Complexity Tracking

No Constitution violations introduced; every port maps directly to a concrete `spec.md` or `docs/roadmap.md` requirement while keeping zero mandatory third-party dependencies.

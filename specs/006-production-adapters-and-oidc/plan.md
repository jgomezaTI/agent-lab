# Implementation Plan: Production Storage, Identity, Secrets & Retention Adapters

**Branch**: `006-production-adapters-and-oidc` | **Date**: 2026-12-08 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/006-production-adapters-and-oidc/spec.md` (including all 5 clarified decisions from `Session 2026-12-08`).

## Summary

Deliver production-grade pluggable infrastructure adapters behind the existing `004` and `005` port boundaries while keeping zero mandatory third-party dependencies in `pyproject.toml` and 100% offline CI testability:
1. **Immutable Object Storage & Production Relational/Vector Knowledge (`backend/app/knowledge/`)**: `ObjectStoragePort` (`S3SigV4ObjectStore`, `LocalFilesystemObjectStore`, `InMemoryObjectStore`), Markdown-first `DocumentParserPort` (`MarkdownDocumentParser`, `PlainTextDocumentParser`, `LatexDocumentParser`, plus optional `pdf`, with OCR explicitly out of scope), `PostgresPgVectorKnowledgeStore` + `PostgresPgVectorRetriever` (optional `psycopg` driver + injectable DB-API connection) with `embedding_model_version` tagging, and persistent DB-backed `AsyncIngestionJobQueue` / `IngestionWorker` (`max_attempts=3`, `processing_lease_seconds=300`, SHA-256 idempotency, dead-letter visibility, atomic re-indexing from custodied objects).
2. **OIDC/JWKS Federation (`backend/app/mcp/oidc.py`)**: Native Python stdlib `RS256` JWKS verifier (`OidcJwksTokenVerifier` conforming to `RuntimeTokenVerifierPort`) + optional `ES256` via `cryptography`, rate-limited `kid` key rotation, stale-cache outage resilience, `production_mode=True` TLS & no-`HS256` enforcement, and per-service audience isolation.
3. **Messaging Webhook Cryptographic Security (`backend/app/support/webhook_security.py`)**: `SlackSignatureVerifier` enforcing HMAC-SHA256 `X-Slack-Signature`, `replay_window_seconds=300`, dual-key zero-downtime rotation, and pre-parse rejection + redacted audit logging in `SupportHTTPApp`.
4. **External Secret Manager (`backend/app/connectors/vault_secrets.py`)**: Tenant-scoped `SecretProviderPort` ownership enforcement, `HashiCorpVaultSecretProvider` (stdlib HTTPS Vault KV v2), `EncryptedFileSecretProvider` (local dev), `CachedSecretProvider` (`secret_cache_ttl_seconds=30`, in-memory only) + `POST /v1/runtime/secrets/invalidate` zero-restart rotation.
5. **Automated Retention & Operator-Gated Erasure (`backend/app/support/retention.py`)**: `RetentionPolicyConfig` (`memory=1h`, `expired_previews=7d`, `retired_docs=30d`, `audit=90d` default) + `RetentionAndErasureService` supporting idempotent retention sweeps and `operator`-only physical tenant/user erasure across all stores + object custody, preserving only redacted content-/PII-free `ErasureReceipt` tombstones.

## Technical Context

**Language/Version**: Python 3.12+ (verified on Python 3.14.4)  
**Primary Dependencies**: Python 3.12+ standard library (`sqlite3`, `hashlib`, `hmac`, `base64`, `urllib.request`, `ssl`, `json`, `re`, `threading`, `time`, `datetime`, `pathlib`); zero mandatory third-party dependencies. Optional production drivers behind clean ports: `psycopg` (PostgreSQL/`pgvector`) and `cryptography` (`ES256` JWKS).  
**Storage**:
- Local/CI baseline: SQLite WAL (`knowledge.db`, `support.db`, `runtime.db`) + `LocalFilesystemObjectStore` / `InMemoryObjectStore`.
- Production adapters: `PostgresPgVectorKnowledgeStore` (`knowledge_documents`, `knowledge_sections` with `vector` + `tsvector`, `knowledge_ingestion_jobs`, `erasure_tombstones`) + `S3SigV4ObjectStore` (S3/MinIO HTTPS).  
**Testing**: `pytest` + `unittest` across contract, unit, security, integration, AST boundary, and `SC-001`–`SC-007` evaluation suites.  
**Target Platform**: Linux server (preserving strict separation between `knowledge`/`mcp`/`connectors` and `support`/`control-plane`).  
**Project Type**: Pluggable production infrastructure adapters, async ingestion workers, OIDC/webhook security middleware, and retention/erasure services.  
**Performance Goals**:
- Secret rotation effective `< 60s` (immediate via invalidation endpoint; `<= 30s` via TTL cache, `SC-005`).
- OIDC key rotation `0` downtime (`SC-003`).
- Tenant offboarding completes `< 5 minutes` (`SC-006`).
- Full parity with `005` retrieval recall (`>= 90%`), `0` fabricated citations, and `0%` cross-tenant leakage (`SC-007`).  
**Constraints**:
- Preserve AST import boundary: `backend/app/knowledge/`, `backend/app/mcp/`, `backend/app/capabilities/`, and `backend/app/connectors/` MUST NEVER import `support`, `orchestration`, `agents`, `llm`, `provisioning`, `storage`, `api`, `evals`, or `repository_mapper` (`test_runtime_boundary.py`).
- In `production_mode=True`: reject plaintext `http://` external endpoints (S3, Vault, JWKS, customer APIs) and reject `HS256` JWTs (`FR-006`, `FR-012`).
- `0%` cross-tenant secret access, `0` plaintext secrets in logs/audit/errors (`SC-005`).
- `100%` backward compatibility with `001`–`005` (`154/154` existing tests passing).  
**Scale/Scope**: Production infrastructure adapters & lifecycle operations for AgentLab's pilot and multi-tenant deployments (no visual UI — covered in `007`; no external product bridge or load tests — covered in `008`).

## Constitution Check

| Principle | Pre- & Post-Design Verification | Status |
|---|---|---|
| **I. Contract-First & Library-First** | 3 canonical contracts (`ingestion-job.schema.json`, `erasure-receipt.schema.json`, `production-adapters-api.openapi.json`); transport-neutral ports (`ObjectStoragePort`, `DocumentParserPort`, `RetrieverPort`, `RuntimeTokenVerifierPort`, `SecretProviderPort`). | **PASS** |
| **II. Repository Analysis Is Evidence, Not Runtime Authority** | Production storage, OIDC, secrets, and retention adapters operate strictly on custodied artifacts and approved runtime boundaries, never touching source repositories. | **PASS** |
| **III. Least Privilege & Customer Isolation** | Audience-bound OIDC `RS256` JWKS per service, tenant-scoped `ObjectStoragePort` keys, tenant-ownership validation in `SecretProviderPort`, `operator`-only erasure/invalidation endpoints, pre-retrieval SQL filters in `PostgresPgVectorKnowledgeStore`. | **PASS** |
| **IV. Human-Governed Generation & Publication** | Erasure/offboarding requires `operator` role + explicit `confirm=True` + mandatory reason; quarantined/failed jobs route to dead-letter for human owner review without auto-publishing. | **PASS** |
| **V. Untrusted Content & Defensive Boundaries** | All async `.md`/`.txt`/`.tex` ingestion jobs pass through `IngestionSanitizer` quarantine gate; Slack webhooks verified cryptographically before parsing JSON; JWKS refresh rate-limited against unknown-`kid` DoS. | **PASS** |
| **VI. Traceability, Evaluation & Reproducibility** | Every job, rotation, webhook denial, retention sweep, and erasure emits redacted `trace_id`-correlated audit events and immutable `ErasureReceipt` tombstones; reproducible `SC-001`–`SC-007` evaluation dataset & generated report. | **PASS** |
| **VII. Incremental Delivery & Operational Simplicity** | Zero mandatory third-party dependencies; DB-backed job queue avoids Redis/Celery overhead; optional `psycopg`/`cryptography` drivers plug in cleanly without breaking local dev. | **PASS** |

## Project Structure

### Documentation (this feature)

```text
specs/006-production-adapters-and-oidc/
├── spec.md                                           # Clarified feature specification (5/5 Q&A)
├── plan.md                                           # This file
├── research.md                                       # Phase 0 architectural decisions
├── data-model.md                                     # Phase 1 entities, job lifecycle, SQL/pgvector DDL
├── quickstart.md                                     # Phase 1 validation guide
├── checklists/requirements.md                        # Spec quality checklist (16/16)
├── contracts/
│   ├── ingestion-job.schema.json
│   ├── erasure-receipt.schema.json
│   └── production-adapters-api.openapi.json
└── tasks.md                                          # Phase 2 (/speckit-tasks)
```

### Source Code (repository root)

```text
contracts/
├── ingestion-job.schema.json
├── erasure-receipt.schema.json
└── production-adapters-api.openapi.json

backend/app/
├── knowledge/                                        # Knowledge Data Plane (strictly isolated from support/api/llm)
│   ├── ports.py                                      # Extended: ObjectStoragePort, DocumentParserPort
│   ├── models.py                                     # Extended: text/latex formats, CustodiedArtifact, IngestionJob
│   ├── object_store.py                               # InMemoryObjectStore, LocalFilesystemObjectStore, S3SigV4ObjectStore
│   ├── parsers.py                                    # Extended: PlainTextDocumentParser, LatexDocumentParser, ParserRegistry
│   ├── store.py                                      # Extended: embedding_model_version, ingestion_jobs, purge/erase helpers
│   ├── postgres_store.py                             # PostgresPgVectorKnowledgeStore + PostgresPgVectorRetriever (optional psycopg)
│   ├── jobs.py                                       # AsyncIngestionJobQueue + IngestionWorker (lease recovery, retries, dead-letter)
│   └── service.py                                    # Extended: object_store custody, parser_registry, atomic reindex_version
│
├── mcp/                                              # MCP Auth & Knowledge/Runtime HTTP Planes
│   ├── oidc.py                                       # Stdlib RS256 (+ optional ES256) OidcJwksTokenVerifier (+ verify_to_request_context) & JwksCache
│   ├── knowledge_http.py                             # Extended: /v1/knowledge/jobs/*, /reindex
│   └── http_app.py                                   # Extended: optional secret_provider + POST /v1/runtime/secrets/invalidate (operator/runtime_operator)
│
├── connectors/                                       # Secret Management & Production TLS Plane
│   ├── ports.py                                      # Extended: tenant-scoped SecretProviderPort + invalidate()
│   ├── secrets.py                                    # Extended: path-traversal & tenant-ownership validation
│   ├── http_connector.py                             # Extended: production_mode=True https://-only enforcement (FR-012)
│   └── vault_secrets.py                              # HashiCorpVaultSecretProvider (KV v2), EncryptedFileSecretProvider, CachedSecretProvider
│
└── support/                                          # Support & Compliance Application Plane
    ├── webhook_security.py                           # SlackSignatureVerifier (HMAC-SHA256, replay window, dual-key rotation)
    ├── store.py                                      # Extended: erasure_tombstones + retention/erasure delete helpers
    ├── retention.py                                  # RetentionPolicyConfig + RetentionAndErasureService (purge & offboarding)
    └── http_app.py                                   # Extended: Slack signature middleware + /v1/support/retention/run + /erasure/execute

backend/tests/
├── contract/test_production_adapters_contracts.py
├── unit/test_production_storage_and_jobs.py
├── security/test_oidc_webhook_and_secrets_security.py
├── integration/test_production_adapters_e2e.py
└── evals/test_production_adapters_eval_suite.py

evals/
├── datasets/production_adapters_scenarios.json
└── reports/006-production-adapters-and-oidc.md

docs/runbooks/
└── production-adapters-and-oidc.md
```

**Structure Decision**: Keep all storage, object custody, async ingestion, OIDC/JWKS, and Vault secret adapters inside the isolated `knowledge/`, `mcp/`, and `connectors/` planes (verified by `test_runtime_boundary.py`), while webhook signature verification and cross-store retention/erasure orchestration live cleanly in `support/`.

## Complexity Tracking

No Constitution violations introduced; every adapter sits behind an explicit Protocol port with zero mandatory external dependencies so offline CI and live production share identical domain logic and security invariants.

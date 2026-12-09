---
description: "Actionable, dependency-ordered task list for Production Storage, Identity, Secrets & Retention Adapters"
---

# Tasks: Production Storage, Identity, Secrets & Retention Adapters

**Input**: Design documents from `/specs/006-production-adapters-and-oidc/`  
**Prerequisites**: [plan.md](./plan.md), [spec.md](./spec.md), [research.md](./research.md), [data-model.md](./data-model.md), [contracts/](./contracts/), [quickstart.md](./quickstart.md)

**Tests**: Explicitly included per AgentLab Constitution Principle VI (Traceability, Evaluation & Reproducibility) and `SC-001`–`SC-007`.

**Organization**: Tasks are grouped by User Story (`US1`–`US6`) in priority order (P1 storage/custody, async Markdown-first ingestion, OIDC/JWKS, webhook signatures, and external secrets first; P2 automated retention & tenant/user erasure next) so each story is independently implementable and testable.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: Maps task to its User Story (`[US1]`..`[US6]`; omitted in Setup, Foundational, and Polish phases)
- Every task includes exact repository file paths and verbatim `data-model.md` constraints.

---

## Phase 1: Setup (Shared Contracts & Validation)

**Purpose**: Sync canonical `006` contracts into `contracts/` and add contract validation tests.

- [X] T001 Sync canonical `006` contract schemas from `specs/006-production-adapters-and-oidc/contracts/` to `contracts/ingestion-job.schema.json`, `contracts/erasure-receipt.schema.json`, and `contracts/production-adapters-api.openapi.json`, and extend `source_format` (`["markdown", "text", "latex", "pdf"]`) plus optional `object_key` (`["string", "null"]`) identically in `contracts/knowledge-document.schema.json` and `specs/005-knowledge-mcp-and-support-agent/contracts/knowledge-document.schema.json` to preserve `005` contract parity
- [X] T002 [P] Add contract validation test suite in `backend/tests/contract/test_production_adapters_contracts.py` asserting JSON Schema 2020-12 syntax, `additionalProperties: false`, required fields/enums/regex patterns (`^job_[a-f0-9]{16}$`, `^(prg|ers)_[a-f0-9]{16}$`, `^[a-f0-9]{64}$`), and OpenAPI 3.1 `$ref` integrity + `requestBody` presence on all `POST` paths in `contracts/`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Extend shared ports, models, and SQLite schema migrations needed by multiple user stories while preserving 100% backward compatibility with `001`–`005` and AST import boundaries.

**⚠️ CRITICAL**: No user story phase can begin until Phase 2 is complete.

- [X] T003 [P] Extend `backend/app/knowledge/ports.py` with `ObjectStoragePort` (`put_object`, `get_object`, `delete_object`, `head_object`) and `DocumentParserPort` (`parse(raw_bytes, default_title)`)
- [X] T004 [P] Extend `backend/app/knowledge/models.py` to support `VALID_SOURCE_FORMATS = frozenset({"markdown", "text", "latex", "pdf"})`, `VALID_JOB_STATUSES = frozenset({"queued", "processing", "published", "failed_unreadable", "quarantined_suspicious", "cancelled"})`, `CustodiedArtifact` (scoped key `tenants/{tenant_id}/products/{product_id}/docs/{document_id}/{product_version}/{locale}/{source_sha256}.{ext}`), `IngestionJob`, and `embedding_model_version` field on `Section` (default `"det-ngram-256-v1"`)
- [X] T005 [P] Extend `backend/app/knowledge/store.py` (`SqliteKnowledgeStore`) with idempotent schema upgrades adding `object_key` to `knowledge_documents`, `embedding_model_version` to `knowledge_sections`, and creating `knowledge_ingestion_jobs` table (`job_id`, `trace_id`, `job_type`, `tenant_id`, `product_id`, `document_id`, `product_version`, `locale`, `source_format`, `source_sha256`, `object_key`, `status`, `attempt_count`, `max_attempts`, `lease_expires_at`, `embedding_model_version`, `payload_meta_json`, `security_findings_json`, `error_summary`, `created_at`, `updated_at`, `completed_at`) plus `list_retired_documents_older_than(...)`, `purge_document_version(...)`, `purge_tenant_knowledge(...)`, and `purge_audit_older_than(...)` helpers
- [X] T006 [P] Extend `backend/app/support/store.py` (`SqliteSupportStore`) creating `erasure_tombstones` table (`receipt_id`, `operation_type`, `trace_id`, `tenant_id`, `target_actor_id`, `executed_by`, `reason`, `deleted_counts_json`, `occurred_at`, `tombstone_retained_until`) plus `save_tombstone(...)`, `list_tombstones(...)`, `purge_expired_memory(...)`, `purge_expired_previews(...)`, `purge_audit_older_than(...)`, `erase_tenant_data(...)`, and `erase_user_data(...)` helpers
- [X] T007 [P] Extend `backend/app/connectors/ports.py` and `backend/app/connectors/secrets.py` to support optional `tenant_id: str | None = None` ownership validation on `SecretProviderPort.resolve(...)`, rejecting path-traversal segments (`..`, control chars) and cross-tenant references (`secret://{other_tenant}/...`) before returning any secret

**Checkpoint**: Foundation ready — all 6 user stories can now proceed independently.

---

## Phase 3: User Story 1 — Custodia inmutable de documentos originales y búsqueda híbrida productiva (Priority: P1) 🎯 MVP

**Goal**: Store uploaded manuals immutably behind `ObjectStoragePort` (`InMemoryObjectStore`, `LocalFilesystemObjectStore`, `S3SigV4ObjectStore`), provide `PostgresPgVectorKnowledgeStore` + `PostgresPgVectorRetriever` (`RetrieverPort`) with `embedding_model_version` tagging and pre-retrieval SQL filters, and support atomic `reindex_version(...)` directly from custodied artifacts.

**Independent Test**: Ingest manuals via `KnowledgeService` backed by `LocalFilesystemObjectStore` and verify `S3SigV4ObjectStore` SigV4 signing + TLS enforcement against a mock HTTP server; verify `PostgresPgVectorKnowledgeStore` / `PostgresPgVectorRetriever` parameterized SQL enforces `(tenant_id, product_id, product_version, locale, lifecycle_status='published', classification IN (...))` and tags `embedding_model_version`; trigger `reindex_version(...)` with a new embedding version and verify atomic rebuild from custodied bytes (`SC-001`, `SC-007`).

### Tests for User Story 1

- [X] T008 [P] [US1] Write unit tests for `InMemoryObjectStore`, `LocalFilesystemObjectStore`, `S3SigV4ObjectStore` (AWS SigV4 signing headers, SHA-256 verification on put/get, `production_mode=True` TLS rejection of `http://`), `PostgresPgVectorKnowledgeStore` + `PostgresPgVectorRetriever` (parameterized pre-filtered SQL & RRF scoring against an injectable DB-API fake cursor), and `KnowledgeService.reindex_version(...)` rebuilding sections atomically from custodied object bytes with updated `embedding_model_version` in `backend/tests/unit/test_production_storage_and_jobs.py`

### Implementation for User Story 1

- [X] T009 [P] [US1] Implement `InMemoryObjectStore`, `LocalFilesystemObjectStore`, and `S3SigV4ObjectStore` (stdlib AWS SigV4 HTTPS PUT/GET/DELETE/HEAD with SHA-256 verification and `production_mode` TLS check) conforming to `ObjectStoragePort` in `backend/app/knowledge/object_store.py`
- [X] T010 [P] [US1] Implement `PostgresPgVectorKnowledgeStore` and `PostgresPgVectorRetriever` (parameterized PostgreSQL + `pgvector` `<=>` cosine + `tsvector` `ts_rank_cd` hybrid RRF with mandatory server-side pre-retrieval filters, `embedding_model_version` tagging, optional `psycopg` driver, and injectable DB-API connection) in `backend/app/knowledge/postgres_store.py`
- [X] T011 [US1] Wire optional `object_store: ObjectStoragePort | None = None`, `embedding_model_version: str = "det-ngram-256-v1"`, and atomic `reindex_version(...)` (fetching & verifying SHA-256 from `ObjectStoragePort`) into `KnowledgeService` in `backend/app/knowledge/service.py`

**Checkpoint**: User Story 1 complete — immutable object custody, PostgreSQL/`pgvector` adapter, and atomic re-indexing verified.

---

## Phase 4: User Story 2 — Ingesta y reindexación asíncrona de manuales de texto estructurado (Markdown primero) (Priority: P1)

**Goal**: Provide Markdown-first `DocumentParserPort` (`markdown`, `text`, `latex`, keeping optional `pdf`, without OCR) and a persistent DB-backed `AsyncIngestionJobQueue` + `IngestionWorker` (`max_attempts=3` exponential backoff, `processing_lease_seconds=300` stale-lease recovery, SHA-256 idempotency, prompt-injection quarantine, dead-letter visibility) exposed via Knowledge HTTP endpoints.

**Independent Test**: Enqueue valid `.md`, `.txt`, and `.tex` manuals, an empty/corrupt file, and a prompt-injection manual via `POST /v1/knowledge/jobs/ingest`; simulate worker crash mid-`processing` and advance clock past `processing_lease_seconds=300` so a second worker recovers and finishes idempotently; verify `failed_unreadable` and `quarantined_suspicious` appear in `GET /v1/knowledge/jobs/dead-letter` without polluting the active index (`SC-002`).

### Tests for User Story 2

- [X] T012 [P] [US2] Write unit tests for `PlainTextDocumentParser` (`.txt`), `LatexDocumentParser` (`.tex` `\section`/`\subsection` splitting), `ParserRegistry`, `AsyncIngestionJobQueue` / `IngestionWorker` (SHA-256 idempotent deduplication, exponential backoff retries up to `max_attempts=3`, `processing_lease_seconds=300` stale-worker crash recovery, `failed_unreadable` dead-letter routing, `quarantined_suspicious` quarantine parity, and async `reindex` jobs) in `backend/tests/unit/test_production_storage_and_jobs.py`

### Implementation for User Story 2

- [X] T013 [P] [US2] Implement `PlainTextDocumentParser`, `LatexDocumentParser`, and `ParserRegistry` conforming to `DocumentParserPort` (Markdown `.md` primary, `.txt`/`.tex` supported, existing `pdf` non-blocking, no OCR) in `backend/app/knowledge/parsers.py` and wire `ParserRegistry` into `KnowledgeService.ingest_document(...)` (`backend/app/knowledge/service.py`)
- [X] T014 [US2] Implement `AsyncIngestionJobQueue` and `IngestionWorker` (`enqueue_ingest`, `enqueue_reindex`, `claim_next_job` with stale-lease recovery `processing_lease_seconds=300`, `process_next`, `list_dead_letter`, `cancel_job`) in `backend/app/knowledge/jobs.py`
- [X] T015 [US2] Expose `POST /v1/knowledge/jobs/ingest` (`202`), `GET /v1/knowledge/jobs/{job_id}`, `GET /v1/knowledge/jobs/dead-letter`, and `POST /v1/knowledge/documents/{document_id}/versions/{version}/reindex` (`202`) with role enforcement (`customer_admin`/`operator`), `additionalProperties: false` validation, and tenant/product scoping in `backend/app/mcp/knowledge_http.py`

**Checkpoint**: User Story 2 complete — Markdown-first async ingestion & re-indexing queue with crash recovery and dead-letter verified.

---

## Phase 5: User Story 3 — Federación de identidad OIDC/OAuth con rotación automática de claves (Priority: P1)

**Goal**: Implement `OidcJwksTokenVerifier` conforming to `RuntimeTokenVerifierPort` supporting native Python stdlib `RS256` (PKCS#1 v1.5 + SHA-256 over JWKS `n`/`e`) + optional `ES256` (`cryptography`), rate-limited `kid` key rotation, stale-cache outage resilience, `production_mode=True` HTTPS & no-`HS256` enforcement, and per-service audience isolation.

**Independent Test**: Spin up a local mock OIDC JWKS HTTP server serving RSA key `kid="key-v1"`, verify RS256 tokens across Knowledge/Operational/Support apps, rotate JWKS to `kid="key-v2"` and verify zero-downtime acceptance of `key-v2` tokens, stop the JWKS server and confirm cached `key-v2` still verifies while unknown `kid="key-v3"` fails closed (`401`), and verify `HS256`, wrong-audience, expired, unknown-issuer, and plaintext HTTP JWKS are rejected in `production_mode=True` (`SC-003`).

### Tests for User Story 3

- [X] T016 [P] [US3] Write security tests for `OidcJwksTokenVerifier` covering stdlib `RS256` issuance & verification, live `kid` rotation (`key-v1` → `key-v2`) with zero downtime, rate-limited unknown-`kid` refresh protection, transient JWKS outage fallback to cached keys (fail-closed on unknown `kid`), cross-audience rejection (`401`), unknown issuer rejection, expired/`nbf` rejection, and `production_mode=True` rejection of `HS256` and plaintext `http://` JWKS URLs (`SC-003`) in `backend/tests/security/test_oidc_webhook_and_secrets_security.py`

### Implementation for User Story 3

- [X] T017 [US3] Implement stdlib RSA PKCS#1 v1.5 `RS256` verification (+ test RS256 keypair/signer utility and optional `ES256` when `cryptography` is installed), `JwksCache` (allowlisted issuers, `cache_ttl_seconds=300`, `min_refresh_interval_seconds=10`, stale-cache outage resilience), and `OidcJwksTokenVerifier` (conforming to `RuntimeTokenVerifierPort` plus `verify_to_request_context(...)` bridge for the `003` Control Plane API, enforcing `production_mode` TLS & algorithm restrictions and audience isolation) in `backend/app/mcp/oidc.py`

**Checkpoint**: User Story 3 complete — zero-downtime OIDC/JWKS `RS256` federation verified.

---

## Phase 6: User Story 4 — Verificación criptográfica de webhooks de mensajería y protección contra repetición (Priority: P1)

**Goal**: Implement `SlackSignatureVerifier` enforcing HMAC-SHA256 `X-Slack-Signature`, configurable `replay_window_seconds=300`, dual-key rotation (`primary_secret` + optional `previous_secret` with `previous_secret_expires_at`), and pre-parse rejection + redacted `webhook_signature_denied` audit logging in `SupportHTTPApp`.

**Independent Test**: Send valid signed, tampered signature, unsigned, stale timestamp (`> 300s`), and dual-key rotated payloads to `POST /v1/support/channels/slack/events`; verify only valid in-window signatures reach `SlackEventsChannelAdapter` while all invalid/replay payloads return `401` pre-parse with redacted audit events (`SC-004`).

### Tests for User Story 4

- [X] T018 [P] [US4] Write security tests for `SlackSignatureVerifier` and `SupportHTTPApp` webhook middleware covering valid HMAC-SHA256 signature, tampered signature (`401`), missing headers (`401`), stale timestamp replay (`> 300s`, `401`), dual-key transition before/after `previous_secret_expires_at`, and redacted `webhook_signature_denied` audit event logging (`SC-004`) in `backend/tests/security/test_oidc_webhook_and_secrets_security.py`

### Implementation for User Story 4

- [X] T019 [P] [US4] Implement `SlackWebhookSecretConfig` and `SlackSignatureVerifier` (`sign_request`, `verify_raw_request` using constant-time `hmac.compare_digest`, `replay_window_seconds=300`, dual-key transition window) in `backend/app/support/webhook_security.py`
- [X] T020 [US4] Wire optional `slack_signature_verifier: SlackSignatureVerifier | None = None` and `production_mode: bool = False` (requiring signature verifier in production) into `SupportHTTPApp` (`backend/app/support/http_app.py`) validating raw request bytes BEFORE JSON decoding or `SlackIdentityResolver` and logging redacted `webhook_signature_denied` events on failure

**Checkpoint**: User Story 4 complete — forged and replayed Slack webhooks blocked pre-parse.

---

## Phase 7: User Story 5 — Gestión externa de secretos con rotación sin interrupción (Priority: P1)

**Goal**: Implement `HashiCorpVaultSecretProvider` (KV v2 HTTPS/TLS), `EncryptedFileSecretProvider` (local dev), and `CachedSecretProvider` (`secret_cache_ttl_seconds=30`, in-memory only, tenant-ownership validation, explicit immediate invalidation) plus `POST /v1/runtime/secrets/invalidate` (`operator`-only) in `RuntimeHTTPApp`.

**Independent Test**: Connect `CachedSecretProvider(HashiCorpVaultSecretProvider(...), ttl=30)` to a local mock Vault KV v2 HTTP server with isolated secrets for `cust_alpha` and `cust_beta`; invoke connector, rotate `cust_alpha`'s secret in mock Vault, call `POST /v1/runtime/secrets/invalidate`, and verify the new secret takes effect immediately without restart, `cust_alpha` cannot resolve `secret://cust_beta/...`, `production_mode=True` rejects `http://` Vault URLs, and 0 plaintext secrets appear in logs or errors (`SC-005`).

### Tests for User Story 5

- [X] T021 [P] [US5] Write security tests for `HashiCorpVaultSecretProvider` (mock Vault KV v2 HTTP server), `EncryptedFileSecretProvider`, `CachedSecretProvider` (`secret_cache_ttl_seconds=30`, immediate `invalidate` / `invalidate_tenant` rotation), cross-tenant & path-traversal rejection (`secret://cust_beta/...` denied for `cust_alpha`), `production_mode=True` TLS rejection of `http://` on both Vault and `HttpOperationalConnector` customer APIs (`FR-012`), and fail-closed Vault outage with 0 plaintext leaks (`SC-005`) in `backend/tests/security/test_oidc_webhook_and_secrets_security.py`

### Implementation for User Story 5

- [X] T022 [P] [US5] Implement `HashiCorpVaultSecretProvider` (stdlib HTTPS Vault KV v2 client with TLS enforcement in `production_mode`), `EncryptedFileSecretProvider` (HMAC-authenticated local dev secret envelope), and `CachedSecretProvider` (bounded in-memory TTL cache default `30.0s`, tenant ownership check, `invalidate(secret_ref)` / `invalidate_tenant(tenant_id)`) in `backend/app/connectors/vault_secrets.py`
- [X] T023 [US5] Update `build_connector_auth_headers` (`backend/app/connectors/secrets.py`) to pass `tenant_id=binding.customer_id`, add `production_mode: bool = False` TLS (`https://`-only) enforcement to `HttpOperationalConnector` (`backend/app/connectors/http_connector.py`) per `FR-012`, and wire optional `secret_provider` (defaulting to `getattr(runtime.connector, "secret_provider", None)`) plus `operator`/`runtime_operator`-gated `POST /v1/runtime/secrets/invalidate` (`additionalProperties: false`) in `backend/app/mcp/http_app.py`

**Checkpoint**: User Story 5 complete — Vault KV v2 external secrets with tenant isolation and zero-restart rotation verified.

---

## Phase 8: User Story 6 — Políticas automatizadas de retención, purga y cumplimiento de auditoría y memoria (Priority: P2)

**Goal**: Implement `RetentionPolicyConfig` (`memory_ttl_seconds=3600`, `expired_preview_retention_days=7`, `retired_doc_retention_days=30`, `audit_retention_days=90`, per-tenant overrides) and `RetentionAndErasureService` supporting idempotent retention sweeps and `operator`-only confirmed physical tenant/user erasure across knowledge store, object storage, and support store while retaining redacted `ErasureReceipt` tombstones.

**Independent Test**: Seed expired and unexpired thread memory, expired previews, retired docs/custodied objects, and aged audit events across `cust_alpha` and `cust_beta`; run `POST /v1/support/retention/run` and verify 100% expired items purged and 100% unexpired preserved; run `POST /v1/support/erasure/execute` (confirming `end_user`/`customer_admin` denied `403` and `confirm=False` rejected `400`) for `cust_alpha` and verify 100% of `cust_alpha` docs, FTS5 chunks, custodied objects, and thread turns are physically deleted with 0 impact on `cust_beta`, leaving only a content-/PII-free `ErasureReceipt` tombstone (`SC-006`).

### Tests for User Story 6

- [X] T024 [P] [US6] Write E2E integration tests covering full `006` stack (OIDC `RS256` JWKS key rotation + S3/filesystem object custody + async Markdown/txt/LaTeX job worker + Vault KV v2 secret rotation + signed Slack webhook + `POST /v1/support/retention/run` + `POST /v1/support/erasure/execute` tenant offboarding & user erasure with redacted tombstone receipt and 0 cross-tenant impact) in `backend/tests/integration/test_production_adapters_e2e.py`

### Implementation for User Story 6

- [X] T025 [P] [US6] Implement `RetentionPolicyConfig` and `RetentionAndErasureService` (`run_retention_cycle`, `execute_erasure` enforcing `operator` role, `confirm=True`, non-empty `reason`, physical deletion across `SqliteKnowledgeStore`, `ObjectStoragePort`, and `SqliteSupportStore`, and redacted `PurgeReceipt`/`ErasureReceipt` tombstone persistence) in `backend/app/support/retention.py`
- [X] T026 [US6] Expose `operator`-only `POST /v1/support/retention/run` and `POST /v1/support/erasure/execute` (`additionalProperties: false`) in `backend/app/support/http_app.py`

**Checkpoint**: User Story 6 complete — automated retention sweeps and confirmed physical erasure verified end-to-end.

---

## Phase 9: Evaluation Suite, Runbook & Cross-Cutting Verification

**Goal**: Deliver reproducible `SC-001`–`SC-007` evaluation dataset & generated report, author operational runbook, and verify 0 regressions across the entire `001`–`006` repository and AST import boundaries.

- [X] T027 [P] Author reproducible evaluation scenarios dataset covering `SC-001` through `SC-007` in `evals/datasets/production_adapters_scenarios.json`
- [X] T028 [P] Author operational runbook covering S3/object custody & PostgreSQL/`pgvector` activation, async ingestion dead-letter & re-indexing, OIDC/JWKS key rotation, Slack signing secret dual-key rotation, Vault secret invalidation, and retention/tenant offboarding procedures in `docs/runbooks/production-adapters-and-oidc.md`
- [X] T029 Implement reproducible evaluation harness test (`backend/tests/evals/test_production_adapters_eval_suite.py`) asserting `SC-001`–`SC-007` and generating `evals/reports/006-production-adapters-and-oidc.md`
- [X] T030 Run full repository pytest suite (`.venv/bin/pytest -q`) verifying AST boundary (`test_runtime_boundary.py`) and 0 regressions across all `001`–`006` test suites

---

## Dependencies & Execution Order

1. **Phase 1 (Setup)** → starts immediately (`T001` → `T002`).
2. **Phase 2 (Foundational)** → depends on Phase 1 (`T003`–`T007` parallelizable across different files); **BLOCKS** all user story phases.
3. **P1 User Stories (largely parallelizable after Phase 2)**:
   - **US1 (`T008`–`T011`)**: Object storage custody + PostgreSQL/`pgvector` adapter + atomic `reindex_version`.
   - **US2 (`T012`–`T015`)**: Multi-format text parsers (`.md`/`.txt`/`.tex`) + async job queue/worker (depends on `US1`'s `object_store` integration in `KnowledgeService`).
   - **US3 (`T016`–`T017`)**: OIDC/JWKS `RS256` verifier (independent of US1/US2).
   - **US4 (`T018`–`T020`)**: Slack HMAC-SHA256 webhook signature verifier (independent of US1–US3).
   - **US5 (`T021`–`T023`)**: HashiCorp Vault KV v2 + TTL cache + secret invalidation endpoint (independent of US1–US4).
4. **P2 User Story (`US6`, `T024`–`T026`)**: Depends on `US1` (`ObjectStoragePort`), `T005`/`T006` store purge helpers, and integrates all `US1`–`US5` adapters in `T024` E2E test.
5. **Phase 9 (`T027`–`T030`)**: Depends on all user stories.

## Parallel Execution Examples

- **Phase 2 parallel wave**: `T003` (`knowledge/ports.py`), `T004` (`knowledge/models.py`), `T005` (`knowledge/store.py`), `T006` (`support/store.py`), `T007` (`connectors/ports.py` + `secrets.py`).
- **P1 adapters parallel wave**: `T009` (`object_store.py`), `T010` (`postgres_store.py`), `T017` (`mcp/oidc.py`), `T019` (`support/webhook_security.py`), `T022` (`connectors/vault_secrets.py`).

## Implementation Strategy

- **MVP Scope**: Phases 1–3 (`US1`) + Phase 5 (`US3`) deliver durable object custody, PostgreSQL/`pgvector` hybrid retrieval, and OIDC/JWKS `RS256` key rotation immediately.
- **Full Release**: Phases 4, 6, 7, 8, and 9 add Markdown-first async ingestion/re-indexing (`US2`), signed Slack webhooks (`US4`), Vault external secrets with zero-restart rotation (`US5`), automated retention & confirmed physical erasure (`US6`), and reproducible `SC-001`–`SC-007` evaluation + runbook.


---

## Phase 10: Convergence

- [X] T031 CRITICAL: Enforce `role in {"operator", "customer_admin"}` on `GET /v1/knowledge/jobs/{job_id}` in `backend/app/mcp/knowledge_http.py` so `end_user` callers receive `403 permission_denied` instead of inspecting ingestion job metadata and security findings, with security test coverage per Constitution III / FR-004 (contradicts)
- [X] T032 Persist and enforce exponential-backoff `next_attempt_at` scheduling in `AsyncIngestionJobQueue.mark_job_retry_or_dead_letter(...)` and `claim_next_job(...)` (`backend/app/knowledge/jobs.py` and `backend/app/knowledge/store.py` schema upgrade), with unit tests verifying retry backoff timing and `max_attempts=3` dead-letter routing per FR-004 / T014 (partial)
- [X] T033 Add `erase_user_audit(tenant_id, actor_id)` to `SqliteKnowledgeStore` (`backend/app/knowledge/store.py`) and invoke it inside `RetentionAndErasureService.execute_erasure(..., scope="user")` (`backend/app/support/retention.py`) so user-level erasure removes records across all stores, with E2E test verification per FR-011 / US6/AC2 (partial)
- [X] T034 Execute a live `run_retention_cycle(...)` scenario (asserting 100% expired records purged and 100% unexpired records preserved across memory, previews, retired docs/custodied objects, and audit trails) inside `backend/tests/evals/test_production_adapters_eval_suite.py` and record both retention and offboarding evidence in `evals/reports/006-production-adapters-and-oidc.md` per SC-006 / US6/AC1 (partial)
- [X] T035 Add optional token-revocation (`jti`) support (`revoke_jti` / `revoked_jti_checker`) to `OidcJwksTokenVerifier` (`backend/app/mcp/oidc.py`) rejecting revoked tokens with `401 token_revoked`, with security test coverage per US3/AC2 / FR-006 (partial)

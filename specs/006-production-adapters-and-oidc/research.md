# Phase 0 Research & Architectural Decisions: `006-production-adapters-and-oidc`

**Feature**: Production Storage, Identity, Secrets & Retention Adapters  
**Date**: 2026-12-08  
**Spec**: [spec.md](./spec.md) (including all 5 clarified decisions from `Session 2026-12-08`)

---

## Decision 1: Immutable Object Storage & Production Relational/Vector Persistence (`FR-001`, `FR-002`, `FR-003`)

- **Decision**: Introduce `ObjectStoragePort` (`put_object`, `get_object`, `delete_object`, `head_object`) with three adapters: `InMemoryObjectStore` (tests), `LocalFilesystemObjectStore` (local dev), and `S3SigV4ObjectStore` (zero-dependency stdlib AWS Signature Version 4 HTTPS client supporting S3/MinIO/GCS-interop). Alongside `SqliteKnowledgeStore`, implement `PostgresPgVectorKnowledgeStore` + `PostgresPgVectorRetriever` conforming to `RetrieverPort` using parameterized SQL (`tsvector`/`ts_rank_cd` + `pgvector` `<=>` cosine distance fused via RRF) with optional `psycopg` driver and injectable DB-API connection for offline SQL contract verification. Tag every indexed section with `embedding_model_version` so re-indexing detects model drift cleanly.
- **Rationale**: Keeps `pyproject.toml` `dependencies = []` and fast 100%-offline CI while providing real wire-level production S3 and PostgreSQL/`pgvector` adapters selectable purely via deployment configuration.
- **Alternatives considered**:
  - Mandatory `boto3` + `psycopg` + Dockerized Postgres/MinIO in CI (rejected: breaks zero-dependency offline CI constraint from Q1).
  - Abstract interfaces only without concrete adapters (rejected: leaves production integration unverified).

## Decision 2: Native Stdlib OIDC/JWKS Federation with `RS256` & Rate-Limited Key Rotation (`FR-006`, `FR-007`, `FR-012`)

- **Decision**: Implement `OidcJwksTokenVerifier` conforming to `RuntimeTokenVerifierPort` (`backend/app/mcp/oidc.py`) with:
  - Native Python stdlib `RS256` signature verification (RFC 8017 PKCS#1 v1.5 + SHA-256 DigestInfo ASN.1 prefix using `pow(sig_int, e, n)` over JWK `n`/`e` base64url big-endian integers).
  - Optional `ES256` verification when `cryptography` is installed.
  - `HS256` fallback explicitly disabled whenever `production_mode=True` (enforced by constructor/verifier guard).
  - `JwksCache` keyed by allowlisted `issuer` URL (enforcing `https://` in `production_mode=True`), caching keys by `kid` with configurable `jwks_cache_ttl_seconds=300` and a minimum refresh cooldown (`jwks_min_refresh_interval_seconds=10`) to prevent unknown-`kid` DoS amplification.
  - Graceful outage behavior: if the OIDC JWKS endpoint is temporarily unreachable, tokens signed by still-cached valid `kid`s continue to verify, while unknown `kid`s fail closed (`401`).
- **Rationale**: Eliminates static shared HMAC secrets in production, supports zero-downtime key rotation, and remains 100% testable offline with real RSA keypairs using zero mandatory dependencies.
- **Alternatives considered**:
  - Mandatory `cryptography` / `PyJWT` (rejected per Q2).
  - Reverse-proxy header trust (`X-User-Id`) (rejected: violates Constitution III audience-bound token verification at every trust boundary).

## Decision 3: Markdown-First Structured Text Ingestion & Persistent Async Job Queue (`FR-004`, `FR-005`)

- **Decision**: Introduce `DocumentParserPort` (`parse(raw_bytes, default_title)`) and `ParserRegistry` with `MarkdownDocumentParser` (`.md`) as primary format, plus `PlainTextDocumentParser` (`.txt`) and `LatexDocumentParser` (`.tex` section/subsection splitter), keeping `005`'s optional `pdf` parser non-blocking and excluding OCR completely from `006`. Implement `AsyncIngestionJobQueue` and `IngestionWorker` backed by a persistent `knowledge_ingestion_jobs` table (compatible with SQLite and PostgreSQL) supporting:
  - Lifecycle: `queued` → `processing` → `published` | `failed_unreadable` | `quarantined_suspicious` | `cancelled`.
  - SHA-256 idempotency per `(tenant_id, product_id, document_id, product_version, locale, source_sha256)`.
  - Stale-lease recovery (`processing_lease_seconds=300`) and exponential backoff retries (`max_attempts=3`) with dead-letter inspection for terminal failures.
  - Atomic re-indexing directly from `ObjectStoragePort` custodied artifacts without re-uploading.
- **Rationale**: Matches the real product corpus (Markdown `.md` first, extensible to `.txt`/LaTeX, no scanned OCR needed per Q3) and avoids external Redis/Celery operational overhead during the pilot.
- **Alternatives considered**:
  - External Celery/Redis broker (rejected: violates Constitution VII operational simplicity).
  - OCR pipeline for scanned PDFs (explicitly moved to Out of Scope per user clarification).

## Decision 4: Cryptographic Messaging Webhook Verification with Dual-Key Rotation (`FR-008`)

- **Decision**: Implement `SlackSignatureVerifier` (`backend/app/support/webhook_security.py`) validating `X-Slack-Request-Timestamp` against `replay_window_seconds=300` and verifying `X-Slack-Signature` (`v0=<hmac_sha256_hex>`) over raw request bytes (`v0:{timestamp}:{raw_body}`) using `hmac.compare_digest`. Support dual-secret transition (`primary_secret` + optional `previous_secret` + `previous_secret_expires_at`) for zero-downtime rotation. Wire it into `SupportHTTPApp` BEFORE JSON body decoding or identity resolution, emitting redacted `webhook_signature_denied` audit events on failure.
- **Rationale**: Prevents forged Slack events and replay attacks from reaching `SlackIdentityResolver` or `AutonomousSupportAgent`.
- **Alternatives considered**:
  - Checking shared static token in JSON payload (rejected: deprecated by Slack and vulnerable to replay).

## Decision 5: External Secret Manager (HashiCorp Vault KV v2) with Tenant Ownership & TTL Cache (`FR-009`, `FR-012`)

- **Decision**: Extend `SecretProviderPort` (`backend/app/connectors/ports.py` & `vault_secrets.py`) with optional tenant ownership enforcement (`resolve(secret_ref, *, tenant_id=None)`):
  - Reject path traversal (`..`, control chars) and cross-tenant references (a reference scoped to `secret://cust_beta/...` MUST fail closed when resolved for `cust_alpha`).
  - Implement `HashiCorpVaultSecretProvider` (stdlib HTTPS client calling Vault KV v2 `GET /v1/{mount}/data/{path}` with `X-Vault-Token`, enforcing `https://` in `production_mode=True`).
  - Implement `CachedSecretProvider` wrapper with in-memory TTL cache (`secret_cache_ttl_seconds=30`, never written to disk/logs) and explicit `invalidate(secret_ref)` / `invalidate_tenant(tenant_id)` for immediate zero-restart rotation.
  - Implement `EncryptedFileSecretProvider` (HMAC-authenticated local dev secret file) alongside existing `EnvSecretProvider` and `InMemorySecretProvider`.
- **Rationale**: Satisfies Constitution III (tenant secret isolation) and `SC-005` (< 60s rotation without restart, 0% cross-tenant secret access, 0 plaintext leaks).
- **Alternatives considered**:
  - AWS Secrets Manager SDK only (rejected per Q4).
  - Process env vars only (rejected: requires restart to rotate).

## Decision 6: Automated Retention Cycles & Operator-Confirmed Physical Erasure (`FR-010`, `FR-011`)

- **Decision**: Implement `RetentionAndErasureService` (`backend/app/support/retention.py`) with `RetentionPolicyConfig` defaults (`memory_ttl_seconds=3600`, `expired_preview_retention_days=7`, `retired_doc_retention_days=30`, `audit_retention_days=90`, overridable per tenant):
  - `run_retention_cycle(...)`: idempotently deletes expired thread memory, expired previews, retired docs/sections/FTS5/object-storage blobs past `retired_doc_retention_days`, and audit events past `audit_retention_days`, recording an append-only redacted `PurgeReceipt`.
  - `execute_erasure(...)`: restricted strictly to `operator` role, requiring `confirm=True` and non-empty `reason`; physically deletes tenant-level (`scope="tenant"`) or user-level (`scope="user"`) documents, sections, FTS5 entries, custodied object blobs, thread memory, and operation previews across all stores without affecting any other tenant, persisting ONLY a content- and PII-free redacted `ErasureReceipt` tombstone for `audit_retention_days`.
- **Rationale**: Balances strict privacy/offboarding compliance with auditable proof of erasure per Q5 and Constitution VI.
- **Alternatives considered**:
  - Deleting erasure receipts too (rejected: destroys compliance proof of deletion).
  - Soft-delete only (rejected: leaves customer content on disk/object storage).

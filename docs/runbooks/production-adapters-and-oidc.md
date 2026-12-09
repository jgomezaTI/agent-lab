# Operational Runbook: Production Storage, OIDC, Secrets & Retention Adapters (`006`)

## 1. Object Custody & PostgreSQL / `pgvector` Activation (`FR-001`, `FR-002`, `FR-003`)

- **Object Storage**: Configure `S3SigV4ObjectStore(endpoint_url="https://...", bucket=..., region=..., production_mode=True)` for S3/MinIO custody (or `LocalFilesystemObjectStore` for local staging). Every uploaded manual is stored immutably under `tenants/{tenant_id}/products/{product_id}/docs/{document_id}/{product_version}/{locale}/{source_sha256}.{ext}`.
- **Relational/Vector Store**: Run `POSTGRES_PGVECTOR_DDL` (`CREATE EXTENSION IF NOT EXISTS vector;`), install optional `psycopg`, and instantiate `PostgresPgVectorKnowledgeStore(dsn="postgresql://...?sslmode=require", production_mode=True)` + `PostgresPgVectorRetriever`.
- **Re-indexing on Embedding Upgrade**: Trigger `POST /v1/knowledge/documents/{document_id}/versions/{version}/reindex` with `{"locale": "es", "reason": "embedding upgrade", "embedding_model_version": "..."}` to rebuild sections atomically from custodied object storage without re-uploading.

## 2. Asynchronous Ingestion Jobs & Dead-Letter Queue (`FR-004`, `FR-005`)

- Primary manual format is **Markdown (`.md`)**, with built-in support for `.txt` and `.tex` via `DocumentParserPort` (OCR for scanned PDFs is out of scope).
- Enqueue batch/large updates via `POST /v1/knowledge/jobs/ingest` (`202 Accepted`, deduplicated idempotently by SHA-256).
- **Worker Crash Recovery**: Any job stuck in `processing` past `processing_lease_seconds=300` is automatically re-claimed by the next healthy worker (`max_attempts=3`).
- **Dead-Letter Review**: Inspect `GET /v1/knowledge/jobs/dead-letter` for `failed_unreadable` (corrupt/empty text) and `quarantined_suspicious` (prompt-injection findings) jobs before remediating source files.

## 3. OIDC/JWKS Key Rotation & Incident Outages (`FR-006`, `FR-007`, `FR-012`)

- Configure `OidcJwksTokenVerifier(..., production_mode=True)` with allowlisted `https://` issuers and distinct `expected_audience` per service (`agentlab-mcp-runtime`, `agentlab-knowledge-mcp`, `agentlab-support-api`).
- **Key Rotation**: Publish the new `kid` on the corporate JWKS endpoint before signing tokens with it. `JwksCache` fetches unknown `kid`s automatically (rate-limited by `min_refresh_interval_seconds=10`) with zero service restart.
- **Transient IDP Outage**: Cached valid `kid`s continue authenticating requests; unknown `kid`s fail closed (`401`).

## 4. Slack Webhook Signing Secret Dual-Key Rotation (`FR-008`)

- Always configure `SlackSignatureVerifier` in `production_mode=True` (`replay_window_seconds=300`).
- During rotation, set `primary_secret` to the new secret, `previous_secret` to the outgoing secret, and `previous_secret_expires_at` to the cutover deadline (ISO-8601 UTC). Remove `previous_secret` after cutover.

## 5. External Secret Manager (Vault KV v2) & Zero-Restart Rotation (`FR-009`)

- Mount customer connector secrets under tenant-scoped paths `secret://{tenant_id}/{product_id}/{name}`. Cross-tenant references and `..` traversal segments fail closed.
- After rotating a credential in Vault, call `POST /v1/runtime/secrets/invalidate` (requires `operator`/`runtime_operator` role) with `{"secret_ref": "secret://cust_alpha/...", "reason": "credential rotation"}` to purge the in-memory `CachedSecretProvider` immediately (otherwise TTL expires within `30s`).

## 6. Automated Retention Sweeps & Tenant/User Erasure (`FR-010`, `FR-011`)

- Schedule `POST /v1/support/retention/run` (`operator` only) to idempotently purge expired thread memory (`1h`), expired operation previews (`7d`), retired docs + custodied objects (`30d`), and aged audit trails (`90d` default, overridable per tenant).
- Execute tenant offboarding or user data erasure via `POST /v1/support/erasure/execute` (`operator` only, requires `"confirm": true` and mandatory `reason`). Physical content, indexes, and custodied blobs are deleted immediately while a redacted, PII-free `ErasureReceipt` tombstone is retained in `erasure_tombstones` for `audit_retention_days`.

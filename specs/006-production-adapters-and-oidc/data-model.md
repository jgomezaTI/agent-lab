# Data Model: Production Storage, Identity, Secrets & Retention Adapters

**Feature**: `006-production-adapters-and-oidc`  
**Date**: 2026-12-08  
**Contracts**: [contracts/](./contracts/)

## 1. Object Custody & Async Ingestion (`backend/app/knowledge/`)

### 1.1 `CustodiedArtifact`

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `object_key` | `string` | Yes | Deterministic scoped key: `tenants/{tenant_id}/products/{product_id}/docs/{document_id}/{product_version}/{locale}/{source_sha256}.{ext}`. |
| `tenant_id` | `string` | Yes | Tenant isolation boundary (validated on every read/delete). |
| `product_id` | `string` | Yes | Target product identifier. |
| `document_id` | `string` | Yes | `^[a-z0-9][a-z0-9_.-]{2,127}$`. |
| `product_version` | `string` | Yes | Target product version. |
| `locale` | `string` | Yes | BCP-47 locale (`len >= 2`). |
| `source_format` | `enum` | Yes | `markdown \| text \| latex \| pdf` (primary: `markdown`). |
| `source_sha256` | `string` | Yes | `^[a-f0-9]{64}$` verified on write and re-verified on read/reindex. |
| `byte_size` | `integer` | Yes | `>= 1` and `<= max_manual_bytes`. |
| `content_type` | `string` | Yes | e.g., `text/markdown`, `text/plain`, `application/x-tex`, `application/pdf`. |
| `storage_uri` | `string` | Yes | `s3://{bucket}/{object_key}` or `file://{root}/{object_key}` or `mem://{object_key}`. |
| `stored_at` | `string` | Yes | ISO-8601 UTC timestamp. |

### 1.2 `IngestionJob` (`FR-004`, `FR-005`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `job_id` | `string` | Yes | `job_<hex16>` (deterministic/idempotent per scope + `source_sha256` for active jobs). |
| `trace_id` | `string` | Yes | Correlated request trace ID. |
| `job_type` | `enum` | Yes | `ingest \| reindex`. |
| `tenant_id` | `string` | Yes | Tenant boundary. |
| `product_id` | `string` | Yes | Product boundary. |
| `document_id` | `string` | Yes | Document identifier. |
| `product_version` | `string` | Yes | Product version. |
| `locale` | `string` | Yes | BCP-47 locale. |
| `source_format` | `enum` | Yes | `markdown \| text \| latex \| pdf`. |
| `source_sha256` | `string` | Yes | `^[a-f0-9]{64}$` SHA-256 of raw payload. |
| `object_key` | `string` | Yes | Custodied object key in `ObjectStoragePort`. |
| `status` | `enum` | Yes | `queued \| processing \| published \| failed_unreadable \| quarantined_suspicious \| cancelled`. |
| `attempt_count` | `integer` | Yes | `0..max_attempts` (default `max_attempts=3`). |
| `max_attempts` | `integer` | Yes | Configurable default `3`. |
| `lease_expires_at` | `string \| null` | No | ISO-8601 UTC lease deadline (`now + processing_lease_seconds`, default `300s`) for stale-worker recovery. |
| `embedding_model_version` | `string` | Yes | Explicit embedding model tag (default `det-ngram-256-v1`). |
| `security_findings` | `array<string>` | No | Prompt-injection findings if quarantined. |
| `error_summary` | `string \| null` | No | Redacted error reason for `failed_unreadable` / retry failures. |
| `created_at` | `string` | Yes | ISO-8601 UTC timestamp. |
| `updated_at` | `string` | Yes | ISO-8601 UTC timestamp. |
| `completed_at` | `string \| null` | No | ISO-8601 UTC terminal timestamp. |

**Job Lifecycle State Transitions**:
```text
enqueue ──▶ queued ──[worker claim + lease]──▶ processing
processing ──[clean parse & sanitize]────────▶ published (atomic section swap)
processing ──[prompt-injection detected]─────▶ quarantined_suspicious (terminal, 0 indexed)
processing ──[empty/corrupt text]────────────▶ failed_unreadable (terminal dead-letter)
processing ──[transient error, att < max]────▶ queued (exponential backoff)
processing ──[worker crash / lease expired]──▶ queued (recovered by next worker)
processing ──[transient error, att >= max]───▶ failed_unreadable (dead-letter)
queued ──[operator cancel]───────────────────▶ cancelled
```

### 1.3 Embedding Model Tagging (`FR-003`)

`knowledge_sections` gains `embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1'` (in both SQLite and PostgreSQL/`pgvector` schemas), allowing re-index workflows to detect mismatched vector spaces and rebuild atomically from `ObjectStoragePort`.

---

## 2. OIDC/JWKS Federation & Webhook Security (`backend/app/mcp/oidc.py`, `backend/app/support/webhook_security.py`)

### 2.1 `OidcIssuerConfig` & `JwksCacheEntry` (`FR-006`, `FR-007`, `FR-012`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `issuer` | `string` | Yes | Exact allowlisted `iss` URL (MUST be `https://` when `production_mode=True`). |
| `jwks_uri` | `string` | Yes | Exact JWKS endpoint URL (MUST be `https://` when `production_mode=True`). |
| `allowed_algorithms` | `frozenset<enum>` | Yes | Default `{"RS256"}` (plus `"ES256"` if `cryptography` available); `"HS256"` forbidden in `production_mode=True`. |
| `cache_ttl_seconds` | `number` | Yes | Default `300.0`. |
| `min_refresh_interval_seconds` | `number` | Yes | Default `10.0` (rate-limits unknown-`kid` refresh bursts). |
| `keys_by_kid` | `map<string, JwkKey>` | Yes | Verified RSA (`kty="RSA"`, `n`, `e`) or EC (`kty="EC"`, `crv="P-256"`, `x`, `y`) public keys. |
| `fetched_at` | `number` | Yes | Monotonic timestamp of last successful JWKS fetch. |

### 2.2 `SlackWebhookSecretConfig` (`FR-008`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `primary_secret` | `string` | Yes | Active HMAC-SHA256 signing secret (resolved via `SecretProviderPort`). |
| `previous_secret` | `string \| null` | No | Optional prior signing secret during zero-downtime rotation window. |
| `previous_secret_expires_at` | `string \| null` | No | ISO-8601 UTC cutoff after which `previous_secret` is rejected. |
| `replay_window_seconds` | `integer` | Yes | Default `300` (5 minutes); rejects stale or future-skewed timestamps. |

---

## 3. External Secrets & Caching (`backend/app/connectors/vault_secrets.py`)

### 3.1 `TenantSecretReference` (`FR-009`, `FR-012`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `secret_ref` | `string` | Yes | `^secret://[A-Za-z0-9._/-]+$` (no `..` path traversal segments). |
| `tenant_id` | `string` | Yes | Owning tenant; MUST match the first path segment (`secret://{tenant_id}/...`) or explicit binding map. |
| `cache_ttl_seconds` | `number` | Yes | Default `30.0` (in-memory only; never written to disk or logs). |
| `vault_addr` | `string` | Conditional | Vault base URL (MUST be `https://` when `production_mode=True`). |
| `mount_path` | `string` | Yes | Default `"secret"` (Vault KV v2 `/v1/{mount}/data/{path}`). |

---

## 4. Retention Policies & Erasure Receipts (`backend/app/support/retention.py`)

### 4.1 `RetentionPolicyConfig` (`FR-010`)

| Parameter | Type | Default | Notes |
|---|---|---|---|
| `memory_ttl_seconds` | `number` | `3600.0` (1 hour) | Expired `thread_memory_turns` purged. |
| `expired_preview_retention_days` | `integer` | `7` | Expired/cancelled `operation_previews` purged. |
| `retired_doc_retention_days` | `integer` | `30` | Retired `knowledge_documents` + sections + custodied blobs purged. |
| `audit_retention_days` | `integer` | `90` | Configurable `90..365` days per tenant for `support_audit_events` & `knowledge_audit_events`. |

### 4.2 `PurgeReceipt` & `ErasureReceipt` (`FR-010`, `FR-011`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `receipt_id` | `string` | Yes | `prg_<hex16>` or `ers_<hex16>`. |
| `operation_type` | `enum` | Yes | `retention_cycle \| tenant_offboarding \| user_erasure`. |
| `trace_id` | `string` | Yes | Correlated trace ID. |
| `tenant_id` | `string` | Yes | Affected tenant (or `"_all"` for global retention sweep). |
| `target_actor_id` | `string \| null` | No | Present for `user_erasure` (redacted hash/ID, no PII). |
| `executed_by` | `string` | Yes | Operator actor ID. |
| `reason` | `string` | Yes | Mandatory operator justification (for erasure). |
| `deleted_counts` | `object` | Yes | `{documents, sections, custodied_objects, ingestion_jobs, thread_turns, operation_previews, audit_events}`. |
| `occurred_at` | `string` | Yes | ISO-8601 UTC timestamp. |
| `tombstone_retained_until` | `string` | Yes | ISO-8601 UTC (`occurred_at + audit_retention_days`). |

---

## 5. Production PostgreSQL / `pgvector` Schema (`FR-002`)

```sql
-- Requires: CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS knowledge_documents (
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    product_version TEXT NOT NULL,
    locale TEXT NOT NULL,
    title TEXT NOT NULL,
    classification TEXT NOT NULL,
    lifecycle_status TEXT NOT NULL,
    source_format TEXT NOT NULL,
    source_uri TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    object_key TEXT,
    owner TEXT NOT NULL,
    effective_from TIMESTAMPTZ,
    effective_until TIMESTAMPTZ,
    requires_ocr BOOLEAN NOT NULL DEFAULT FALSE,
    security_findings_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, product_id, document_id, product_version, locale)
);

CREATE TABLE IF NOT EXISTS knowledge_sections (
    section_id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    product_version TEXT NOT NULL,
    locale TEXT NOT NULL,
    classification TEXT NOT NULL,
    heading_path TEXT NOT NULL,
    anchor TEXT NOT NULL,
    page_number INTEGER,
    content TEXT NOT NULL,
    chunk_hash TEXT NOT NULL,
    token_count INTEGER NOT NULL,
    embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1',
    embedding vector(256) NOT NULL,
    search_tsv tsvector GENERATED ALWAYS AS (
        to_tsvector('simple', coalesce(heading_path, '') || ' ' || coalesce(content, ''))
    ) STORED
);

CREATE TABLE IF NOT EXISTS knowledge_ingestion_jobs (
    job_id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    job_type TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    document_id TEXT NOT NULL,
    product_version TEXT NOT NULL,
    locale TEXT NOT NULL,
    source_format TEXT NOT NULL,
    source_sha256 TEXT NOT NULL,
    object_key TEXT NOT NULL,
    status TEXT NOT NULL,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 3,
    lease_expires_at TEXT,
    embedding_model_version TEXT NOT NULL DEFAULT 'det-ngram-256-v1',
    payload_meta_json TEXT NOT NULL,
    security_findings_json TEXT NOT NULL DEFAULT '[]',
    error_summary TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS erasure_tombstones (
    receipt_id TEXT PRIMARY KEY,
    operation_type TEXT NOT NULL,
    trace_id TEXT NOT NULL,
    tenant_id TEXT NOT NULL,
    target_actor_id TEXT,
    executed_by TEXT NOT NULL,
    reason TEXT NOT NULL,
    deleted_counts_json TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    tombstone_retained_until TEXT NOT NULL
);
```

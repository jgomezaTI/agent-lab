# Quickstart & Validation Guide: `006-production-adapters-and-oidc`

**Feature**: Production Storage, Identity, Secrets & Retention Adapters  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## 1. Prerequisites

- Python `3.12+` inside `.venv` (zero mandatory third-party dependencies for offline validation).
- Optional production drivers (only when connecting live external infrastructure): `psycopg` (`pgvector` / PostgreSQL) and `cryptography` (`ES256` JWKS).

## 2. End-to-End Validation Scenarios

### Scenario A — Immutable Object Custody, Multi-Format Text Parsers & `pgvector` SQL Contract (`SC-001`, `SC-007`)
1. Run unit tests covering `LocalFilesystemObjectStore`, `S3SigV4ObjectStore` (mock HTTP server verifying AWS SigV4 headers, SHA-256 verification, and TLS enforcement), `DocumentParserPort` (`markdown`, `text`, `latex`), and `PostgresPgVectorKnowledgeStore` / `PostgresPgVectorRetriever` parameterized SQL + `embedding_model_version` tagging:
   ```bash
   .venv/bin/pytest backend/tests/unit/test_production_storage_and_jobs.py -v
   ```
2. Expected outcome: Custodied artifacts verify SHA-256 on put/get, atomic `reindex_version(...)` rebuilds sections directly from object custody with updated `embedding_model_version`, and all pre-retrieval SQL predicates enforce tenant/product/version/locale/classification boundaries.

### Scenario B — Asynchronous Ingestion Queue, Stale-Lease Recovery & Dead-Letter (`SC-002`)
1. Enqueue valid Markdown (`.md`), plain text (`.txt`), LaTeX (`.tex`), corrupt/empty text, and prompt-injection manuals via `AsyncIngestionJobQueue` and `POST /v1/knowledge/jobs/ingest`.
2. Simulate worker crash mid-`processing`, advance clock past `processing_lease_seconds=300`, and run a second worker.
3. Expected outcome: Valid manuals reach `published` idempotently (0 duplicate sections), corrupt/empty files land in dead-letter `failed_unreadable`, adversarial manuals land in `quarantined_suspicious`, and duplicate SHA-256 enqueues return the existing job cleanly.

### Scenario C — OIDC/JWKS `RS256` Key Rotation & Cross-Audience Isolation (`SC-003`)
1. Run security suite against a local mock OIDC JWKS HTTP server serving `kid="key-v1"` and rotating to `kid="key-v2"`:
   ```bash
   .venv/bin/pytest backend/tests/security/test_oidc_webhook_and_secrets_security.py -v
   ```
2. Expected outcome: Zero downtime across `key-v1` → `key-v2` rotation, `HS256` and plaintext HTTP JWKS rejected when `production_mode=True`, cross-audience tokens rejected `401`, and cached keys keep working during transient JWKS outages while unknown `kid`s fail closed.

### Scenario D — Slack Webhook Cryptographic Signature & Anti-Replay (`SC-004`)
1. Send signed valid payload, tampered signature payload, unsigned payload, stale timestamp (`> 300s`), and dual-key transition payload to `POST /v1/support/channels/slack/events`.
2. Expected outcome: Only valid in-window signatures reach `SlackEventsChannelAdapter`; invalid/stale events fail `401` pre-parse with redacted `webhook_signature_denied` audit events.

### Scenario E — External Secret Manager (Vault KV v2), Tenant Isolation & Zero-Restart Rotation (`SC-005`)
1. Connect `HashiCorpVaultSecretProvider` + `CachedSecretProvider(ttl=30)` to a local mock Vault KV v2 server.
2. Rotate `cust_alpha`'s API secret, trigger `POST /v1/runtime/secrets/invalidate`, and confirm the new secret takes effect immediately without restart while `cust_alpha` attempting to read `secret://cust_beta/...` fails closed with 0 plaintext secrets in logs or errors.

### Scenario F — Automated Retention & Operator-Confirmed Tenant/User Erasure (`SC-006`)
1. Run integration & evaluation suites:
   ```bash
   .venv/bin/pytest backend/tests/integration/test_production_adapters_e2e.py backend/tests/evals/test_production_adapters_eval_suite.py -v
   ```
2. Expected outcome: Expired thread turns, previews, retired docs/object blobs, and aged audit events are purged idempotently; tenant offboarding physically deletes 100% of `cust_alpha` data across stores + object custody with 0 impact on `cust_beta`, leaving only a content- and PII-free `ErasureReceipt` tombstone (`90d` default); `evals/reports/006-production-adapters-and-oidc.md` reports `7/7` `SC-001`–`SC-007` **PASS**.

### Scenario G — Full Repository & AST Boundary Regression Check
```bash
.venv/bin/pytest -q
```
Expected outcome: 0 failures and 0 regressions across all `001`–`006` suites and AST runtime/knowledge boundary guards.

# Operational Runbook: Knowledge MCP & Autonomous Support Agent (`005`)

## 1. Manual Ingestion, Unreadable PDFs & Quarantine Review (`FR-001`, `FR-002`, `FR-010`)

- Manuals are ingested via `POST /v1/knowledge/documents/ingest` (restricted to `customer_admin` and `operator`).
- **Unreadable/Scanned PDFs (`422 failed_unreadable`)**: Inspect `requires_ocr=true`; run OCR externally or plug in an OCR-enabled `PdfExtractorPort` before re-uploading. Empty text is never indexed.
- **Quarantined Manuals (`422 quarantined_suspicious`)**: Review `security_findings` (hidden HTML comments, instruction-override or cross-tenant harvesting directives). Strip hostile instructions from the source manual before re-ingesting.
- **Version Retirement**: Call `POST /v1/knowledge/documents/{document_id}/versions/{version}/retire` with `{"reason": "..."}`. Retired chunks disappear from active retrieval immediately (`< 1s`).

## 2. Knowledge MCP Role Classification Ceilings (`FR-004`)

Server-side pre-retrieval filters enforce configurable role ceilings before touching FTS5/vector scoring:
- `end_user` → `public`, `internal`
- `customer_admin` → `public`, `internal`, `confidential`
- `operator` → `public`, `internal`, `confidential`, `restricted`

Every query MUST carry explicit `(product_id, product_version, locale)` matching the caller's verified JWT scope.

## 3. Assisted Operations Preview, Confirmation & Stale-State Conflicts (`FR-012`, `FR-013`)

- Restricted to `customer_admin` and `operator`; defaults `max_upload_bytes=1048576` (1 MB), `max_batch_rows=100`, `preview_ttl_seconds=300`.
- On `409 stale_state_conflict`: underlying records changed after dry-run preview; zero mutations were applied. Re-run `POST /v1/support/operations/preview` and review the fresh diff before confirming.
- Duplicate `POST /v1/support/operations/confirm` calls return the stored `OperationReceipt` idempotently without re-applying mutations.

## 4. Outage Degradation & Audit Forensics (`FR-016`, `FR-017`)

- When Knowledge MCP or the `004` Operational MCP runtime is unreachable, `AutonomousSupportAgent` returns `status="degraded_source_unavailable"` naming the unreachable dependency and never answers policy questions from parametric model memory.
- Inspect correlated redacted traces via `GET /v1/support/audit/{trace_id}` and `GET /v1/knowledge/audit/{trace_id}`.

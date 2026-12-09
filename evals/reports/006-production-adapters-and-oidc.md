# Evaluation Report: `006-production-adapters-and-oidc`

**Generated**: 2026-12-08T23:58:50.046394+00:00  
**Dataset**: `evals/datasets/production_adapters_scenarios.json` (`v1.0.0`)  
**Adapters Verified**: `LocalFilesystemObjectStore`, `S3SigV4ObjectStore`, `PostgresPgVectorKnowledgeStore`, `AsyncIngestionJobQueue`, `OidcJwksTokenVerifier (RS256)`, `SlackSignatureVerifier`, `HashiCorpVaultSecretProvider (KV v2)`, `RetentionAndErasureService`  
**Summary**: 7/7 criteria PASSED (0 failures)

| Criterion | Status | Evidence |
|---|---|---|
| **SC-001** | PASS | 100% SHA-256 custodied integrity verified; atomic re-index rebuilt sections to det-ngram-256-v2 without re-upload |
| **SC-002** | PASS | Async LaTeX recovered after 305s lease expiry (published); empty->failed_unreadable & poisoned->quarantined_suspicious in dead-letter |
| **SC-003** | PASS | RS256 JWKS rotation (eval-k1 -> eval-k2) completed with 0 downtime; cross-audience rejected 401 |
| **SC-004** | PASS | 100% forged/stale (>300s) Slack webhooks rejected pre-parse; dual-key transition verified |
| **SC-005** | PASS | Vault KV v2 rotation propagated in 2.1ms (<60s, 0 restarts); cross-tenant & plaintext HTTP blocked |
| **SC-006** | PASS | Retention cycle purged 100% expired & kept 100% unexpired; tenant offboarding purged 100% of cust_alpha in 0.8ms (<5m) with 0 impact on cust_beta and redacted tombstone retained |
| **SC-007** | PASS | 0% cross-tenant leakage & full citation/recall parity preserved under custodied re-indexed storage |

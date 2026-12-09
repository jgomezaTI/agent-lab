# Incident Response, Emergency Revocation & Recovery Runbook

**Version**: `1.0.0-pilot`  
**Target Containment SLA**: `< 5 minutes` (`SC-003`)  
**Audience**: On-call Platform Operators (`operator` role) & Security Operations (SecOps).

## 1. Severity Triggers (SIEM Alerts)

| SIEM Alert Category | Severity | Automated Signal | Immediate Action |
|---|---|---|---|
| `cross_tenant_denied` | High / Critical | Repeated cross-tenant attempts in Gateway or Ops Console | Inspect `trace_id` timeline; revoke compromised token `jti` or disable affected server. |
| `prompt_injection_quarantined` | High | Poisoned manual quarantined on ingestion | Review findings in `/ops` (escaped view); keep quarantined or retire version. |
| `webhook_signature_denied` | High | Forged/replayed Slack webhook | Verify signing secret dual-key rotation status; block offending ingress IP at WAF. |
| `circuit_breaker_open` | High | Upstream product API failing repeatedly | Check `/health/ready` (`503 degraded`); confirm Support Agent graceful degradation. |

## 2. Emergency Containment Procedures (`< 5 minutes`)

### Scenario A: Compromised Customer Connector Credential
1. **Revoke affected Gateway server or tool immediately (`< 5s`, zero restarts)**:
   `POST /v1/gateway/servers/{server_id}/status` with `{"status": "revoked", "expected_version_token": "<token>", "reason": "Incident INC-XXXX: compromised credential"}` (or `/v1/gateway/capabilities/{capability_id}/status`).
2. **Rotate secret in HashiCorp Vault KV v2** for `secret://{tenant_id}/{connector_key}`.
3. **Force immediate cache invalidation across Operational Runtime (`< 60s`, zero restarts)**:
   `POST /v1/runtime/secrets/invalidate` with `{"tenant_id": "<tenant_id>", "reason": "Incident INC-XXXX credential rotation"}`.
4. **Revoke any compromised OIDC bearer token `jti`** via `OidcJwksTokenVerifier.revoke_jti(jti)` / IdP revocation list.
5. **Reconstruct complete redacted forensic report**:
   `GET /v1/ops/traces/{trace_id}` and export for post-incident review.

### Scenario B: Faulty or Poisoned Manual Published in Production
1. **Retire faulty document version immediately** via Ops Console:
   `POST /v1/ops/decisions` with `{"item_type": "published_document", "item_id": "{document_id}:{version}:{locale}", "action": "retire", "expected_version_token": "<updated_at>", "reason": "Incident INC-XXXX faulty manual"}`.
2. **Verify active index no longer returns retired version** via `POST /v1/knowledge/search`.
3. **Re-ingest remediated Markdown manual** through async ingestion queue (`POST /v1/knowledge/jobs/ingest`).

### Scenario C: Partial Failure During Assisted Batch Operation
1. Inspect `BatchWriteReceipt` (`receipt_id`, `trace_id`, `overall_status`).
2. Under `rollback_all`, confirm all prior items reached `status="compensated"`.
3. If any item reports `compensation_failed` or `partial_reconciled`, follow itemized record IDs with the product owner and attach the forensic `trace_id` report to the incident ticket.

## 3. Drill Cadence & Recovery Verification

Run the automated incident drill test (`backend/tests/security/test_readiness_compliance_and_incident_drill.py`) before every production release to confirm `< 5m` end-to-end containment and complete redacted forensic reconstruction.

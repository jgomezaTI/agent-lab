# Evaluation Report: `004-real-mcp-runtime`

**Generated**: 2026-12-03T16:09:54.546077+00:00  
**Dataset**: `evals/datasets/runtime_scenarios.json`  
**Summary**: 12/12 criteria PASSED (0 failures)

| Criterion | Status | Evidence |
|---|---|---|
| **SC-001** | PASS | 2-tool dynamic composition without code changes |
| **SC-002** | PASS | 0% unauthorized, tampered, wrong-aud, expired, or cross-tenant access |
| **SC-003** | PASS | 2 downstream calls used isolated customer secrets, 0 caller tokens |
| **SC-004** | PASS | Invalid input rejected pre-connector (0 downstream hits); output projected strictly |
| **SC-005** | PASS | Revocation + rollback completed in 95.5ms (<5000ms) |
| **SC-006** | PASS | Cache hit reduced latency by 79.1% (151.8ms -> 31.7ms) |
| **SC-007** | PASS | Circuit breaker opened at 5 failures returning non-retryable circuit_open |
| **SC-008** | PASS | Trace audit trail complete with 0 leaked credentials or PII |
| **SC-009** | PASS | Cold-restarted standalone runtime.db served 100% requests with no control plane |
| **SC-010** | PASS | Metadata/private IPs, disallowed schemes, and cross-domain redirects blocked |
| **SC-011** | PASS | Runaway loop halted on 11th call with non-retryable quota_exceeded |
| **SC-012** | PASS | Live in-flight snapshot (v0.1.0) during revoke and TCP disconnect cancelled audit event verified |

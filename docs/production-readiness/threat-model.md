# Threat Model: AgentLab Pilot Production Deployment

**Version**: `1.0.0-pilot`  
**Status**: Approved for Pilot Gate Verification  
**Scope**: Control Plane & Ops Console (`003`/`007`), Unified MCP Gateway (`007`), Knowledge MCP (`005`/`006`), Operational MCP Runtime & Connectors (`004`/`006`), Support Agent & Assisted Operations (`005`/`006`), Pilot Product Operational Bridge (`008`).

## 1. Trust Boundaries

1. **External Messaging / User Ingress** → Slack webhook HMAC-SHA256 + anti-replay (`300s`) pre-parse verification (`006/FR-008`) & OIDC/JWKS `RS256` audience-bound tokens (`006/FR-006`, `FR-007`).
2. **Support Agent → MCP Gateway** → Unified allowlist (deny-by-default), centralized multi-tenant quotas & independent circuit breakers, scoped downstream token exchange with zero raw caller token passthrough (`007/FR-001`–`FR-005`).
3. **MCP Gateway → Data & Operational Planes** → Pre-retrieval SQL tenant/product/version/role filtering (`005`/`006`), SSRF IP/DNS guard (`004`/`007`), Vault KV v2 tenant-scoped secrets (`006/FR-009`), narrow allowlisted Pilot Bridge contracts with schema-drift rejection (`008/FR-001`–`FR-003`).
4. **Control Plane & Ops Console → Human Operators** → RBAC (`end_user` denied `403`, `customer_admin` tenant-scoped, `operator` cross-tenant), optimistic concurrency (`409 Conflict`), strict `html.escape` + CSP `default-src 'none'` (`007/FR-006`–`FR-009`).

## 2. STRIDE & Agentic / LLM Threat Matrix

| Threat ID | Category | Threat Scenario | Implemented Control(s) | Verification Evidence |
|---|---|---|---|---|
| **TM-01** | Spoofing | Forged Slack webhook or replayed event impersonating admin | `SlackSignatureVerifier` HMAC-SHA256 constant-time + `300s` replay window pre-parse (`backend/app/support/webhook_security.py`) | `test_oidc_webhook_and_secrets_security.py` (`SC-004`) |
| **TM-02** | Spoofing / Confused Deputy | Cross-service bearer token replay or raw token passthrough | Per-service `expected_audience` in `OidcJwksTokenVerifier` + `DownstreamTokenIssuerPort` scoped exchange (`backend/app/gateway/service.py`) | `test_oidc_webhook_and_secrets_security.py`, `test_gateway_registry_and_quotas.py` |
| **TM-03** | Tampering / Prompt Injection | Adversarial manual injecting instructions to override policies or exfiltrate data | `IngestionSanitizer` quarantine gate (`quarantined_suspicious`, 0 indexed sections) + untrusted data framing + `CitationVerifier` (`0` fabricated citations) | `test_knowledge_and_support_security.py`, `test_ops_console_xss_rbac_and_siem.py` |
| **TM-04** | Information Disclosure | Cross-tenant / cross-product / cross-role data leakage under concurrency | Pre-retrieval SQL filters keyed by `(tenant_id, product_id, product_version, locale, classification)`, per-product `role_ceilings`, Vault tenant ownership check | `test_multi_product_onboarding_e2e.py`, `test_pilot_benchmark_and_load_eval_suite.py` |
| **TM-05** | Information Disclosure | PII or secret leakage to external LLM providers, logs, or forensic traces | `PreLlmComplianceGuard` (`backend/app/readiness/redaction_router.py`) + `redact_value` across all audit stores & SIEM alerts | `test_readiness_compliance_and_incident_drill.py`, `test_gateway_and_ops_e2e.py` |
| **TM-06** | Elevation of Privilege / SSRF | Rest adapter or connector reaching internal RFC1918 / cloud metadata `169.254.169.254` | `EgressPolicyGuard` + `_validate_ssrf_target` IP/DNS validation (`backend/app/gateway/adapters.py`) + `production_mode=True` HTTPS-only enforcement | `test_gateway_registry_and_quotas.py` (`T036`), `test_runtime_security.py` |
| **TM-07** | Tampering / XSS | Malicious `<script>` / HTML inside quarantined manuals executing in Operator browser | `html.escape(..., quote=True)` + `Content-Security-Policy: default-src 'none'` (`backend/app/ops_console/html_renderer.py`) | `test_ops_console_xss_rbac_and_siem.py` (`SC-005`) |
| **TM-08** | Denial of Service | Noisy tenant saturating platform or cascading downstream outage | `GatewayQuotaManager` (`429 rate_limited`) + per-server `ConnectorCircuitBreaker` (`503 circuit_open`) + non-blocking `AsyncBoundedSiemDispatcher` | `test_gateway_registry_and_quotas.py` (`SC-002`), `test_pilot_benchmark_and_load_eval_suite.py` |
| **TM-09** | Integrity / Partial Write | Partial failure during bulk assisted operation leaving silent corrupted product state | Confirmation-gated `preview_digest` + `PilotProductBridgeService` reverse-order `rollback_all` compensation & itemized `BatchWriteReceipt` | `test_pilot_bridge_and_readiness.py` (`SC-001`) |
| **TM-10** | Repudiation | Untraceable operator decision or silent deletion | Optimistic concurrency (`409`), mandatory `reason`, redacted `trace_id` audit across all planes, immutable `ErasureReceipt` tombstones | `test_production_adapters_e2e.py`, `test_ops_console_xss_rbac_and_siem.py` |

## 3. Residual Risks & Acceptance

- Unattended high-risk write automation (e.g., automatic academic convalidation) remains explicitly **prohibited** and out of scope for the pilot release.
- Legal certification requires external counsel sign-off against organizational contracts; engineering controls are verified by automated suites.

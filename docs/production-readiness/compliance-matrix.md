# Privacy & Regulatory Compliance Matrix: AgentLab Pilot

**Version**: `1.0.0-pilot`  
**Status**: Approved for Pilot Gate Verification  
**Scope**: Country/region, sector, data classification, retention windows, pre-LLM redaction, and cross-border data-residency controls (`006/FR-010`, `FR-011`, `008/FR-004`, `FR-011`).

## 1. Jurisdictional & Sector Obligations

| Country / Region | Applicable Framework | Sector Scope | Primary Engineering Controls |
|---|---|---|---|
| **Chile (`CL`)** | Ley 21.719 (Protección de Datos Personales) | EdTech / Higher Education & Enterprise SaaS | Purpose-bound access, explicit `operator`-gated right-to-erasure (`POST /v1/support/erasure/execute`) with redacted `ErasureReceipt` tombstone, pre-LLM RUT/email/phone redaction (`PreLlmComplianceGuard`). |
| **European Union (`EU`)** | GDPR (Regulation 2016/679) | Cross-border institutional customers | Strict `eu` data-residency enforcement (`allowed_regions=("eu",)`), data minimization, configurable `audit_retention_days` (`90..365`), `1h` short-term thread memory TTL, zero PII in logs/tombstones. |
| **United States (`US`)** | FERPA / CCPA | Educational records & consumer support | Strict `end_user` self-only entity/grade visibility, `us` region pinning, deny-by-default third-party query blocking, zero training on customer data. |

## 2. Data Classification, Retention & External LLM Egress Policy

| Data Class | Examples | Max Role Visibility | Retention Window (Default) | External LLM Allowed? | Pre-LLM Redaction Required? |
|---|---|---|---|---|---|
| **`public`** | General user manuals, academic calendar dates | `end_user`, `customer_admin`, `operator` | Active lifecycle (`retired` purged after `30d`) | Yes (within allowed regions) | Yes (secrets/PII stripped) |
| **`internal`** | Institutional procedures, support playbooks | `customer_admin`, `operator` | Active lifecycle (`retired` purged after `30d`) | Yes (within allowed regions) | Yes (secrets/PII stripped) |
| **`confidential`** | Student grades, enrollment status, operational previews | `customer_admin`, `operator` (or `end_user` self-only via narrow tool) | Thread memory `1h`; expired previews `7d`; audit `90d` | Yes only in approved region (`CL`: `latam`/`us`; `EU`: `eu`; `US`: `us`) | Mandatory (`redact_text` + national ID masking) |
| **`restricted`** | Credentials, signing keys, raw government IDs, sensitive legal records | Never returned to LLM or end users | Secrets stored only in Vault (`30s` in-memory cache, `0` disk persistence) | **No (`allow_external_llm=False`, fail-closed)** | Mandatory block prior to LLM call |

## 3. Compliance Verification Mapping

- Automated pre-LLM routing & redaction verified in `backend/app/readiness/redaction_router.py` and `backend/tests/security/test_readiness_compliance_and_incident_drill.py`.
- Retention sweeps & tenant/user physical erasure verified in `backend/app/support/retention.py` and `backend/tests/integration/test_production_adapters_e2e.py`.

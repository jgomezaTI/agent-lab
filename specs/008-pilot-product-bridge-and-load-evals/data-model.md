# Data Model: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Feature**: `008-pilot-product-bridge-and-load-evals`  
**Date**: 2026-12-09  
**Contracts**: [contracts/](./contracts/)

## 1. Pilot Product Operational Bridge (`backend/app/pilot_bridge/`)

### 1.1 Read-Only Query Contracts (`FR-001`, `FR-002`)

Every query strictly requires composite `(tenant_id, product_id, actor_id, role, trace_id)` context and returns ONLY allowlisted fields (silent undeclared fields from upstream staging APIs are rejected fail-closed as `schema_drift_error`, `Edge Case 1`).

| DTO | Approved Fields | Forbidden / Notes |
|---|---|---|
| `EntityStateResponse` | `tenant_id`, `product_id`, `entity_id`, `entity_type`, `status`, `owner_actor_id`, `updated_at`, `summary_attributes` (allowlisted safe scalar map) | No PII/secrets/internal SQL IDs; undeclared top-level fields rejected. |
| `MilestoneDatesResponse` | `tenant_id`, `product_id`, `scope_id`, `milestones` (`[{milestone_id, label, due_at, status}]`), `timezone` | Strictly read-only. |
| `PendingItemsResponse` | `tenant_id`, `product_id`, `actor_id`, `items` (`[{item_id, category, title, status, due_at, documented_rule_ref}]`), `total_count` | Filtered strictly to caller's authorized visibility (`end_user` self-only; `customer_admin`/`operator` scoped to tenant). |

### 1.2 Confirmation-Gated Write & Compensating Rollback (`FR-003`, `SC-001`)

| Field (`BatchWriteReceipt`) | Type | Required | Constraints / Notes |
|---|---|---|---|
| `receipt_id` | `string` | Yes | `^bwr_[a-f0-9]{16}$`. |
| `trace_id` | `string` | Yes | Correlated request `trace_id`. |
| `tenant_id` | `string` | Yes | Tenant boundary. |
| `product_id` | `string` | Yes | Product boundary. |
| `preview_id` | `string` | Yes | Confirmed preview reference (`len >= 4`). |
| `preview_digest` | `string` | Yes | `^[a-f0-9]{64}$` matching confirmed preview digest. |
| `compensation_policy` | `enum` | Yes | `rollback_all \| itemized_reconcile`. |
| `overall_status` | `enum` | Yes | `succeeded \| compensated \| partial_reconciled \| failed`. |
| `items` | `array<BatchWriteItemResult>` | Yes | Each item has `record_id`, `status` in `{succeeded, failed, compensated, compensation_failed}`, `previous_state_digest`, `error_summary`. |
| `occurred_at` | `string` | Yes | ISO-8601 UTC timestamp. |

**Write & Compensation State Machine**:
```text
confirmed batch ──▶ applying items[0..N]
all items ok ─────────────────────────▶ overall_status = "succeeded"
item[k] fails + rollback_all ─────────▶ compensate items[k-1..0] in reverse order
  └─ all compensated ─────────────────▶ overall_status = "compensated"
  └─ compensation error ──────────────▶ overall_status = "failed" (explicit reconciliation alert)
item[k] fails + itemized_reconcile ───▶ record succeeded/failed per item ▶ overall_status = "partial_reconciled"
```

---

## 2. Production Readiness Package & Pre-LLM Compliance Guard (`backend/app/readiness/`)

### 2.1 `ProductionReadinessPackage` (`FR-004`, `SC-002`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `release_version` | `string` | Yes | Semver string (e.g., `1.0.0-pilot`). |
| `product_id` | `string` | Yes | Target pilot product ID. |
| `threat_model_path` | `string` | Yes | Existing non-empty Threat Model doc with mapped controls. |
| `compliance_matrix_path` | `string` | Yes | Existing non-empty Compliance Matrix doc (country/sector/data class). |
| `incident_runbook_path` | `string` | Yes | Existing non-empty Incident Response & Emergency Recovery Runbook. |
| `mcp_separation_guide_path` | `string` | Yes | Existing non-empty MCP Separation Decision Matrix (`FR-010`). |
| `security_suite_passed` | `boolean` | Yes | MUST be `true` (`0` cross-tenant/classification/SSRF/XSS leaks). |
| `eval_report_path` | `string` | Yes | Existing passing evaluation report (`0` fabricated citations). |
| `signed_off_by` | `array<string>` | Yes | Non-empty reviewer sign-offs (security + product owner). |
| `created_at` | `string` | Yes | ISO-8601 UTC timestamp. |

### 2.2 `ComplianceRoutingRule` (`FR-011`, `Edge Case 4`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `country_code` | `string` | Yes | ISO-3166-1 alpha-2 (`CL`, `EU`, `US`, `*`). |
| `data_class` | `enum` | Yes | `public \| internal \| confidential \| restricted`. |
| `allow_external_llm` | `boolean` | Yes | If `false`, blocks external LLM egress fail-closed. |
| `allowed_regions` | `array<string>` | Yes | Permitted provider processing regions (e.g., `["us", "eu", "latam"]`). |
| `redact_pii_before_llm` | `boolean` | Yes | Enforces pre-LLM PII/secret stripping (`redact_text` + custom field masking). |

---

## 3. Multi-Model Benchmark & Load Evaluation Reports (`backend/app/evals/`)

### 3.1 `MultiModelBenchmarkReport` (`FR-005`, `FR-006`, `SC-004`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `benchmark_id` | `string` | Yes | `^bmk_[a-f0-9]{16}$`. |
| `dataset_id` | `string` | Yes | Reproducible dataset version identifier. |
| `status` | `enum` | Yes | `completed \| incomplete_budget_cap \| failed_safety_gate`. |
| `max_eval_budget_usd` | `number` | Yes | Strict evaluation spend cap (`> 0`). |
| `total_spend_usd` | `number` | Yes | MUST satisfy `total_spend_usd <= max_eval_budget_usd`. |
| `profiles` | `array<ModelBenchmarkMetrics>` | Yes | Per `(model_profile, prompt_version, index_version)`: `retrieval_recall`, `verified_citation_accuracy`, `fabricated_citations_count` (hard fail if `> 0`), `abstention_accuracy`, `prompt_injection_block_rate`, `p50_latency_ms`, `p95_latency_ms`, `avg_cost_per_turn_usd`, `autonomous_resolution_rate`, `escalation_rate`, `estimated_minutes_saved`, `cross_tenant_leaks` (hard fail if `> 0`). |
| `generated_at` | `string` | Yes | ISO-8601 UTC timestamp. |

### 3.2 `LoadConcurrencyReport` (`FR-007`, `SC-005`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `run_id` | `string` | Yes | `^load_[a-f0-9]{16}$`. |
| `concurrent_users` | `integer` | Yes | `>= 50` for full `SC-005` verification. |
| `total_requests` | `integer` | Yes | Total requests executed across all tenants/roles. |
| `healthy_requests` | `integer` | Yes | Requests belonging to non-saturated healthy tenants & upstreams. |
| `healthy_error_rate` | `number` | Yes | Target `< 0.01` (`< 1%`). |
| `p50_latency_ms` | `number` | Yes | Healthy-path p50 latency. |
| `p95_latency_ms` | `number` | Yes | Target `<= 8000.0` (`<= 8s`). |
| `p99_latency_ms` | `number` | Yes | Healthy-path p99 latency. |
| `quota_429_count` | `integer` | Yes | Observed quota rejections on saturated tenant. |
| `circuit_open_503_count` | `integer` | Yes | Observed circuit-breaker fast-fails on faulted upstream. |
| `retire_propagation_seconds` | `number` | Yes | Target `< 60.0` with `0` deadlocks (`Edge Case 5`). |
| `cross_scope_leak_count` | `integer` | Yes | MUST be `0` (`0%` cross-tenant/product/role leakage). |

---

## 4. Declarative Multi-Product Onboarding (`backend/app/onboarding/`)

### 4.1 `ProductOnboardingManifest` (`FR-008`–`FR-010`, `SC-006`)

| Field | Type | Required | Constraints / Notes |
|---|---|---|---|
| `product_id` | `string` | Yes | `^[a-z0-9][a-z0-9_.-]{2,63}$` unique product slug. |
| `tenant_id` | `string` | Yes | Owning tenant boundary (composite isolation key `(tenant_id, product_id)`). |
| `display_name` | `string` | Yes | Product display name (`len >= 2`). |
| `isolation_tier` | `enum` | Yes | `shared_operational_mcp \| dedicated_product_mcp`. |
| `role_ceilings` | `object` | Yes | Map of `role -> array<classification>` (e.g., `end_user: ["public"]`, `customer_admin: ["public", "internal", "confidential"]`). |
| `manuals` | `array<object>` | Yes | Declarative list of manuals (`document_id`, `product_version`, `locale`, `title`, `classification`, `source_format`, `content_markdown`). |
| `gateway_server` | `object` | Yes | Allowlisted server registration (`server_id`, `transport_type`, `target_audience`, `endpoint_url`, `allowed_tools`). |
| `capabilities` | `array<object>` | Yes | Declarative capability specs registered under `gateway_server`. |
| `quota_policy` | `object` | No | Optional default quota policy for `(tenant_id, product_id)`. |

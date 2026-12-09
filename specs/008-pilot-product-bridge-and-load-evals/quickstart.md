# Quickstart & Validation Guide: Real Pilot Product Bridge, Live Multi-Model Load Evaluation & Multi-Product Scaling

**Feature**: `008-pilot-product-bridge-and-load-evals`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python 3.12+ virtual environment (`.venv/bin/pytest`) with zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`).
- Optional live LLM API keys (`OPENAI_API_KEY`, `GEMINI_API_KEY`, or `ANTHROPIC_API_KEY`) only when running live paid provider comparisons; offline deterministic profiles run by default in CI.

## 1. Contract & Schema Validation

Validate canonical JSON Schema 2020-12 and OpenAPI 3.1 contracts (`pilot-bridge-contract.openapi.json`, `production-readiness-package.schema.json`, `product-onboarding-manifest.schema.json`, `multi-model-benchmark-report.schema.json`):

```bash
.venv/bin/pytest backend/tests/contract/test_pilot_bridge_and_readiness_contracts.py -v
```

**Expected**: `100%` pass and byte-for-byte parity between `specs/008-pilot-product-bridge-and-load-evals/contracts/` and `contracts/`.

## 2. Pilot Product Operational Bridge & Compensating Rollback (`SC-001`)

Verify narrow read-only queries (`get_entity_state`, `get_milestone_dates`, `list_pending_items`), undeclared-field schema-drift rejection, standalone WSGI HTTP bridge behind `McpGatewayService`, and `rollback_all` / `itemized_reconcile` compensation on partial batch failures:

```bash
.venv/bin/pytest backend/tests/unit/test_pilot_bridge_and_readiness.py -v
```

**Expected**: `0` unapproved fields returned; `100%` simulated partial batch failures execute documented compensating rollbacks with traceable `BatchWriteReceipt`s.

## 3. Production Readiness Gate, Pre-LLM Compliance Guard & Incident Drill (`SC-002`, `SC-003`)

Verify automated release-gate blocking when any mandatory artifact is absent, pre-LLM PII redaction & regional residency routing, and simulated `< 5m` emergency revocation / credential rotation / manual retirement drill:

```bash
.venv/bin/pytest backend/tests/security/test_readiness_compliance_and_incident_drill.py -v
```

**Expected**: Missing any required artifact blocks release promotion `100%` of the time; emergency incident drill completes containment in `< 5m` with a complete redacted forensic timeline.

## 4. Multi-Product Declarative Onboarding & Composite `(tenant_id, product_id)` Isolation (`SC-006`)

Verify onboarding a second product (`campus_finance` alongside `portal_edu`) purely via declarative `ProductOnboardingManifest` with identical record IDs (`doc_shared_001`, `ent_1001`, `usr_1001`) and `0` modifications to core Support Agent code:

```bash
.venv/bin/pytest backend/tests/integration/test_multi_product_onboarding_e2e.py backend/tests/integration/test_runtime_boundary.py -v
```

**Expected**: `0%` cross-product data or citation leakage; AST boundary confirms `pilot_bridge/` never imports control-plane or `support/` modules.

## 5. Multi-Model Benchmark, Sustained 50-User Concurrency Load & Full `SC-001`–`SC-006` Report (`SC-004`, `SC-005`)

```bash
.venv/bin/pytest backend/tests/evals/test_pilot_benchmark_and_load_eval_suite.py -v
.venv/bin/pytest -q
```

**Expected**:
- `evals/reports/008-multi-model-benchmark.md` generated (`>= 95%` verified citations, `0` fabricated citations, `100%` prompt-injection blocking, strict budget cap respected, operational minutes saved calculated).
- `evals/reports/008-load-concurrency.md` generated (`>= 50` concurrent simulated users, `p95 <= 8s`, `< 1%` healthy error rate, `0%` cross-tenant/product/role leakage, live `retire_version` propagation `< 60s` with `0` deadlocks).
- `evals/reports/008-pilot-product-bridge-and-load-evals.md` generated with **`6/6` `SC-001`–`SC-006` PASS**.
- `0` regressions across the entire `001`–`008` test suite.

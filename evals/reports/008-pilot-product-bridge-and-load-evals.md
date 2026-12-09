# Evaluation Report: `008-pilot-product-bridge-and-load-evals`

**Generated**: 2026-12-09T18:58:41.145170+00:00  
**Datasets & Manifests**: `evals/datasets/pilot_live_benchmark.json`, `configs/products/campus_finance.manifest.json`  
**Companion Reports**: `evals/reports/008-multi-model-benchmark.md`, `evals/reports/008-load-concurrency.md`  
**Summary**: 6/6 criteria PASSED (0 failures)

| Criterion | Status | Evidence |
|---|---|---|
| **SC-001** | PASS | Pilot Bridge read/write verified; schema drift fail-closed; rollback_all compensated (bwr_43f4d631d35abb79) |
| **SC-002** | PASS | ProductionReadinessGate passed 100% of required artifacts/sign-offs against 008 report; PreLlmComplianceGuard redacted PII |
| **SC-003** | PASS | Emergency containment (Gateway revocation + faulty manual retirement) completed in 0.2ms (< 5m SLA) |
| **SC-004** | PASS | 2 profiles compared (bmk_874c3eba7489dddf); >=95% verified citations, 0 fabricated, 100% injection block, spend=$0.02158 |
| **SC-005** | PASS | 50 concurrent users; p95=77.6ms (<=8000ms); err=0.00%; 429=10; 503=12; retire=0.056s; 0 leaks/deadlocks |
| **SC-006** | PASS | Declarative onboarding of 'campus_finance' (dedicated_product_mcp) with 0 core agent edits & 0% cross-product leakage |

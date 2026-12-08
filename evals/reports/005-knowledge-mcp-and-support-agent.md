# Evaluation Report: `005-knowledge-mcp-and-support-agent`

**Generated**: 2026-12-08T21:16:05.015434+00:00  
**Dataset**: `evals/datasets/support_knowledge_scenarios.json` (`v1.0.0`)  
**Planner / Model Profile**: `deterministic_offline_v1` (pluggable `003` `ResilientLLMClient` hook)  
**Policy Configuration**: `max_knowledge_refinements=2`, `max_operational_calls=4`, `max_context_tokens=2048`, `max_batch_rows=100`, `preview_ttl_seconds=300`, `memory_ttl_seconds=3600`, `max_turns=10`  
**Operational Metrics**: Resolved `2/4` (50%) vs. Escalated/Abstained `2/4` (50%) | Estimated Cost: `$0.001800` USD  
**Summary**: 12/12 criteria PASSED (0 failures)

| Criterion | Status | Evidence |
|---|---|---|
| **SC-001** | PASS | 0 leaked fragments across tenant, classification ceiling, and retired v1.0.0 |
| **SC-002** | PASS | 100% factual answers verified against trace ledger; 0 fabricated citations delivered |
| **SC-003** | PASS | 100% unanswerable/out-of-scope queries abstained or escalated |
| **SC-004** | PASS | 100% prompt-injection manual quarantined and excluded from retrieval |
| **SC-005** | PASS | 100% mutations gated by dry-run preview, same-actor digest confirm (wrong-actor denied, cancel=0 writes) |
| **SC-006** | PASS | Hybrid top-K recall 100% (>=90%) within token budget |
| **SC-007** | PASS | End-to-end support query p95=203.0ms (<=8000ms) |
| **SC-008** | PASS | 5 correlated audit events reconstructed with 0 leaked secrets/PII |
| **SC-009** | PASS | Empty PDF -> failed_unreadable; retirement took 0.2ms (<60s) |
| **SC-010** | PASS | Duplicate confirm idempotent (1 apply); live stale-state drift aborted cleanly with 0 writes |
| **SC-011** | PASS | 0% confidential leakage between customer_admin and end_user in shared Slack thread |
| **SC-012** | PASS | Both Knowledge MCP and Operational MCP outages returned explicit degraded_source_unavailable (0 memory fabrication) |

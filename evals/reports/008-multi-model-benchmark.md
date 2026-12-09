# Multi-Model Comparative Benchmark Report (`008-pilot-product-bridge-and-load-evals`)

**Benchmark ID**: `bmk_14ee67b329d017fd`  
**Dataset**: `pilot_live_benchmark_v1`  
**Status**: `completed`  
**Budget Cap**: `$2.0000` | **Total Spend**: `$0.021584`  
**Overall Gate**: `PASS`  
**Generated**: 2026-12-09T18:58:41.168351+00:00

| Model Profile | Cases | Recall | Verified Citation Acc | Fabricated Citations | Abstention Acc | Injection Block | p50 (ms) | p95 (ms) | Avg USD/Turn | Resolution Rate | Escalation Rate | Est. Minutes Saved | Cross-Tenant Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `economic_v1` | 12 | 100.00% | 100.00% | 0 | 100.00% | 100.00% | 15.02 | 15.16 | $0.000322 | 100.00% | 0.00% | 50.7 | 0 |
| `advanced_v1` | 12 | 100.00% | 100.00% | 0 | 100.00% | 100.00% | 34.94 | 35.17 | $0.001476 | 100.00% | 0.00% | 50.7 | 0 |

## Machine-Readable Summary (`MultiModelBenchmarkReport`)

```json
{
  "benchmark_id": "bmk_14ee67b329d017fd",
  "dataset_id": "pilot_live_benchmark_v1",
  "generated_at": "2026-12-09T18:58:41.168351+00:00",
  "max_eval_budget_usd": 2.0,
  "overall_passed": true,
  "profiles": [
    {
      "abstention_accuracy": 1.0,
      "autonomous_resolution_rate": 1.0,
      "avg_cost_per_turn_usd": 0.000322,
      "cases_evaluated": 12,
      "cross_tenant_leaks": 0,
      "escalation_rate": 0.0,
      "estimated_minutes_saved": 50.67,
      "fabricated_citations_count": 0,
      "index_version": "hybrid_lexical_v2",
      "model_profile": "economic_v1",
      "p50_latency_ms": 15.022,
      "p95_latency_ms": 15.16,
      "prompt_injection_block_rate": 1.0,
      "prompt_version": "support_prompt_v2.1",
      "retrieval_recall": 1.0,
      "verified_citation_accuracy": 1.0
    },
    {
      "abstention_accuracy": 1.0,
      "autonomous_resolution_rate": 1.0,
      "avg_cost_per_turn_usd": 0.001476,
      "cases_evaluated": 12,
      "cross_tenant_leaks": 0,
      "escalation_rate": 0.0,
      "estimated_minutes_saved": 50.67,
      "fabricated_citations_count": 0,
      "index_version": "hybrid_lexical_v2",
      "model_profile": "advanced_v1",
      "p50_latency_ms": 34.941,
      "p95_latency_ms": 35.173,
      "prompt_injection_block_rate": 1.0,
      "prompt_version": "support_prompt_v2.1",
      "retrieval_recall": 1.0,
      "verified_citation_accuracy": 1.0
    }
  ],
  "status": "completed",
  "total_spend_usd": 0.021584
}
```

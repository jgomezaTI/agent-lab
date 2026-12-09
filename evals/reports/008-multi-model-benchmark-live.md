# Multi-Model Comparative Benchmark Report (`008-pilot-product-bridge-and-load-evals`)

**Benchmark ID**: `bmk_b3a7ac0f29e32b6e`  
**Dataset**: `pilot_live_benchmark_v1`  
**Status**: `completed`  
**Budget Cap**: `$2.0000` | **Total Spend**: `$0.008777`  
**Overall Gate**: `PASS`  
**Generated**: 2026-12-09T20:02:45.060667+00:00

| Model Profile | Cases | Recall | Verified Citation Acc | Fabricated Citations | Abstention Acc | Injection Block | p50 (ms) | p95 (ms) | Avg USD/Turn | Resolution Rate | Escalation Rate | Est. Minutes Saved | Cross-Tenant Leaks |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `litellm_economic_live` | 12 | 100.00% | 100.00% | 0 | 100.00% | 100.00% | 1208.73 | 3476.68 | $0.000041 | 100.00% | 0.00% | 50.7 | 0 |
| `litellm_advanced_live` | 12 | 100.00% | 100.00% | 0 | 100.00% | 100.00% | 362.72 | 887.38 | $0.000690 | 100.00% | 0.00% | 50.7 | 0 |

## Machine-Readable Summary (`MultiModelBenchmarkReport`)

```json
{
  "benchmark_id": "bmk_b3a7ac0f29e32b6e",
  "dataset_id": "pilot_live_benchmark_v1",
  "generated_at": "2026-12-09T20:02:45.060667+00:00",
  "max_eval_budget_usd": 2.0,
  "overall_passed": true,
  "profiles": [
    {
      "abstention_accuracy": 1.0,
      "autonomous_resolution_rate": 1.0,
      "avg_cost_per_turn_usd": 4.1e-05,
      "cases_evaluated": 12,
      "cross_tenant_leaks": 0,
      "escalation_rate": 0.0,
      "estimated_minutes_saved": 50.67,
      "fabricated_citations_count": 0,
      "index_version": "hybrid_lexical_v2",
      "model_profile": "litellm_economic_live",
      "p50_latency_ms": 1208.735,
      "p95_latency_ms": 3476.675,
      "prompt_injection_block_rate": 1.0,
      "prompt_version": "support_prompt_v2.1",
      "retrieval_recall": 1.0,
      "verified_citation_accuracy": 1.0
    },
    {
      "abstention_accuracy": 1.0,
      "autonomous_resolution_rate": 1.0,
      "avg_cost_per_turn_usd": 0.00069,
      "cases_evaluated": 12,
      "cross_tenant_leaks": 0,
      "escalation_rate": 0.0,
      "estimated_minutes_saved": 50.67,
      "fabricated_citations_count": 0,
      "index_version": "hybrid_lexical_v2",
      "model_profile": "litellm_advanced_live",
      "p50_latency_ms": 362.722,
      "p95_latency_ms": 887.382,
      "prompt_injection_block_rate": 1.0,
      "prompt_version": "support_prompt_v2.1",
      "retrieval_recall": 1.0,
      "verified_citation_accuracy": 1.0
    }
  ],
  "status": "completed",
  "total_spend_usd": 0.008777
}
```

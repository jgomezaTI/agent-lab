# Multi-Tenant Concurrency & Load Evaluation Report (`008-pilot-product-bridge-and-load-evals`)

**Run ID**: `load_e8fd086d1daa815c`  
**Concurrent Users**: `50`  
**Overall Gate (`SC-005`)**: `PASS`  
**Generated**: 2026-12-09T18:58:41.298025+00:00

| Metric | Observed Value | Threshold (`SC-005`) | Status |
|---|---:|---:|---|
| Concurrent Simulated Users | 50 | >= 50 | PASS |
| Total Requests | 100 | > 0 | PASS |
| Healthy Path Requests | 76 | > 0 | PASS |
| Healthy Path Error Rate | 0.0000% | < 1.00% | PASS |
| Latency p50 | 34.36 ms | Informational | INFO |
| Latency p95 | 73.81 ms | <= 8000 ms | PASS |
| Latency p99 | 77.74 ms | Informational | INFO |
| Saturated Tenant Quota Rejections (`429`) | 10 | > 0 | PASS |
| Isolated Upstream CB Rejections (`503`) | 12 | > 0 | PASS |
| Live `retire_version` Propagation | 0.0532 s | < 60 s | PASS |
| SQLite / Lock Deadlocks | 0 | 0 | PASS |
| Cross-Tenant / Product / Role Leaks | 0 | 0 | PASS |

## Machine-Readable Summary (`LoadConcurrencyReport`)

```json
{
  "circuit_open_503_count": 12,
  "concurrent_users": 50,
  "cross_scope_leak_count": 0,
  "healthy_error_rate": 0.0,
  "healthy_requests": 76,
  "p50_latency_ms": 34.357,
  "p95_latency_ms": 73.809,
  "p99_latency_ms": 77.74,
  "quota_429_count": 10,
  "retire_propagation_seconds": 0.0532,
  "run_id": "load_e8fd086d1daa815c",
  "total_requests": 100
}
```

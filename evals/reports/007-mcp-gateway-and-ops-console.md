# Evaluation Report: `007-mcp-gateway-and-ops-console`

**Generated**: 2026-12-09T16:35:58.279513+00:00  
**Dataset**: `evals/datasets/gateway_and_ops_scenarios.json` (`v1.0.0`)  
**Planes Verified**: `control-plane-ops-console`, `mcp-gateway`, `knowledge-mcp`, `operational-mcp-runtime`, `support-agent`  
**Summary**: 7/7 criteria PASSED (0 failures)

| Criterion | Status | Evidence |
|---|---|---|
| **SC-001** | PASS | 100% allowlisted MCP/internal tools discovered & invoked; shadow server blocked 403 pre-connection |
| **SC-002** | PASS | cust_alpha quota saturated (429) & srv_flaky CB open (503) with 0 impact on cust_beta & healthy servers |
| **SC-003** | PASS | end_user blocked 403; quarantined doc remediated & published with 409 double-transition guard |
| **SC-005** | PASS | 0 unescaped <script>/HTML payloads in /ops; strict CSP default-src 'none' enforced |
| **SC-004** | PASS | Cross-plane trace reconstructed in 0.2ms (<2s) across 3 planes; foreign tenant 404 |
| **SC-006** | PASS | Tool & server revocations took effect in 0.6ms (<5s, 0 restarts) |
| **SC-007** | PASS | 4/4 critical SIEM alert categories exported; sink outage non-blocking (0.02ms); 5/5 deploy planes ready |

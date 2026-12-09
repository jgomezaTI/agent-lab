# Quickstart & Validation Guide: Unified MCP Gateway, Tool Registry & Governance Operations Console

**Feature**: `007-mcp-gateway-and-ops-console`  
**Contracts**: [contracts/](./contracts/) | **Data Model**: [data-model.md](./data-model.md)

## Prerequisites

- Python 3.12+ virtual environment (`.venv/bin/pytest`) with zero mandatory third-party dependencies (`pyproject.toml` `dependencies = []`).
- Optional container runtime (`docker compose`) if validating live multi-container staging deployment via `deploy/docker-compose.yml`.

## 1. Contract & Schema Validation

Validate canonical JSON Schema 2020-12 definitions (`gateway-server.schema.json`, `security-alert.schema.json`, `correlated-trace.schema.json`) and OpenAPI 3.1 (`gateway-and-ops-api.openapi.json`):

```bash
.venv/bin/pytest backend/tests/contract/test_gateway_and_ops_contracts.py -v
```

**Expected**: `100%` pass; `specs/007-mcp-gateway-and-ops-console/contracts/` matches `contracts/` byte-for-byte.

## 2. Unified MCP Gateway, Multi-Transport & Quota Isolation (`SC-001`, `SC-002`, `SC-006`)

Run unit tests verifying MCP/REST/internal capability discovery & invocation, shadow-server blocking, tenant quota saturation isolation, independent circuit breakers, and immediate (`< 5s`) runtime revocation:

```bash
.venv/bin/pytest backend/tests/unit/test_gateway_registry_and_quotas.py -v
```

**Expected**:
- Allowed MCP, REST, and internal tools discovered and invoked identically.
- Unregistered servers and disabled tools blocked pre-connection (`403` / `503`).
- Tenant A quota saturation returns `429 rate_limited` with `retry_after_seconds` while Tenant B remains `200 OK`.
- Revoking a server immediately blocks the next call without restart.

## 3. Operations Console RBAC, Optimistic Concurrency, XSS & SIEM Security (`SC-003`, `SC-005`, `SC-007`)

Run security tests verifying `end_user` denial (`403`), `customer_admin` tenant scoping, double-transition `409 Conflict`, `<script>`/`onerror` plain-text HTML escaping + strict CSP headers, and non-blocking SIEM alerting under external sink outage:

```bash
.venv/bin/pytest backend/tests/security/test_ops_console_xss_rbac_and_siem.py -v
```

**Expected**:
- `0` unescaped `<script>` or active HTML tags in rendered `/ops` pages.
- `409 Conflict` returned on stale `expected_version_token`.
- SIEM alerts emitted for seeded anomalies while unreachable SIEM sink adds `0` blocking failures to live support requests.

## 4. End-to-End Cross-Plane Integration & Forensic Trace Correlation (`SC-004`)

Run the E2E suite linking `AutonomousSupportAgent` → `McpGatewayService` → `KnowledgeMCP` + `OperationalMCP` → `OpsConsoleService` forensic trace viewer + multi-plane health probes:

```bash
.venv/bin/pytest backend/tests/integration/test_gateway_and_ops_e2e.py backend/tests/integration/test_runtime_boundary.py -v
```

**Expected**:
- Full cross-plane timeline reconstructed by `trace_id` in `< 2s` with `0` unredacted secrets and `0` cross-tenant trace disclosures.
- AST boundary test confirms `gateway/` and `observability/` never import control-plane or `ops_console` modules.

## 5. Reproducible `SC-001`–`SC-007` Evaluation Report & Full Regression

```bash
.venv/bin/pytest backend/tests/evals/test_gateway_and_ops_eval_suite.py -v
.venv/bin/pytest -q
```

**Expected**:
- `evals/reports/007-mcp-gateway-and-ops-console.md` generated with **`7/7` `SC-001`–`SC-007` PASS**.
- `0` regressions across all `001`–`007` suites.

## 6. Multi-Plane Local/Staging Packaging Check (`FR-011`)

Validate deployment manifests (`deploy/Dockerfile`, `deploy/docker-compose.yml`, `deploy/network-policies.yaml`) and health/metrics endpoints:

```bash
python3 -m deploy.entrypoints --check
```

**Expected**: All 5 planes (`control-plane-ops-console`, `mcp-gateway`, `knowledge-mcp`, `operational-mcp-runtime`, `support-agent`) expose `/health/live`, `/health/ready`, and `/metrics`.

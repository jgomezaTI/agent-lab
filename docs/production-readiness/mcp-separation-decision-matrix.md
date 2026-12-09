# MCP Separation Decision Matrix & Dedicated Product Operations MCP Template (`FR-010`)

**Version**: `1.0.0-pilot`  
**Purpose**: Establish objective architectural criteria deciding when an additional product shares a multi-product Operational MCP (`shared_operational_mcp`) versus when it MUST be deployed as a dedicated Product Operations MCP (`dedicated_product_mcp`) behind the unified MCP Gateway (`007`).

## 1. Decision Criteria Matrix

| Criterion | Share Multi-Product Operational MCP (`shared_operational_mcp`) | Isolate into Dedicated Product Operations MCP (`dedicated_product_mcp`) |
|---|---|---|
| **Regulatory / Data-Residency Isolation** | Standard multi-tenant SaaS sharing same region & compliance tier | Strict sector/regional isolation (e.g., financial ledger, healthcare, sovereign cloud) |
| **Transactional Volume & Blast Radius** | Low-to-moderate read/write volume (`< 50 RPS` peak) | High throughput or latency-sensitive SLA where noisy neighbors are unacceptable |
| **Domain Complexity & Custom Workflows** | Fits generic parameterized REST connector bindings (`004`) | Requires bespoke business rules, multi-step compensating transactions, or custom auth/protocols |
| **Team Ownership & Release Cadence** | Maintained by central AgentLab platform team | Owned by an independent product engineering squad with separate deploy cadence |
| **Runtime Language / Performance Needs** | Python stdlib connector sufficient | Independent service (Python or Rust) needed for strict memory/CPU isolation |

**Rule**: If a product triggers **any 2 criteria** in the right column (or **any 1 regulatory/isolation criterion**), it MUST use `isolation_tier: "dedicated_product_mcp"` and register behind the unified `McpGatewayService` using its own `target_audience` and `NetworkPolicy`.

## 2. Composite Isolation Requirement (`FR-009`)

Regardless of tier (`shared_operational_mcp` or `dedicated_product_mcp`), every store, cache, thread memory key, assisted preview, and audit record MUST be keyed by composite `(tenant_id, product_id)` so colliding `document_id`, `entity_id`, or `actor_id` values across products can never leak.

## 3. Dedicated Product Operations MCP Contract Template

Every dedicated Product Operations MCP or Bridge MUST:
1. Validate audience-bound OIDC `RS256` tokens scoped exclusively to its own `target_audience` (never accepting gateway caller tokens directly).
2. Expose narrow, versioned JSON Schema 2020-12 / OpenAPI 3.1 endpoints (`additionalProperties: false`) rejecting undeclared fields fail-closed.
3. Implement compensating rollback or itemized reconciliation on every confirmation-gated write workflow.
4. Expose standardized `/health/live`, `/health/ready`, and `/metrics` endpoints and a dedicated Kubernetes `NetworkPolicy` allowing ingress solely from `mcp-gateway`.
5. Register declaratively via `ProductOnboardingManifest` (`contracts/product-onboarding-manifest.schema.json`) with **0 modifications** to `AutonomousSupportAgent`.

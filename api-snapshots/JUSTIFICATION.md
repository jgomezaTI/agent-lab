# API pública

Un cambio de exports en un `index.ts` actualiza el snapshot y deja aquí el archivo y el motivo.

## 014 MAS NestJS + React foundation and MCP catalog (specs/014-mas-nestjs-react-mcp-catalog-foundation)

- apps/api/src/modules/audit/index.ts: audit trail context, catalog-checked `@Audit` keys and the append-only repository used by every 014 module (AC-06).
- apps/api/src/modules/auth/index.ts: exposes the session guards/decorators that tenant-scoped modules consume (AC-01).
- apps/api/src/modules/audit-log/index.ts: new module, Actividad query/export API (AC-06).
- apps/api/src/modules/authz/index.ts: new module, CASL tenant ability and access-denied recorder (AC-01, AC-03).
- apps/api/src/modules/clients/index.ts: new module, customers/products/repositories (AC-02).
- apps/api/src/modules/mcp-catalog/index.ts: new module, MCP tool inventory (AC-05).
- apps/api/src/modules/repo-scanner/index.ts: new module, static repository scanner (AC-05).
- apps/api/src/modules/vault/index.ts: new module, write-only secret vault behind `SECRET_VAULT_PORT` (AC-04).
- apps/web/src/features/audit/index.ts: new feature, Actividad page (AC-06).
- apps/web/src/features/auth/index.ts: new feature, session gate, login and logout (AC-01, AC-07).
- apps/web/src/features/clients/index.ts: new feature, Clientes y Repositorios page (AC-02).
- apps/web/src/features/mcp-catalog/index.ts: new feature, Herramientas MCP page (AC-05).
- apps/web/src/features/vault/index.ts: new feature, Bóveda de Secretos page (AC-04).
- packages/contracts/src/audit/index.ts: 014 audit event catalog, result enum and response schemas (AC-06).
- packages/contracts/src/auth/index.ts: session/CSRF response schemas so the SPA parses without casts (AC-07).
- packages/contracts/src/catalog/index.ts: new contract, MCP tool schemas (AC-05).
- packages/contracts/src/clients/index.ts: new contract, customer/product/repository schemas (AC-02).
- packages/contracts/src/pagination/index.ts: new contract, shared pagination schemas.
- packages/contracts/src/problem/index.ts: new contract, RFC 9457 problem details (AC-01).
- packages/contracts/src/scanner/index.ts: new contract, scan snapshot schemas (AC-05).
- packages/contracts/src/vault/index.ts: new contract, write-only secret schemas (AC-04).
- apps/api/src/modules/prisma/index.ts: 014 review (M1/M2): `UnitOfWork` request transactions, `INCLUDE_DELETED` soft-delete opt-out, transaction types.
- packages/contracts/src/index.ts: 014 review (L5/M8): `API_VERSION` shared by OpenAPI and the MCP server; product lifecycle routes.

## 015 MCP tool factory and master-to-testing PR governance (specs/015-mcp-tool-factory-and-master-to-testing-prs)

- apps/api/src/modules/mcp-factory/index.ts: new module, change proposals, gate pipeline, ephemeral Git workspace and LiteLLM port (AC-01, AC-02, AC-05, AC-08).
- apps/api/src/modules/pr-governance/index.ts: new module, four-eyes approval, protected-branch guard and PR hosting port (AC-03, AC-04, AC-06).
- apps/api/src/modules/audit/index.ts: `maskPiiText` (PII masking without the metadata cap) for stored change requests.
- apps/api/src/modules/mcp-catalog/index.ts: `ProposedTool` for `registerFromProposal()` (AC-06).
- apps/api/src/modules/repo-scanner/index.ts: shared `contractChecks`/`sastFindings`/`secretFindings` so the factory gates reuse the 014 analyzer (no fork).
- packages/contracts/src/mcp-factory/index.ts: new contract, proposal schemas, gate rule codes and views.
- packages/contracts/src/pr-governance/index.ts: new contract, decision schema, feature-branch pattern and push guard.
- packages/contracts/src/catalog/index.ts: `featureBranch` on the MCP tool view.
- packages/contracts/src/index.ts: 015 routes, `API_VERSION` 0.15.0.
- api-snapshots refresh: 014 snapshots for web auth, clients, pagination and vault contracts had drifted from their barrels during the 014 review; rewritten with no 015 export change.
- apps/api/src/modules/mcp-factory/index.ts: `WorkspaceRequest` type for the deterministic e2e workspace double.
- apps/web/src/features/mcp-factory/index.ts: new feature, Fábrica MCP page plus the shared proposal list/detail and URL search hook (AC-01, AC-02, AC-08).
- apps/web/src/features/pr-governance/index.ts: new feature, Aprobaciones y PR page (AC-03, AC-06).
- apps/web/src/features/clients/index.ts: `useProducts`/`useRepositories` for the proposal form selects.

## 016 Jira webhook intake and AWS platform adapters (specs/016-jira-webhook-intake-and-aws-platform-adapters)

- apps/api/src/modules/jira-intake/index.ts: new module, connection-scoped Jira Automation webhook, routing rules, delivery history, dispatch to the factory and the Jira comment port (AC-01, AC-02).
- apps/api/src/modules/aws-secrets/index.ts: new module, SSM / Secrets Manager gateways and the tenant-prefix guard behind the vault store (AC-03).
- apps/api/src/modules/vault/index.ts: `BoundSecretRequest` so Jira connections check that both bound secrets are live, same customer, provider and host.
- apps/api/src/modules/authz/index.ts: `systemTenantContext` for the `system:jira-intake` principal (one customer, `mcp_factory:crear` only, never global).
- apps/web/src/features/integrations/index.ts: new feature, Integraciones page (AC-02, AC-03).
- packages/contracts/src/integrations/index.ts: new contract, webhook payload, connection/rule/delivery schemas, vault backends and status view.
- apps/api/src/modules/throttle/index.ts: `UnthrottledProbe` (probes skip the DB-backed throttler, review A1) and `RateLimiter` for the dedicated public-webhook bounds (review M6).
- apps/api/src/modules/vault/index.ts (round 2): `SecretBindingRegistry` port so Jira connections block revoking the secrets they use (review M5).

## 017 Drop-in knowledge MCP server (specs/017-dropin-knowledge-mcp-server)

- packages/knowledge-mcp/src/tools/custom/index.ts: new third deployable, empty registry for client custom tools (`knowledge_<cliente>_<accion>`), core tools stay fixed (FR-004).
- packages/contracts/src/knowledge-mcp/index.ts: new contract, core tool names, `clientId` pattern, Slide 10 compliance checks, register/list schemas and the server view (AC-06).
- apps/api/src/modules/knowledge-mcp/index.ts: new module, knowledge server registry with the Slide 10 compliance probe behind the `KNOWLEDGE_PROBE` port (AC-06).
- packages/contracts/src/index.ts: 017 routes, `API_VERSION` 0.17.0.
- packages/contracts/src/audit/index.ts: `knowledge_mcp.server_registered` and `knowledge_mcp.corpus_reindexed` audit events.

## 021 Depth and color (specs/021-depth-and-color)

- apps/web/src/icons/index.ts: central icon module on lucide-react (68dc9da, FR-010/FR-013), now exports `ICON_NAMES`, `Icon` and `IconProps`; the committed snapshot had stayed `[]` since 014.

## Security review remediation (Finding 3 — TOTP MFA enrollment)

- packages/contracts/src/auth/index.ts: `mfaConfirmSchema`, `mfaEnrollResponseSchema`, `MfaConfirm`, `MfaEnrollResponse`, and optional MFA flags on `SessionView` for admin TOTP MFA enrollment.

## 025 Automated GitHub MCP server repository provisioning (specs/025-mcp-repo-provisioning)

- packages/contracts/src/mcp-provisioning/index.ts: new contract barrel exporting provisioning request/job/response schemas, `MCP_REPO_NAME_PATTERN`, `isValidMcpRepoName`, `suggestMcpRepoName`, `DEFAULT_MCP_FORBIDDEN_PATHS`, `TEMPLATE_MODES`, `PROVISIONING_STATUSES`, `PROVISIONING_ERROR_CODES`, and `MCP_PROVISIONING_MESSAGES`.
- packages/contracts/src/problem/index.ts: additive optional `meta` record on `problemResponseSchema` and `502`/`504` entries in `PROBLEM_TITLES`.
- packages/contracts/src/vault/index.ts: `revokeBlockedByProvisioning` entry in `VAULT_MESSAGES`.
- apps/api/src/modules/clients/index.ts: re-exports `CustomersService` for org-default MCP credential inheritance in `McpProvisioningService`.
- apps/api/src/modules/mcp-provisioning/index.ts: new module barrel exporting `McpProvisioningModule`, `McpProvisioningService`, `GITHUB_PROVISIONING_PORT`, and `GitHubProvisioningPort`.

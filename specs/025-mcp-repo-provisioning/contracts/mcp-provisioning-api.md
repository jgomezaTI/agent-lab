# API Contracts: Automated GitHub MCP Server Repository Provisioning

**Feature**: `025-mcp-repo-provisioning`
**Base Prefix**: `/api/v1`

## 1. `POST /api/v1/products/{productId}/mcp-repository/provision`

- **Params**: `productIdParamSchema = z.object({ productId: z.uuid() }).strict()`.
- **Auth / CASL**: `@Can("repositorios:provisionar")` + `ProductsService.requireLive(tenant, "repositorios:provisionar", productId)` (404 on missing, soft-deleted product, soft-deleted parent customer, or foreign tenant).
- **Additional Secret Gate**: Providing explicit non-null `secretRefId` requires `ensureCustomer(tenant, "secretos:ver", product.customerId)`; omitting `secretRefId` or passing `null` inherits `Customer.mcpSecretRefId` when non-null (else `422 missing_org_credential`).
- **Audit**: `@NoAudit("emits per-phase mcp_provisioning.* AuditService lifecycle events outside a request transaction")` on controller; manual `AuditService.record` emission in short non-remote transactions (`mcp_provisioning.started`, `mcp_provisioning.succeeded` + `clients.repository_registered`, or `mcp_provisioning.conflict_blocked` / `mcp_provisioning.failed`).

### Request Body (`mcpProvisionRequestSchema.strict()`)
```json
{
  "githubOwner": "MAS-Consultores",
  "repoName": "mcp-enaex-sgdhabitat",
  "templateMode": "builtin",
  "templateRepo": null,
  "productionBranch": "master",
  "integrationBranch": "testing",
  "secretRefId": "44444444-4444-4444-8444-444444444444",
  "visibility": "private"
}
```
- `visibility`: `z.literal("private").default("private")` (rejects any non-`"private"` value or extra keys with `422`).
- `templateRepo`: required (`mcpTemplateRepoSchema`) when `templateMode === "github_template"`, ignored/null when `templateMode === "builtin"`.
- `productionBranch !== integrationBranch` (distinct, `BRANCH_PATTERN`).
- `secretRefId`: `z.uuid().nullable().optional()` (when `null` or omitted, inherits `Customer.mcpSecretRefId` without revealing UUID).

### Responses
- **`201 Created`** (`mcpProvisionResponseSchema`): `{ job: McpProvisioningJobView, repository: RepositoryView }`
- **`403 Forbidden`**: Caller lacks `repositorios:provisionar`, or supplied explicit non-null `secretRefId` without `secretos:ver` (`authz.access_denied`).
- **`404 Not Found`**: Product missing, soft-deleted, parent customer soft-deleted, or outside tenant scope.
- **`409 Conflict`** (`ConflictProblem` with `meta`):
  - `errors[0].code = "mcp_repo_already_assigned"`
  - `errors[0].code = "provisioning_in_progress"`
  - `errors[0].code = "github_repo_already_exists"`, `meta: { existingGitUrl, jobId }`
- **`422 Unprocessable Entity`** (`ValidationProblem` with `meta`):
  - Schema validation failures (`invalidRepoName`, `invalidGithubOwner`, `invalidTemplateRepo`, `sameBranch`, `visibility`, `templateRepoRequired`)
  - `errors[0].code = "missing_org_credential"`
  - `errors[0].code = "template_non_compliant"`, `meta: { jobId }`
  - Incompatible/revoked/cross-tenant Vault credential (`clients.mcpConfig.validation.incompatibleSecret`)
- **`502 Bad Gateway` / `504 Gateway Timeout`** (`RemoteProblem` with `meta`):
  - `502`: `github_unauthorized`, `github_remote_failed`, or `remote_init_failed` (`meta: { remoteRepoUrl, jobId }` when repo was created before failing)
  - `504`: `github_timeout` / `github_rate_limited` / `provisioning_timeout` (`meta: { remoteRepoUrl?, jobId }`)

## 2. `GET /api/v1/products/{productId}/mcp-provisioning-jobs`

- **Params**: `productIdParamSchema = z.object({ productId: z.uuid() }).strict()`.
- **Auth / CASL**: `@Can("repositorios:ver")` + `ProductsService.requireLive(tenant, "repositorios:ver", productId)`.
- **Response `200 OK`** (`mcpProvisioningJobListResponseSchema`): `{ items: McpProvisioningJobView[] }` (latest 20 jobs ordered by `createdAt desc`, with `secretRefId` masked to `null` when caller lacks `secretos:ver` and `hasGitCredential: boolean` always present).

## 3. RFC 9457 `Problem` Contract Update (`packages/contracts/src/problem/index.ts`)
- Add `502: "Bad Gateway"` and `504: "Gateway Timeout"` to `PROBLEM_TITLES` and OpenAPI `PROBLEM_STATUSES`.
- Add optional `meta: z.record(z.string(), z.string()).optional()` to `problemResponseSchema`, `ProblemInput`, and `ProblemFilter` (extracted via `metaOf(error)` from `ValidationProblem`, `ConflictProblem`, and `RemoteProblem`).

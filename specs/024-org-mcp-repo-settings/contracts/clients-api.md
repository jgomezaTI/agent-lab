# API & Shared Contracts: Organization MCP Repository Settings and Product Repository Pairing

**Feature**: `024-org-mcp-repo-settings`
**Shared Package**: `packages/contracts/src/clients/index.ts`, `packages/contracts/src/audit/index.ts`
**API Base**: `/api/v1`

## 1. Shared Zod Schemas (`@agentlab/contracts/clients`)

### New Validators
- `GITHUB_OWNER_PATTERN`: `/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/`
- `GITHUB_REPO_SEGMENT_PATTERN`: `/^[A-Za-z0-9._-]{1,100}$/` (rejecting `.` and `..`)
- `mcpGithubOwnerSchema`: `z.string().trim().regex(GITHUB_OWNER_PATTERN, CLIENT_MESSAGES.invalidGithubOwner.i18nKey)`
- `mcpTemplateRepoSchema`: `z.string().trim().max(140).refine(isValidTemplateRepo, CLIENT_MESSAGES.invalidTemplateRepo.i18nKey)`

### Extended Request Schemas
1. **`customerCreateSchema`** (`POST /api/v1/clients`):
   ```ts
   z.object({
     slug,
     displayName,
     mcpGithubOwner: mcpGithubOwnerSchema.nullable().optional(),
     mcpTemplateRepo: mcpTemplateRepoSchema.nullable().optional(),
     mcpProductionBranch: branch.default("master"),
     mcpIntegrationBranch: branch.default("testing"),
   }).strict().refine((v) => branchesDiffer(v.mcpProductionBranch, v.mcpIntegrationBranch), {
     message: CLIENT_MESSAGES.mcpSameBranch.i18nKey,
     path: ["mcpIntegrationBranch"],
   })
   ```
2. **`customerMcpConfigUpdateSchema`** (`PATCH /api/v1/clients/:id/mcp-config`):
   ```ts
   z.object({
     mcpGithubOwner: mcpGithubOwnerSchema.nullable().optional(),
     mcpTemplateRepo: mcpTemplateRepoSchema.nullable().optional(),
     mcpProductionBranch: branch.optional(),
     mcpIntegrationBranch: branch.optional(),
     mcpSecretRefId: z.uuid().nullable().optional(),
   }).strict().refine(
     (v) => v.mcpProductionBranch === undefined || v.mcpIntegrationBranch === undefined || branchesDiffer(v.mcpProductionBranch, v.mcpIntegrationBranch),
     { message: CLIENT_MESSAGES.mcpSameBranch.i18nKey, path: ["mcpIntegrationBranch"] },
   )
   ```
   *(Server additionally validates effective `(requested ?? persisted)` branch distinctness.)*

### Extended Response Schemas (Strictly Additive)
1. **`CustomerView` / `customerResponseSchema`**:
   - Existing: `id`, `slug`, `displayName`, `status`, `createdAt`, `deletedAt`
   - Added:
     - `mcpGithubOwner: string | null`
     - `mcpTemplateRepo: string | null`
     - `mcpProductionBranch: string`
     - `mcpIntegrationBranch: string`
     - `mcpSecretRefId: string | null` *(masked to `null` when caller lacks `secretos:ver` on that customer)*
     - `hasMcpSecretRef: boolean` *(always populated under `clients:ver`)*

2. **`ProductView` / `productResponseSchema`**:
   - Existing: `id`, `customerId`, `slug`, `displayName`, `stackType`, `createdAt`, `deletedAt`
   - Added:
     - `customerSlug: string`
     - `customerDisplayName: string`
     - `productRepo: ProductRepoSlotView`
     - `mcpRepo: ProductRepoSlotView`
   - Where `ProductRepoSlotView = { isConnected: boolean; repository: ProductRepoSummaryView | null }` and `ProductRepoSummaryView = { id: string; gitUrl: string; productionBranch: string; integrationBranch: string }`.

## 2. REST Endpoints

| Method & Path | Permission (`@Can`) | Audit Decorator | Request / Response | Error Codes |
| --- | --- | --- | --- | --- |
| `GET /api/v1/clients` | `clients:ver` | *(read — none)* | `CustomerListQuery` → `Page<CustomerView>` (masks `mcpSecretRefId` if caller lacks `secretos:ver`) | `401`, `403` |
| `POST /api/v1/clients` | `clients:crear` | `@Audit("clients.customer_created", { entity: "Customer", fields: { slug: "slug", mcpGithubOwner: "mcpGithubOwner" }, presentFields: { hasMcpDefaults: "mcpGithubOwner" } })` | `CustomerCreate` → `201 CustomerView` | `401`, `403`, `409 (slug_taken)`, `422` |
| `PATCH /api/v1/clients/:id/mcp-config` | `clients:editar` *(+ `secretos:ver` on customer if `mcpSecretRefId !== undefined`)* | `@Audit("clients.customer_mcp_config_updated", { entity: "Customer", fields: { mcpGithubOwner: "mcpGithubOwner", mcpTemplateRepo: "mcpTemplateRepo", mcpProductionBranch: "mcpProductionBranch", mcpIntegrationBranch: "mcpIntegrationBranch", hasMcpCredential: "hasMcpSecretRef" } })` | `CustomerMcpConfigUpdate` → `200 CustomerView` | `401`, `403`, `404`, `422` |
| `POST /api/v1/clients/:id/restore` | `clients:restaurar` | `@Audit("clients.customer_restored", { entity: "Customer", fields: { slug: "slug", hasClearedRevokedMcpCredential: "hasClearedRevokedMcpCredential" }, stripFields: ["hasClearedRevokedMcpCredential"] })` | — → `200 CustomerView` (clears revoked `mcpSecretRefId` atomically under `FOR SHARE`) | `401`, `403`, `404`, `409` |
| `GET /api/v1/products` | `productos:ver` | *(read — none)* | `ProductListQuery` → `Page<ProductView>` (populates `repository` details only when caller holds `repositorios:ver` for `customerId`) | `401`, `403` |
| `POST /api/v1/repositories` | `repositorios:crear` *(+ `secretos:ver` if `secretRefId !== null`)* | `@Audit("clients.repository_registered", { entity: "Repository", fields: { repoRole: "repoRole", productId: "productId" }, presentFields: { hasGitCredential: "secretRefId" } })` | `RepositoryCreate` → `201 RepositoryView` | `401`, `403`, `409 (repo_role_taken \| repo_git_url_taken)`, `422` |
| `PATCH /api/v1/repositories/:id` | `repositorios:editar` *(+ `secretos:ver` if setting/changing non-null `secretRefId`, or `secretos:rotar` when simultaneously moving `gitUrl`)* | `@Audit("clients.repository_updated", ...)` | `RepositoryUpdate` → `200 RepositoryView` | `401`, `403`, `404`, `409 (repo_git_url_taken)`, `422` |
| `POST /api/v1/repositories/:id/restore` | `repositorios:restaurar` | `@Audit("clients.repository_restored", ...)` | — → `200 RepositoryView` | `401`, `403`, `404`, `409 (repo_role_taken \| repo_git_url_taken)` |
| `DELETE /api/v1/secrets/:id` | `secretos:revocar` | `@Audit("vault.secret_revoked", { entity: "SecretReference", onFailure: "vault.secret_revoked" })` | — → `200 SecretView` | `401`, `403`, `404`, `409 (bound_to_customer_mcp_config \| bound_to_repository \| secret_bound)` |

*Note*: Register `PATCH /api/v1/clients/{id}/mcp-config` in `ROUTES` inside `packages/contracts/src/index.ts`, then run `node scripts/generate-openapi.mjs` to update `apps/api/openapi.json` and `packages/contracts/src/client.ts`. All nested output Zod schemas MUST use `*ResponseSchema` names to satisfy `mas/zod-strict-writes`.

## 3. Structured 409 Conflict Problem Contract (RFC 9457)

All 409 conflict responses raised by `ConflictProblem` include `errors: [{ path, code, message }]` inside the existing `Problem` schema:

| `errors[0].code` | `path` | `message` (i18n key) | Trigger |
| --- | --- | --- | --- |
| `repo_role_taken` | `repoRole` | `repos.validation.duplicateRole` | Duplicate active `(productId, repoRole)` on `POST /repositories` or `POST /repositories/:id/restore` |
| `repo_git_url_taken` | `gitUrl` | `repos.validation.duplicateGitUrl` | Duplicate active `(productId, gitUrl)` on `POST /repositories`, `PATCH /repositories/:id`, or `POST /repositories/:id/restore` |
| `bound_to_customer_mcp_config` | `secretRefId` | `vault.revokeBlockedByCustomerMcp` | Revoking a Vault secret referenced by a non-deleted organization's `mcpSecretRefId` |
| `bound_to_repository` | `secretRefId` | `vault.revokeBlocked` | Revoking a Vault secret referenced by an active repository or integration |

## 4. Audit Catalog Addition (`@agentlab/contracts/audit`)

```ts
"clients.customer_mcp_config_updated": {
  i18nKey: "activity.events.clients.customer_mcp_config_updated",
  tone: "neutral",
}
```

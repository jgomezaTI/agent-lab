# Data Model: Automated GitHub MCP Server Repository Provisioning

**Feature**: `025-mcp-repo-provisioning`
**Date**: 2026-12-23

## Prisma Models & Migration

### 1. New Model: `McpRepoProvisioningJob` (`apps/api/prisma/schema/mcp-provisioning.prisma`)

Table: `mcp_repo_provisioning_jobs` (module ownership: `"mcp-provisioning": ["mcpRepoProvisioningJob"]` in `eslint/model-ownership.js`).

| Field | Prisma Type | Column | Constraints & Notes |
| --- | --- | --- | --- |
| `id` | `String @id @default(uuid())` | `id` | UUID v4 |
| `customerId` | `String` | `customer_id` | FK -> `customers(id)` |
| `productId` | `String` | `product_id` | FK -> `products(id)` |
| `requestedBy` | `String` | `requested_by` | Authenticated user `sub` |
| `githubOwner` | `String` | `github_owner` | Validated `GITHUB_OWNER_PATTERN` |
| `repoName` | `String` | `repo_name` | Validated `MCP_REPO_NAME_PATTERN` |
| `templateMode` | `String` | `template_mode` | `"builtin"` \| `"github_template"` |
| `templateRepo` | `String?` | `template_repo` | Nullable `owner/repo` |
| `productionBranch` | `String` | `production_branch` | Default `"master"` |
| `integrationBranch` | `String` | `integration_branch` | Default `"testing"` |
| `secretRefId` | `String?` | `secret_ref_id` | Nullable FK -> `secret_references(id) ON DELETE SET NULL` |
| `status` | `String` | `status` | `"provisioning"` \| `"succeeded"` \| `"conflict"` \| `"failed"` |
| `repositoryId` | `String?` | `repository_id` | Nullable FK -> `repositories(id) ON DELETE SET NULL` |
| `remoteRepoUrl` | `String?` | `remote_repo_url` | Persisted immediately on GitHub `201` (`https://github.com/<owner>/<repo>.git`) |
| `errorCode` | `String?` | `error_code` | Closed safe enum (`github_repo_already_exists`, `mcp_repo_already_assigned`, `provisioning_in_progress`, `template_non_compliant`, `github_unauthorized`, `github_rate_limited`, `github_timeout`, `github_remote_failed`, `remote_init_failed`, `provisioning_timeout`, `missing_org_credential`) |
| `correlationId` | `String?` | `correlation_id` | Request correlation UUID |
| `createdAt` | `DateTime @default(now())` | `created_at` | Creation timestamp |
| `completedAt` | `DateTime?` | `completed_at` | Terminal transition timestamp |

### 2. Indexes & Concurrency Invariants
- `@@index([customerId, createdAt])`
- `@@index([productId, createdAt])`
- `@@index([secretRefId, status])` (supports indexed lookup inside `VaultRepository.revokeUnbound`'s `FOR UPDATE` transaction)
- Partial unique index (raw SQL in forward-only migration):
  ```sql
  CREATE UNIQUE INDEX mcp_repo_provisioning_jobs_active_product_key
    ON mcp_repo_provisioning_jobs (product_id)
    WHERE status = 'provisioning';
  ```

### 3. Inverse Prisma Relations
- `apps/api/prisma/schema/clients.prisma`: add `provisioningJobs McpRepoProvisioningJob[]` on `Customer`, `Product`, and `Repository`.
- `apps/api/prisma/schema/vault.prisma`: add `provisioningJobs McpRepoProvisioningJob[]` on `SecretReference`.

### 4. Permissions & Vault Revocation Protection
- `apps/api/src/modules/clients/clients.permissions.ts`: add `{ code: "provisionar", description: "Crear e inicializar repositorios MCP privados en GitHub." }` to `repositoriesPermissions.actions`.
- `McpProvisioningSecretBindings` implements `SecretBindingCheck` (`bindingReason` returns `"bound_to_provisioning_job"` ONLY when an active row with `status = 'provisioning'` references `secretRefId`). Historical jobs never block Vault revocation.

### 5. Canonical Constants (`packages/contracts/src/mcp-provisioning/index.ts`)
- `MCP_REPO_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,98}[a-z0-9])?$/` (plus explicit checks rejecting `..` and `.git` suffix).
- `suggestMcpRepoName(orgSlug: string, productSlug: string): string`
- `DEFAULT_MCP_FORBIDDEN_PATHS = [".env", ".github", "package.json", "pnpm-lock.yaml", "package-lock.json", "Dockerfile", "src", "tools/secure-tool-wrapper.ts"] as const`

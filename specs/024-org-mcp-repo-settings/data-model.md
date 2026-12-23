# Data Model: Organization MCP Repository Settings and Product Repository Pairing

**Feature**: `024-org-mcp-repo-settings`
**Date**: 2026-12-23
**Prisma Schema Files**: `apps/api/prisma/schema/clients.prisma`, `apps/api/prisma/schema/vault.prisma`

## Entity Relationship Overview

```text
Customer (customers) 1 ──── * Product (products) 1 ──── 0..1 Repository [repo_role = 'product_app', deleted_at IS NULL]
   │                                              1 ──── 0..1 Repository [repo_role = 'mcp_server',  deleted_at IS NULL]
   │ 0..1 (mcp_secret_ref_id)
   ▼
SecretReference (secret_references) ◀──── * Repository (secret_ref_id)
```

## Entity Definitions & Constrained Fields

### 1. `Customer` (`@@map("customers")`)

Existing fields remain unchanged. New columns added via a forward-only additive migration:

| Model Field | Physical Column (`@map`) | Type / Nullability | Default | Constraints & Validation Rules |
| --- | --- | --- | --- | --- |
| `Customer.mcpGithubOwner` | `mcp_github_owner` | `String?` (nullable) | `NULL` | Optional; when non-null, 1–39 chars matching GitHub owner regex `^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$` (alphanumeric + single internal hyphens, no leading/trailing hyphen). Clearable to `null`. |
| `Customer.mcpTemplateRepo` | `mcp_template_repo` | `String?` (nullable) | `NULL` | Optional; when non-null, `owner/repository` matching `^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/[A-Za-z0-9._-]{1,100}$` excluding repo segment `.` or `..` (max 140 chars). No protocol, credentials, or whitespace. Clearable to `null`. |
| `Customer.mcpProductionBranch` | `mcp_production_branch` | `String` (NOT NULL) | `"master"` | Valid Git branch (`BRANCH_PATTERN`, 1–100 chars). Effective value MUST differ from `Customer.mcpIntegrationBranch`. |
| `Customer.mcpIntegrationBranch` | `mcp_integration_branch` | `String` (NOT NULL) | `"testing"` | Valid Git branch (`BRANCH_PATTERN`, 1–100 chars). Effective value MUST differ from `Customer.mcpProductionBranch`. |
| `Customer.mcpSecretRefId` | `mcp_secret_ref_id` | `String?` (nullable UUID FK → `secret_references.id`) | `NULL` | Optional; when non-null, MUST reference an active `SecretReference` (`status = 'active'`, `deleted_at IS NULL`) with `customerId = Customer.id`, `providerType = 'github_pat'`, and `allowedHost = 'github.com'`. Mutating (binding or clearing) requires `secretos:ver` on `Customer.id`. Read value masked to `null` when caller lacks `secretos:ver` (non-sensitive `hasMcpSecretRef` always returned). |

**New Relation & Index**:
- `Customer.mcpSecretRef`: `SecretReference? @relation("CustomerMcpSecret", fields: [mcpSecretRefId], references: [id])`
- `SecretReference.mcpCustomers`: `Customer[] @relation("CustomerMcpSecret")` (in `vault.prisma`)
- `@@index([mcpSecretRefId])` → `customers_mcp_secret_ref_id_idx`

### 2. `Product` (`@@map("products")`)

No schema column changes required. Read projection (`ProductView`) extends additively via single-query joins:

| View Field | Source | Constraints & Visibility Rules |
| --- | --- | --- |
| `Product.customerDisplayName` | Joined `customer.displayName` | Always included for live parent customers (`customer.deletedAt IS NULL` when `includeDeleted !== true`). |
| `Product.customerSlug` | Joined `customer.slug` | Always included for live parent customers. |
| `Product.productRepo` | Active `Repository` where `repoRole = 'product_app'` and `deletedAt IS NULL` | `{ isConnected: boolean, repository: ProductRepoSummary \| null }`. `isConnected` visible under `productos:ver`; `repository` (`{ id, gitUrl, productionBranch, integrationBranch }`) populated only when active AND caller holds `repositorios:ver` for `Product.customerId`. |
| `Product.mcpRepo` | Active `Repository` where `repoRole = 'mcp_server'` and `deletedAt IS NULL` | Same shape and visibility rules as `Product.productRepo`, for `repoRole = 'mcp_server'`. |

### 3. `Repository` (`@@map("repositories")`)

Existing columns remain unchanged. New active-role uniqueness invariant added via partial unique index:

| Constraint / Field | Physical Index / Column | Constraints & Validation Rules |
| --- | --- | --- |
| `Repository.(productId, repoRole)` active uniqueness | `repositories_active_product_role_key` (`UNIQUE (product_id, repo_role) WHERE deleted_at IS NULL`) | At most one non-deleted `product_app` and one non-deleted `mcp_server` per `product_id`. Enforced on both `POST /repositories` and `POST /repositories/:id/restore`. Violation returns `409 Conflict` with code `repo_role_taken` (`repos.validation.duplicateRole`), distinct from `repo_git_url_taken`. |
| `Repository.allowedPaths` | `allowed_paths` (`String[]`) | Optional array of `REPO_PATH_PATTERN` (max 50 items, each 1–200 chars). Conditionally rendered in UI only when `repoRole = 'product_app'` (cleared to `[]` when `mcp_server` in modal; stays optional in API contract). |
| `Repository.secretRefId` | `secret_ref_id` (`String?` UUID) | Optional; setting or changing to a non-null UUID on either `POST /repositories` or `PATCH /repositories/:id` requires `secretos:ver` on `customerId` (plus `secretos:rotar` when simultaneously changing `gitUrl`), and MUST pass `VaultService.assertBindable(secretRefId, customerId, gitUrl)`. |

## State Transitions & Concurrency Rules

1. **Organization Soft-Delete & Restore**:
   - Soft-deleting `Customer` (`deletedAt != null`) releases the Vault revocation lock on `Customer.mcpSecretRefId`.
   - Restoring `Customer` (`POST /clients/:id/restore`) acquires `SELECT id FROM secret_references WHERE id = $1 FOR SHARE` inside the `UnitOfWork` transaction if `mcpSecretRefId` is non-null. If the secret is no longer `active` (`status !== "active"` or `deletedAt !== null`), restore atomically sets `mcpSecretRefId = null` alongside `deletedAt = null, deletedBy = null`.
2. **Vault Secret Revocation**:
   - `VaultRepository.revokeUnbound` locks `secret_references` row with `FOR UPDATE`, checks active `Repository` bindings (`bound_to_repository`) and `SecretBindingRegistry.findBindingReason` (including `CustomerMcpSecretBindingCheck` returning `bound_to_customer_mcp_config` for any `Customer` where `mcpSecretRefId = id AND deletedAt IS NULL`, regardless of `status = 'active' | 'inactive'`).
   - Blocked revocation throws `409 Conflict` with structured error code and records `vault.secret_revoked` with `result = "denied"`, `customerId`, and `reason`.
3. **Migration Safety**:
   - All new columns on `customers` are nullable or have explicit `DEFAULT` values (`'master'`, `'testing'`), requiring zero `UPDATE` backfills and zero destructive SQL.
   - `CREATE UNIQUE INDEX repositories_active_product_role_key` fails fast if pre-existing duplicate active `(product_id, repo_role)` rows exist; never silently deletes customer data.

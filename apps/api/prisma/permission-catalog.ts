/**
 * Every permission code declared by a module manifest (`*.permissions.ts`).
 * Used by the seed and by `pnpm permissions:sync`; `pnpm casl` keeps the manifests and `@Can()` aligned.
 */
import { auditLogPermissions } from "../src/modules/audit-log/audit-log.permissions.js";
import { authzPermissions } from "../src/modules/authz/authz.permissions.js";
import {
  clientsPermissions,
  productsPermissions,
  repositoriesPermissions,
} from "../src/modules/clients/clients.permissions.js";
import { jiraIntakePermissions } from "../src/modules/jira-intake/jira-intake.permissions.js";
import { knowledgeMcpPermissions } from "../src/modules/knowledge-mcp/knowledge-mcp.permissions.js";
import { mcpCatalogPermissions } from "../src/modules/mcp-catalog/mcp-catalog.permissions.js";
import { mcpFactoryPermissions } from "../src/modules/mcp-factory/mcp-factory.permissions.js";
import { repoScannerPermissions } from "../src/modules/repo-scanner/repo-scanner.permissions.js";
import { vaultPermissions } from "../src/modules/vault/vault.permissions.js";

interface Manifest {
  readonly category: string;
  readonly actions: readonly { readonly code: string }[];
}

const MANIFESTS: readonly Manifest[] = [
  clientsPermissions,
  productsPermissions,
  repositoriesPermissions,
  repoScannerPermissions,
  vaultPermissions,
  mcpCatalogPermissions,
  mcpFactoryPermissions,
  jiraIntakePermissions,
  knowledgeMcpPermissions,
  auditLogPermissions,
  authzPermissions,
];

export function permissionCodes(): string[] {
  return [...new Set(MANIFESTS.flatMap((manifest) => manifest.actions.map((action) => `${manifest.category}:${action.code}`)))].sort();
}

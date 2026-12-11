import { subject as caslSubject } from "@casl/ability";
import { accessibleBy, createPrismaAbility } from "@casl/prisma/runtime";

/** Permission category -> Prisma model (CASL subject). */
const SUBJECT_BY_CATEGORY = {
  clients: "Customer",
  productos: "Product",
  repositorios: "Repository",
  secretos: "SecretReference",
  herramientas_mcp: "McpToolRecord",
  mcp_factory: "ChangeProposal",
  integraciones: "JiraRoutingRule",
  servidores_mcp: "KnowledgeMcpServer",
  auditoria: "AuditLog",
} as const;

export type TenantSubject = (typeof SUBJECT_BY_CATEGORY)[keyof typeof SUBJECT_BY_CATEGORY];

/** Cross-tenant administrator. Reserved: granted by seed, never used in `@Can()`. */
export const GLOBAL_PERMISSION = "plataforma:global";

export type TenantAbility = ReturnType<typeof createPrismaAbility>;

interface TenantRule {
  readonly action: string;
  readonly subject: TenantSubject;
  readonly conditions?: Readonly<Record<string, { in: readonly string[] }>>;
}

export function subjectFor(permission: string): TenantSubject | null {
  const category = permission.split(":")[0] ?? "";
  return Object.prototype.hasOwnProperty.call(SUBJECT_BY_CATEGORY, category)
    ? SUBJECT_BY_CATEGORY[category as keyof typeof SUBJECT_BY_CATEGORY]
    : null;
}

function tenantField(subject: TenantSubject): string {
  return subject === "Customer" ? "id" : "customerId";
}

/**
 * One rule per granted permission. Without `plataforma:global` every rule is
 * conditioned on the user's customer scopes, so `accessibleBy()` filters rows
 * by tenant and an empty scope list matches nothing.
 */
export function buildTenantAbility(scopes: readonly string[], customerIds: readonly string[]): TenantAbility {
  const isGlobal = scopes.includes(GLOBAL_PERMISSION);
  const rules: TenantRule[] = [];
  for (const permission of scopes) {
    const subject = subjectFor(permission);
    if (subject === null) continue;
    rules.push(
      isGlobal
        ? { action: permission, subject }
        : { action: permission, subject, conditions: { [tenantField(subject)]: { in: [...customerIds] } } },
    );
  }
  return createPrismaAbility(rules);
}

/** Prisma `where` fragment for the rows this ability may see with `permission`. */
export function accessibleWhere(ability: TenantAbility, permission: string, model: TenantSubject): unknown {
  const where: unknown = accessibleBy(ability, permission).ofType(model);
  return where;
}

/** True when the ability may act with `permission` on a row of `customerId` (subject from the permission category). */
export function canOnCustomer(ability: TenantAbility, permission: string, customerId: string): boolean {
  const model = subjectFor(permission);
  if (model === null) return false;
  return ability.can(permission, caslSubject(model, { [tenantField(model)]: customerId }));
}

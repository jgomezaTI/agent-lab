import { z } from "zod";
import { pageSearch, paginationQuery, SORT_ORDERS } from "../pagination/index.js";

/**
 * Catalog of append-only activity events. The Actividad type filter reads this list.
 * Spec tones map to the stack tones: positive -> success, info -> neutral.
 */

export const AUDIT_TONES = ["neutral", "success", "warning", "danger"] as const;

export type AuditTone = (typeof AUDIT_TONES)[number];

export interface AuditEventDefinition {
  readonly i18nKey: string;
  readonly tone: AuditTone;
}

export const AUDIT_CATALOG = {
  "auth.login_succeeded": { i18nKey: "activity.events.auth.login_succeeded", tone: "success" },
  "auth.login_failed": { i18nKey: "activity.events.auth.login_failed", tone: "warning" },
  "auth.refresh": { i18nKey: "activity.events.auth.refresh", tone: "neutral" },
  "auth.logout": { i18nKey: "activity.events.auth.logout", tone: "neutral" },
  "auth.mfa_enrolled": { i18nKey: "activity.events.auth.mfa_enrolled", tone: "neutral" },
  "auth.mfa_enabled": { i18nKey: "activity.events.auth.mfa_enabled", tone: "success" },
  "authz.access_denied": { i18nKey: "activity.events.authz.access_denied", tone: "danger" },
  "clients.customer_created": { i18nKey: "activity.events.clients.customer_created", tone: "success" },
  "clients.customer_updated": { i18nKey: "activity.events.clients.customer_updated", tone: "neutral" },
  "clients.customer_mcp_config_updated": { i18nKey: "activity.events.clients.customer_mcp_config_updated", tone: "neutral" },
  "clients.customer_deleted": { i18nKey: "activity.events.clients.customer_deleted", tone: "warning" },
  "clients.customer_restored": { i18nKey: "activity.events.clients.customer_restored", tone: "neutral" },
  "clients.product_created": { i18nKey: "activity.events.clients.product_created", tone: "success" },
  "clients.product_updated": { i18nKey: "activity.events.clients.product_updated", tone: "neutral" },
  "clients.product_deleted": { i18nKey: "activity.events.clients.product_deleted", tone: "warning" },
  "clients.product_restored": { i18nKey: "activity.events.clients.product_restored", tone: "neutral" },
  "clients.repository_registered": { i18nKey: "activity.events.clients.repository_registered", tone: "success" },
  "clients.repository_updated": { i18nKey: "activity.events.clients.repository_updated", tone: "neutral" },
  "clients.repository_deleted": { i18nKey: "activity.events.clients.repository_deleted", tone: "warning" },
  "clients.repository_restored": { i18nKey: "activity.events.clients.repository_restored", tone: "neutral" },
  "vault.secret_created": { i18nKey: "activity.events.vault.secret_created", tone: "success" },
  "vault.secret_rotated": { i18nKey: "activity.events.vault.secret_rotated", tone: "neutral" },
  "vault.secret_tested": { i18nKey: "activity.events.vault.secret_tested", tone: "neutral" },
  "vault.secret_revoked": { i18nKey: "activity.events.vault.secret_revoked", tone: "warning" },
  "scanner.repository_scanned": { i18nKey: "activity.events.scanner.repository_scanned", tone: "neutral" },
  "mcp.tool_registered": { i18nKey: "activity.events.mcp.tool_registered", tone: "success" },
  "mcp.tool_status_changed": { i18nKey: "activity.events.mcp.tool_status_changed", tone: "neutral" },
  "audit.logs_exported": { i18nKey: "activity.events.audit.logs_exported", tone: "neutral" },
  "mcp_factory.proposal_created": { i18nKey: "activity.events.mcp_factory.proposal_created", tone: "neutral" },
  "mcp_factory.generation_succeeded": { i18nKey: "activity.events.mcp_factory.generation_succeeded", tone: "success" },
  "mcp_factory.generation_failed": { i18nKey: "activity.events.mcp_factory.generation_failed", tone: "danger" },
  "mcp_factory.contract_guard_failed": { i18nKey: "activity.events.mcp_factory.contract_guard_failed", tone: "warning" },
  "mcp_factory.security_gate_failed": { i18nKey: "activity.events.mcp_factory.security_gate_failed", tone: "danger" },
  "mcp_factory.diff_scope_blocked": { i18nKey: "activity.events.mcp_factory.diff_scope_blocked", tone: "danger" },
  "pr_governance.proposal_approved": { i18nKey: "activity.events.pr_governance.proposal_approved", tone: "success" },
  "pr_governance.proposal_rejected": { i18nKey: "activity.events.pr_governance.proposal_rejected", tone: "warning" },
  "pr_governance.pr_opened": { i18nKey: "activity.events.pr_governance.pr_opened", tone: "success" },
  "pr_governance.protected_branch_blocked": { i18nKey: "activity.events.pr_governance.protected_branch_blocked", tone: "danger" },
  "jira_intake.connection_created": { i18nKey: "activity.events.jira_intake.connection_created", tone: "success" },
  "jira_intake.connection_deleted": { i18nKey: "activity.events.jira_intake.connection_deleted", tone: "warning" },
  "jira_intake.routing_rule_created": { i18nKey: "activity.events.jira_intake.routing_rule_created", tone: "success" },
  "jira_intake.routing_rule_deleted": { i18nKey: "activity.events.jira_intake.routing_rule_deleted", tone: "warning" },
  "jira_intake.webhook_accepted": { i18nKey: "activity.events.jira_intake.webhook_accepted", tone: "neutral" },
  "jira_intake.webhook_rejected": { i18nKey: "activity.events.jira_intake.webhook_rejected", tone: "danger" },
  "jira_intake.comment_posted": { i18nKey: "activity.events.jira_intake.comment_posted", tone: "success" },
  "jira_intake.dispatch_failed": { i18nKey: "activity.events.jira_intake.dispatch_failed", tone: "danger" },
  "aws_secrets.prefix_violation": { i18nKey: "activity.events.aws_secrets.prefix_violation", tone: "danger" },
  "knowledge_mcp.server_registered": { i18nKey: "activity.events.knowledge_mcp.server_registered", tone: "success" },
  "knowledge_mcp.corpus_reindexed": { i18nKey: "activity.events.knowledge_mcp.corpus_reindexed", tone: "neutral" },
  "mcp_provisioning.started": { i18nKey: "activity.events.mcp_provisioning.started", tone: "neutral" },
  "mcp_provisioning.succeeded": { i18nKey: "activity.events.mcp_provisioning.succeeded", tone: "success" },
  "mcp_provisioning.conflict_blocked": { i18nKey: "activity.events.mcp_provisioning.conflict_blocked", tone: "warning" },
  "mcp_provisioning.failed": { i18nKey: "activity.events.mcp_provisioning.failed", tone: "danger" },
} as const satisfies Record<string, AuditEventDefinition>;

export type AuditEventKey = keyof typeof AUDIT_CATALOG;

export interface ActivityTypeOption {
  readonly key: AuditEventKey;
  readonly i18nKey: string;
  readonly tone: AuditTone;
}

/** Options for the Actividad type filter. One entry per declared catalog key. */
export function activityTypeFilter(): readonly ActivityTypeOption[] {
  return (Object.keys(AUDIT_CATALOG) as AuditEventKey[]).map((key) => {
    const definition = AUDIT_CATALOG[key];
    return { key, i18nKey: definition.i18nKey, tone: definition.tone };
  });
}

export function isAuditEventKey(value: string): value is AuditEventKey {
  return Object.prototype.hasOwnProperty.call(AUDIT_CATALOG, value);
}

/** Recording an event key that is not in the catalog fails. */
export function requireAuditEventKey(value: string): AuditEventKey {
  if (!isAuditEventKey(value)) {
    throw new Error(`undeclared audit event: ${value}`);
  }
  return value;
}

export const AUDIT_RESULTS = ["success", "failure", "denied"] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];
export const AUDIT_EXPORT_FORMATS = ["csv", "jsonl"] as const;
export type AuditExportFormat = (typeof AUDIT_EXPORT_FORMATS)[number];
/** Hard cap for one export request. */
export const AUDIT_EXPORT_MAX_ROWS = 10_000;

const MAX_ACTOR_ID = 64;

const eventKeySchema = z.string().refine(isAuditEventKey, "unknown audit event");

const auditFilters = {
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  actorId: z.string().max(MAX_ACTOR_ID).optional(),
  eventKey: eventKeySchema.optional(),
  customerId: z.uuid().optional(),
};

export const auditListQuery = paginationQuery(["at"]).extend({ ...auditFilters, order: z.enum(SORT_ORDERS).default("desc") });
export const auditExportQuery = z.object({ format: z.enum(AUDIT_EXPORT_FORMATS), ...auditFilters }).strict();

export type AuditListQuery = z.infer<typeof auditListQuery>;

/** URL search state of the Actividad page (TanStack Router validateSearch). Invalid values are dropped. */
export const activitySearchQuery = z.object({
  page: pageSearch,
  eventKey: eventKeySchema.optional().catch(undefined),
  customerId: z.uuid().optional().catch(undefined),
});

export type ActivitySearch = z.infer<typeof activitySearchQuery>;
export type AuditExportQuery = z.infer<typeof auditExportQuery>;

export interface AuditLogView {
  readonly id: string;
  readonly eventKey: string;
  readonly entityType: string;
  readonly recordId: string;
  readonly actorId: string;
  readonly customerId: string | null;
  readonly result: AuditResult;
  readonly correlationId: string | null;
  readonly metadata: Readonly<Record<string, string>>;
  readonly createdAt: string;
}

export const auditLogResponseSchema: z.ZodType<AuditLogView> = z.object({
  id: z.string(),
  eventKey: z.string(),
  entityType: z.string(),
  recordId: z.string(),
  actorId: z.string(),
  customerId: z.string().nullable(),
  result: z.enum(AUDIT_RESULTS),
  correlationId: z.string().nullable(),
  metadata: z.record(z.string(), z.string()),
  createdAt: z.string(),
});

import { z } from "zod";
import { PROPOSAL_MODES, type ProposalMode } from "../mcp-factory/index.js";
import { pageSearch, paginationQuery } from "../pagination/index.js";

/** Secret backends. Production refuses `local_dev_encrypted` (fail closed at boot). */
export const VAULT_BACKENDS = ["local_dev_encrypted", "aws_ssm", "aws_secrets_manager"] as const;
export type VaultBackend = (typeof VAULT_BACKENDS)[number];

/** Stored delivery states. A repeated delivery answers `duplicate` and creates no row. */
export const DELIVERY_STATUSES = ["accepted", "unmapped", "completed", "failed"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const WEBHOOK_ACK_STATUSES = ["accepted", "duplicate"] as const;
export type WebhookAckStatus = (typeof WEBHOOK_ACK_STATUSES)[number];

/** The only accepted shared-secret header (lowercase, as Node exposes it). */
export const WEBHOOK_SECRET_HEADER = "x-agentlab-webhook-secret";

export const JIRA_SITE_PATTERN = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.atlassian\.net$/;
export const JIRA_PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}$/;
export const JIRA_ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,19}-[1-9]\d{0,9}$/;
export const JIRA_LABEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export const DELIVERY_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

const MAX_LABELS = 50;
const MAX_LABEL_LENGTH = 255;
const MAX_SUMMARY = 255;
const MAX_DESCRIPTION = 32_768;
const MAX_TOOL_NAME = 100;

/** Webhook path for a connection (shown in the UI, configured in Jira Automation). */
export function webhookPath(connectionId: string): string {
  return `/api/v1/integrations/jira/webhook/${connectionId}`;
}

/** Jira Automation body. Unknown top-level keys are rejected (strict); the description is a string or an ADF document. */
export const jiraWebhookPayloadSchema = z
  .object({
    deliveryId: z.string().regex(DELIVERY_ID_PATTERN),
    issue: z.object({
      key: z.string().regex(JIRA_ISSUE_KEY_PATTERN),
      fields: z.object({
        project: z.object({ key: z.string().regex(JIRA_PROJECT_KEY_PATTERN) }),
        labels: z.array(z.string().max(MAX_LABEL_LENGTH)).max(MAX_LABELS).default([]),
        summary: z.string().max(MAX_SUMMARY).default(""),
        description: z.union([z.string().max(MAX_DESCRIPTION), z.record(z.string(), z.unknown()), z.null()]).optional(),
      }),
    }),
    agentlab: z.object({ toolName: z.string().max(MAX_TOOL_NAME).optional() }).optional(),
  })
  .strict()
  .refine((value) => value.issue.key.startsWith(`${value.issue.fields.project.key}-`), { path: ["issue", "key"], message: "project_mismatch" });

export type JiraWebhookPayload = z.infer<typeof jiraWebhookPayloadSchema>;

export const connectionCreateSchema = z
  .object({
    customerId: z.uuid(),
    siteUrl: z.string().trim().toLowerCase().regex(JIRA_SITE_PATTERN),
    apiCredentialRefId: z.uuid(),
    webhookSecretRefId: z.uuid(),
  })
  .strict();

export const routingRuleCreateSchema = z
  .object({
    customerId: z.uuid(),
    jiraProjectKey: z.string().trim().regex(JIRA_PROJECT_KEY_PATTERN),
    triggerLabel: z.string().trim().regex(JIRA_LABEL_PATTERN),
    productId: z.uuid(),
    repositoryId: z.uuid(),
    defaultMode: z.enum(PROPOSAL_MODES),
    /** Reserved: 016 never opens a PR without the human approval, so only `false` is accepted. */
    shouldAutoOpenDraftPr: z.literal(false).default(false),
  })
  .strict();

export const connectionListQuery = paginationQuery(["createdAt"]).extend({ customerId: z.uuid().optional() });
export const routingRuleListQuery = paginationQuery(["createdAt", "jiraProjectKey"]).extend({
  customerId: z.uuid().optional(),
  jiraProjectKey: z.string().regex(JIRA_PROJECT_KEY_PATTERN).optional(),
});
export const deliveryListQuery = paginationQuery(["createdAt"]).extend({
  customerId: z.uuid().optional(),
  status: z.enum(DELIVERY_STATUSES).optional(),
});

/** URL search state of the Integraciones page. Invalid values are dropped. */
export const integrationsSearchQuery = z.object({ rulesPage: pageSearch, deliveriesPage: pageSearch });

export type ConnectionCreate = z.infer<typeof connectionCreateSchema>;
export type RoutingRuleCreate = z.infer<typeof routingRuleCreateSchema>;
export type RoutingRuleCreateInput = z.input<typeof routingRuleCreateSchema>;
export type ConnectionListQuery = z.infer<typeof connectionListQuery>;
export type RoutingRuleListQuery = z.infer<typeof routingRuleListQuery>;
export type DeliveryListQuery = z.infer<typeof deliveryListQuery>;
export type IntegrationsSearch = z.infer<typeof integrationsSearchQuery>;

export interface JiraConnectionView {
  readonly id: string;
  readonly customerId: string;
  readonly siteUrl: string;
  readonly apiCredentialRefId: string;
  readonly webhookSecretRefId: string;
  readonly webhookPath: string;
  readonly createdAt: string;
}

export interface RoutingRuleView {
  readonly id: string;
  readonly customerId: string;
  readonly jiraProjectKey: string;
  readonly triggerLabel: string;
  readonly productId: string;
  readonly repositoryId: string;
  readonly defaultMode: ProposalMode;
  readonly shouldAutoOpenDraftPr: boolean;
  readonly createdAt: string;
}

export interface DeliveryView {
  readonly id: string;
  readonly customerId: string;
  readonly deliveryId: string;
  readonly jiraIssueKey: string;
  readonly status: DeliveryStatus;
  readonly proposalId: string | null;
  readonly jiraCommentId: string | null;
  readonly errorCode: string | null;
  readonly correlationId: string | null;
  readonly createdAt: string;
}

export interface WebhookAck {
  readonly deliveryId: string;
  readonly status: WebhookAckStatus;
}

export interface VaultStatusView {
  readonly backend: VaultBackend;
  readonly environment: string;
  readonly isProduction: boolean;
}

export const connectionResponseSchema: z.ZodType<JiraConnectionView> = z.object({
  id: z.string(),
  customerId: z.string(),
  siteUrl: z.string(),
  apiCredentialRefId: z.string(),
  webhookSecretRefId: z.string(),
  webhookPath: z.string(),
  createdAt: z.string(),
});

export const routingRuleResponseSchema: z.ZodType<RoutingRuleView> = z.object({
  id: z.string(),
  customerId: z.string(),
  jiraProjectKey: z.string(),
  triggerLabel: z.string(),
  productId: z.string(),
  repositoryId: z.string(),
  defaultMode: z.enum(PROPOSAL_MODES),
  shouldAutoOpenDraftPr: z.boolean(),
  createdAt: z.string(),
});

export const deliveryResponseSchema: z.ZodType<DeliveryView> = z.object({
  id: z.string(),
  customerId: z.string(),
  deliveryId: z.string(),
  jiraIssueKey: z.string(),
  status: z.enum(DELIVERY_STATUSES),
  proposalId: z.string().nullable(),
  jiraCommentId: z.string().nullable(),
  errorCode: z.string().nullable(),
  correlationId: z.string().nullable(),
  createdAt: z.string(),
});

export const webhookAckResponseSchema: z.ZodType<WebhookAck> = z.object({
  deliveryId: z.string(),
  status: z.enum(WEBHOOK_ACK_STATUSES),
});

export const vaultStatusResponseSchema: z.ZodType<VaultStatusView> = z.object({
  backend: z.enum(VAULT_BACKENDS),
  environment: z.string(),
  isProduction: z.boolean(),
});

/** Validation message keys shared by the API problems and the web forms. */
export const INTEGRATION_MESSAGES = {
  connectionExists: { i18nKey: "integrations.validation.connectionExists" },
  connectionInUse: { i18nKey: "integrations.validation.connectionInUse" },
  secretMismatch: { i18nKey: "integrations.validation.secretMismatch" },
  ruleExists: { i18nKey: "integrations.validation.ruleExists" },
  repositoryMismatch: { i18nKey: "integrations.validation.repositoryMismatch" },
  repositoryRole: { i18nKey: "integrations.validation.repositoryRole" },
} as const;

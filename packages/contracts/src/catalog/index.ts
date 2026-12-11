import { z } from "zod";
import { pageSearch, paginationQuery, queryFlag } from "../pagination/index.js";

const MAX_TOOL_NAME = 80;
const MAX_PATH = 200;
const MAX_URL = 300;
const MAX_VERSION = 40;

/** MAS naming: plataforma_recurso_accion (lowercase letters, digits and underscores). */
export const TOOL_NAME_PATTERN = /^[a-z0-9]+_[a-z0-9]+_[a-z0-9]+(?:_[a-z0-9]+)*$/;
export const TOOL_CATEGORIES = ["core", "custom"] as const;
export const RISK_TIERS = ["read_only", "write_reversible", "write_high_risk"] as const;
export const LIFECYCLE_STATUSES = ["draft", "pr_open", "testing", "approved", "production", "deprecated"] as const;
export const CONTRACT_CHECK_KEYS = [
  "usesGoldenWrapper",
  "zodSchema",
  "timeoutWithinLimit",
  "maxRecordsWithinLimit",
  "piiMaskedAudit",
  "dryRunForWrites",
  "dependencyAllowlist",
  "sastClean",
  "secretScanClean",
] as const;

export type ToolCategory = (typeof TOOL_CATEGORIES)[number];
export type RiskTier = (typeof RISK_TIERS)[number];
export type LifecycleStatus = (typeof LIFECYCLE_STATUSES)[number];
export type ContractCheckKey = (typeof CONTRACT_CHECK_KEYS)[number];
export type ContractCompliance = Readonly<Record<ContractCheckKey, boolean>> & { readonly isCompliant: boolean };

export const CATALOG_MESSAGES = { toolName: { i18nKey: "mcpCatalog.validation.toolName" } } as const;

const NEXT_STATUS: Readonly<Record<LifecycleStatus, readonly LifecycleStatus[]>> = {
  draft: ["pr_open", "deprecated"],
  pr_open: ["testing", "draft", "deprecated"],
  testing: ["approved", "pr_open", "deprecated"],
  approved: ["production", "deprecated"],
  production: ["deprecated"],
  deprecated: ["draft"],
};

export function canTransition(from: LifecycleStatus, to: LifecycleStatus): boolean {
  return NEXT_STATUS[from].includes(to);
}

export function isValidToolName(name: string): boolean {
  return name.length <= MAX_TOOL_NAME && TOOL_NAME_PATTERN.test(name);
}

export const toolNameSchema = z.string().max(MAX_TOOL_NAME).regex(TOOL_NAME_PATTERN, CATALOG_MESSAGES.toolName.i18nKey);

export const toolRegisterSchema = z
  .object({
    customerId: z.uuid(),
    productId: z.uuid(),
    repositoryId: z.uuid(),
    toolName: toolNameSchema,
    category: z.enum(TOOL_CATEGORIES),
    riskTier: z.enum(RISK_TIERS),
    sourceFilePath: z.string().min(1).max(MAX_PATH).regex(/^tools\/(?:core|custom)\/[A-Za-z0-9_.-]+\.ts$/),
    templateVersion: z.string().max(MAX_VERSION).nullable().default(null),
  })
  .strict();

export const toolStatusSchema = z
  .object({ toStatus: z.enum(LIFECYCLE_STATUSES), prUrl: z.url({ protocol: /^https$/ }).max(MAX_URL).optional() })
  .strict();

export const toolListQuery = paginationQuery(["toolName", "createdAt", "lifecycleStatus"]).extend({
  customerId: z.uuid().optional(),
  lifecycleStatus: z.enum(LIFECYCLE_STATUSES).optional(),
  category: z.enum(TOOL_CATEGORIES).optional(),
  compliant: queryFlag.optional(),
});

export type ToolRegister = z.infer<typeof toolRegisterSchema>;
export type ToolStatusChange = z.infer<typeof toolStatusSchema>;
export type ToolListQuery = z.infer<typeof toolListQuery>;

/** URL search state of the Herramientas MCP page (TanStack Router validateSearch). Invalid values are dropped. */
export const toolSearchQuery = z.object({
  page: pageSearch,
  customerId: z.uuid().optional().catch(undefined),
  lifecycleStatus: z.enum(LIFECYCLE_STATUSES).optional().catch(undefined),
  compliant: z.boolean().optional().catch(undefined),
});

export type ToolSearch = z.infer<typeof toolSearchQuery>;

export interface McpToolView {
  readonly id: string;
  readonly customerId: string;
  readonly productId: string;
  readonly repositoryId: string;
  readonly toolName: string;
  readonly category: ToolCategory;
  readonly riskTier: RiskTier;
  readonly lifecycleStatus: LifecycleStatus;
  readonly templateVersion: string | null;
  readonly sourceFilePath: string;
  readonly contractCompliance: ContractCompliance;
  readonly prUrl: string | null;
  /** `feature/agentlab-*` branch of the governed PR that introduced the tool (015). */
  readonly featureBranch: string | null;
  readonly approvedById: string | null;
  readonly createdAt: string;
}

const complianceFlags = Object.fromEntries(CONTRACT_CHECK_KEYS.map((key) => [key, z.boolean()])) as Record<
  ContractCheckKey,
  z.ZodBoolean
>;

export const mcpToolResponseSchema: z.ZodType<McpToolView> = z.object({
  id: z.string(),
  customerId: z.string(),
  productId: z.string(),
  repositoryId: z.string(),
  toolName: z.string(),
  category: z.enum(TOOL_CATEGORIES),
  riskTier: z.enum(RISK_TIERS),
  lifecycleStatus: z.enum(LIFECYCLE_STATUSES),
  templateVersion: z.string().nullable(),
  sourceFilePath: z.string(),
  contractCompliance: z.object({ ...complianceFlags, isCompliant: z.boolean() }),
  prUrl: z.string().nullable(),
  featureBranch: z.string().nullable(),
  approvedById: z.string().nullable(),
  createdAt: z.string(),
});

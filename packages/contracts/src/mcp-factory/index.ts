import { z } from "zod";
import { CONTRACT_CHECK_KEYS, RISK_TIERS, toolNameSchema, type ContractCheckKey, type RiskTier } from "../catalog/index.js";
import { pageSearch, paginationQuery } from "../pagination/index.js";

/** Prompt cap (characters) for one change request. */
export const MAX_PROMPT_LENGTH = 4000;
const MIN_PROMPT_LENGTH = 10;
/** Cap for the stored unified diff (characters). */
export const MAX_DIFF_LENGTH = 524_288;

/** Version of the Golden Secure Template (`templates/mcp-mas-secure-tool/`) stamped into the catalog. */
export const GOLDEN_TEMPLATE_VERSION = "mas-secure-tool@1.0.0";
/** Path of the golden wrapper inside a client MCP repository. */
export const GOLDEN_WRAPPER_PATH = "tools/secure-tool-wrapper.ts";
/**
 * sha256 (hex, LF line endings) of `templates/mcp-mas-secure-tool/secure-tool-wrapper.ts` for
 * GOLDEN_TEMPLATE_VERSION. A client wrapper with another digest fails MCP-009.
 */
export const GOLDEN_WRAPPER_SHA256 = "e0094765522fc5804827c31b16f6bb4b5f658b176c85664e836e0b9f45c4d03e";

export const PROPOSAL_MODES = ["mcp_custom_tool", "product_repo_change"] as const;
export const PROPOSAL_STATUSES = [
  "queued",
  "generating",
  "gate_failed",
  "pending_approval",
  "approved",
  "rejected",
  "publishing",
  "pr_open",
  "failed",
] as const;
export const GATE_CATEGORIES = ["scope", "contract", "sca", "sast", "secret", "verify"] as const;

/** Stable rule codes reported by the AI-Code Security & MAS Contract Gate. */
export const GATE_RULES = [
  "SCOPE-001",
  "SCOPE-002",
  "SCOPE-003",
  "SCOPE-004",
  "SCOPE-005",
  "SCOPE-006",
  "SCOPE-007",
  "SCOPE-008",
  "MCP-001",
  "MCP-002",
  "MCP-003",
  "MCP-004",
  "MCP-005",
  "MCP-006",
  "MCP-007",
  "MCP-008",
  "MCP-009",
  "MCP-010",
  "SCA-001",
  "SCA-002",
  "SCA-003",
  "SCA-004",
  "SAST-001",
  "SAST-002",
  "SAST-003",
  "SECRET-001",
  "VERIFY-001",
  "VERIFY-002",
] as const;

export type ProposalMode = (typeof PROPOSAL_MODES)[number];
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export type GateCategory = (typeof GATE_CATEGORIES)[number];
export type GateRule = (typeof GATE_RULES)[number];

/**
 * Statuses after which a proposal no longer blocks a new one for the same tool (same predicate as the
 * partial unique index). `pr_open` is included: after the PR the tool can be iterated (QA feedback).
 */
export const CLOSED_STATUSES: readonly ProposalStatus[] = ["rejected", "failed", "gate_failed", "pr_open"];

export const FACTORY_MESSAGES = {
  toolNameRequired: { i18nKey: "factory.validation.toolNameRequired" },
  repositoryRole: { i18nKey: "factory.validation.repositoryRole" },
  promptCredential: { i18nKey: "factory.validation.promptCredential" },
} as const;

export const proposalCreateSchema = z
  .object({
    customerId: z.uuid(),
    productId: z.uuid(),
    repositoryId: z.uuid(),
    mode: z.enum(PROPOSAL_MODES),
    toolName: toolNameSchema.optional(),
    riskTier: z.enum(RISK_TIERS),
    prompt: z.string().trim().min(MIN_PROMPT_LENGTH).max(MAX_PROMPT_LENGTH),
  })
  .strict()
  .refine((value) => value.mode !== "mcp_custom_tool" || value.toolName !== undefined, {
    message: FACTORY_MESSAGES.toolNameRequired.i18nKey,
    path: ["toolName"],
  });

export const proposalListQuery = paginationQuery(["createdAt", "status"]).extend({
  customerId: z.uuid().optional(),
  repositoryId: z.uuid().optional(),
  mode: z.enum(PROPOSAL_MODES).optional(),
  status: z.enum(PROPOSAL_STATUSES).optional(),
});

/** URL search state of the Fábrica MCP and Aprobaciones pages. Invalid values are dropped. */
export const proposalSearchQuery = z.object({
  page: pageSearch,
  status: z.enum(PROPOSAL_STATUSES).optional().catch(undefined),
  proposalId: z.uuid().optional().catch(undefined),
});

export type ProposalCreate = z.infer<typeof proposalCreateSchema>;
export type ProposalCreateInput = z.input<typeof proposalCreateSchema>;
export type ProposalListQuery = z.infer<typeof proposalListQuery>;
export type ProposalSearch = z.infer<typeof proposalSearchQuery>;

export interface GateFinding {
  readonly rule: GateRule;
  readonly category: GateCategory;
  readonly path: string;
}

export interface GateReport {
  readonly isPassed: boolean;
  readonly findings: readonly GateFinding[];
  readonly compliance: Readonly<Record<ContractCheckKey, boolean>>;
}

export interface ArtifactView {
  readonly filePath: string;
  readonly changeType: "added" | "modified";
  readonly linesAdded: number;
  readonly linesRemoved: number;
  readonly sha256: string;
}

export interface ProposalView {
  readonly id: string;
  readonly customerId: string;
  readonly productId: string;
  readonly repositoryId: string;
  readonly mode: ProposalMode;
  readonly toolName: string | null;
  readonly riskTier: RiskTier;
  readonly status: ProposalStatus;
  readonly baseBranch: string;
  readonly targetBranch: string;
  readonly baseCommitSha: string | null;
  readonly featureBranch: string | null;
  readonly errorCode: string | null;
  readonly prNumber: number | null;
  readonly prUrl: string | null;
  readonly requestedById: string;
  readonly approvedById: string | null;
  readonly createdAt: string;
}

export interface ProposalDetailView extends ProposalView {
  readonly prompt: string;
  readonly diffText: string | null;
  readonly report: GateReport | null;
  readonly artifacts: readonly ArtifactView[];
}

export interface ProposalAccepted {
  readonly id: string;
  readonly customerId: string;
  readonly status: ProposalStatus;
  readonly mode: ProposalMode;
  readonly repositoryId: string;
  readonly riskTier: RiskTier;
}

const complianceShape = Object.fromEntries(CONTRACT_CHECK_KEYS.map((key) => [key, z.boolean()])) as Record<ContractCheckKey, z.ZodBoolean>;

export const gateReportResponseSchema: z.ZodType<GateReport> = z.object({
  isPassed: z.boolean(),
  findings: z.array(z.object({ rule: z.enum(GATE_RULES), category: z.enum(GATE_CATEGORIES), path: z.string() })),
  compliance: z.object(complianceShape),
});

const proposalShape = {
  id: z.string(),
  customerId: z.string(),
  productId: z.string(),
  repositoryId: z.string(),
  mode: z.enum(PROPOSAL_MODES),
  toolName: z.string().nullable(),
  riskTier: z.enum(RISK_TIERS),
  status: z.enum(PROPOSAL_STATUSES),
  baseBranch: z.string(),
  targetBranch: z.string(),
  baseCommitSha: z.string().nullable(),
  featureBranch: z.string().nullable(),
  errorCode: z.string().nullable(),
  prNumber: z.number().int().nullable(),
  prUrl: z.string().nullable(),
  requestedById: z.string(),
  approvedById: z.string().nullable(),
  createdAt: z.string(),
};

export const proposalResponseSchema: z.ZodType<ProposalView> = z.object(proposalShape);

export const proposalDetailResponseSchema: z.ZodType<ProposalDetailView> = z.object({
  ...proposalShape,
  prompt: z.string(),
  diffText: z.string().nullable(),
  report: gateReportResponseSchema.nullable(),
  artifacts: z.array(
    z.object({
      filePath: z.string(),
      changeType: z.enum(["added", "modified"]),
      linesAdded: z.number().int(),
      linesRemoved: z.number().int(),
      sha256: z.string(),
    }),
  ),
});

export const proposalAcceptedResponseSchema: z.ZodType<ProposalAccepted> = z.object({
  id: z.string(),
  customerId: z.string(),
  status: z.enum(PROPOSAL_STATUSES),
  mode: z.enum(PROPOSAL_MODES),
  repositoryId: z.string(),
  riskTier: z.enum(RISK_TIERS),
});

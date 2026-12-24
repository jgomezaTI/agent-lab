import { z } from "zod";
import {
  BRANCH_PATTERN,
  branchesDiffer,
  CLIENT_MESSAGES,
  mcpGithubOwnerSchema,
  mcpTemplateRepoSchema,
  repositoryResponseSchema,
} from "../clients/index.js";

const MAX_REPO_NAME = 100;
const MAX_BRANCH = 100;

export const MCP_REPO_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,98}[a-z0-9])?$/;

export const TEMPLATE_MODES = ["builtin", "github_template"] as const;
export type TemplateMode = (typeof TEMPLATE_MODES)[number];

export const PROVISIONING_STATUSES = ["provisioning", "succeeded", "conflict", "failed"] as const;
export type ProvisioningStatus = (typeof PROVISIONING_STATUSES)[number];

export const PROVISIONING_ERROR_CODES = [
  "github_repo_already_exists",
  "mcp_repo_already_assigned",
  "provisioning_in_progress",
  "template_non_compliant",
  "github_unauthorized",
  "github_rate_limited",
  "github_timeout",
  "github_remote_failed",
  "remote_init_failed",
  "provisioning_timeout",
  "missing_org_credential",
  "audit_log_failed",
] as const;
export type ProvisioningErrorCode = (typeof PROVISIONING_ERROR_CODES)[number];

/** Canonical forbidden paths on provisioned MCP server repos (valid REPO_PATH_PATTERN literals, leaving tools/custom writable). */
export const DEFAULT_MCP_FORBIDDEN_PATHS = [
  ".env",
  ".github",
  "package.json",
  "pnpm-lock.yaml",
  "package-lock.json",
  "Dockerfile",
  "src",
  "tools/secure-tool-wrapper.ts",
] as const;

export const MCP_PROVISIONING_MESSAGES = {
  invalidRepoName: { i18nKey: "mcpProvisioning.validation.invalidRepoName" },
  secretRequired: { i18nKey: "mcpProvisioning.validation.secretRequired" },
  templateRepoRequired: { i18nKey: "mcpProvisioning.validation.templateRepoRequired" },
  repoExists: { i18nKey: "mcpProvisioning.errors.repoExists" },
  partialFailure: { i18nKey: "mcpProvisioning.errors.partialFailure" },
  unauthorized: { i18nKey: "mcpProvisioning.errors.unauthorized" },
  alreadyAssigned: { i18nKey: "mcpProvisioning.errors.alreadyAssigned" },
  inProgress: { i18nKey: "mcpProvisioning.errors.inProgress" },
  templateNonCompliant: { i18nKey: "mcpProvisioning.errors.templateNonCompliant" },
  timeout: { i18nKey: "mcpProvisioning.errors.timeout" },
  remoteFailed: { i18nKey: "mcpProvisioning.errors.remoteFailed" },
  ownerMismatch: { i18nKey: "mcpProvisioning.errors.ownerMismatch" },
  auditFailed: { i18nKey: "mcpProvisioning.errors.auditFailed" },
  timeoutRemoteCreated: { i18nKey: "mcpProvisioning.errors.timeoutRemoteCreated" },
  secretPermissionRequired: { i18nKey: "mcpProvisioning.hints.secretPermissionRequired" },
} as const;

export function isValidMcpRepoName(value: string): boolean {
  if (value.length === 0 || value.length > MAX_REPO_NAME) return false;
  if (!MCP_REPO_NAME_PATTERN.test(value)) return false;
  return !value.includes("..") && !value.endsWith(".git");
}

/** Deterministic, pattern-valid suggested repo name `mcp-<orgSlug>-<productSlug>` (<= 100 chars). */
export function suggestMcpRepoName(orgSlug: string, productSlug: string): string {
  const part = (value: string): string =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const parts = [part(orgSlug), part(productSlug)].filter((segment) => segment.length > 0);
  if (parts.length === 0) return "mcp-server";
  const normalized = `mcp-${parts.join("-")}`.replace(/-{2,}/g, "-");
  const trimmed = normalized.slice(0, MAX_REPO_NAME).replace(/[.-]+$/g, "");
  return trimmed.length > 0 ? trimmed : "mcp-server";
}

export const productIdParamSchema = z.object({ productId: z.uuid() }).strict();

/** O-6: Git ref rules that BRANCH_PATTERN (shared with scanner and other flows) does not enforce. */
export function isGitValidBranchName(branch: string): boolean {
  if (branch.endsWith(".") || branch.endsWith("/") || branch.includes("@{")) return false;
  return branch.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"));
}

const branchSchema = z
  .string()
  .min(1)
  .max(MAX_BRANCH)
  .regex(BRANCH_PATTERN, CLIENT_MESSAGES.invalidBranch.i18nKey)
  .refine(isGitValidBranchName, CLIENT_MESSAGES.invalidBranch.i18nKey);

export const mcpRepoNameSchema = z
  .string()
  .trim()
  .refine(isValidMcpRepoName, MCP_PROVISIONING_MESSAGES.invalidRepoName.i18nKey);

export const mcpProvisionRequestSchema = z
  .object({
    githubOwner: mcpGithubOwnerSchema,
    repoName: mcpRepoNameSchema,
    templateMode: z.enum(TEMPLATE_MODES).default("builtin"),
    templateRepo: mcpTemplateRepoSchema.nullable().optional(),
    productionBranch: branchSchema.default("master"),
    integrationBranch: branchSchema.default("testing"),
    secretRefId: z.uuid().nullable().optional(),
    visibility: z.literal("private").default("private"),
  })
  .strict()
  .refine((value) => branchesDiffer(value.productionBranch, value.integrationBranch), {
    message: CLIENT_MESSAGES.mcpSameBranch.i18nKey,
    path: ["integrationBranch"],
  })
  .refine(
    (value) => value.templateMode !== "github_template" || (value.templateRepo !== null && value.templateRepo !== undefined),
    {
      message: MCP_PROVISIONING_MESSAGES.templateRepoRequired.i18nKey,
      path: ["templateRepo"],
    },
  );

export type McpProvisionRequest = z.infer<typeof mcpProvisionRequestSchema>;
export type McpProvisionRequestInput = z.input<typeof mcpProvisionRequestSchema>;

export const mcpProvisioningJobResponseSchema = z.object({
  id: z.string(),
  customerId: z.string(),
  productId: z.string(),
  requestedBy: z.string(),
  githubOwner: z.string(),
  repoName: z.string(),
  templateMode: z.enum(TEMPLATE_MODES),
  templateRepo: z.string().nullable(),
  productionBranch: z.string(),
  integrationBranch: z.string(),
  secretRefId: z.string().nullable(),
  hasGitCredential: z.boolean(),
  status: z.enum(PROVISIONING_STATUSES),
  repositoryId: z.string().nullable(),
  remoteRepoUrl: z.string().nullable(),
  errorCode: z.enum(PROVISIONING_ERROR_CODES).nullable(),
  correlationId: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
});

export type McpProvisioningJobView = z.infer<typeof mcpProvisioningJobResponseSchema>;

export const mcpProvisionResponseSchema = z.object({
  job: mcpProvisioningJobResponseSchema,
  repository: repositoryResponseSchema,
});

export type McpProvisionResponse = z.infer<typeof mcpProvisionResponseSchema>;

export const mcpProvisioningJobListResponseSchema = z.object({
  items: z.array(mcpProvisioningJobResponseSchema),
});

export type McpProvisioningJobListResponse = z.infer<typeof mcpProvisioningJobListResponseSchema>;

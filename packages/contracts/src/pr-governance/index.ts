import { z } from "zod";

const MAX_REASON = 500;
const MAX_SLUG = 60;
const ID_SUFFIX = 8;

/** `feature/agentlab-<slug>-<id8>`: the only ref AgentLab may push. */
export const FEATURE_BRANCH_PATTERN = /^feature\/agentlab-[a-z0-9-]{1,60}-[a-f0-9]{8}$/;
/** Branch names that are never a push target, whatever the repository configuration says. */
export const RESERVED_BRANCHES = ["master", "main", "testing", "production", "develop"] as const;

export const PR_MESSAGES = { reasonRequired: { i18nKey: "prGovernance.validation.reasonRequired" } } as const;

export const decisionSchema = z
  .object({ reason: z.string().trim().min(1, PR_MESSAGES.reasonRequired.i18nKey).max(MAX_REASON) })
  .strict();

export type Decision = z.infer<typeof decisionSchema>;

/** Deterministic feature branch for one proposal: slug from the tool name (or `change`), suffix from the id. */
export function featureBranchName(proposalId: string, toolName: string | null): string {
  const slug = (toolName ?? "change")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replaceAll(/-+$/g, "");
  const suffix = proposalId.replaceAll("-", "").toLowerCase().slice(0, ID_SUFFIX);
  return `feature/agentlab-${slug === "" ? "change" : slug}-${suffix}`;
}

export interface BranchPolicy {
  readonly productionBranch: string;
  readonly integrationBranch: string;
}

function bareName(branch: string): string {
  return branch.replace(/^refs\/heads\//i, "").toLowerCase();
}

/** Why a push target is refused, or null when it is an allowed feature branch. */
export function protectedBranchViolation(target: string, policy: BranchPolicy): string | null {
  if (/[\s:+*?[\]^~\\]|^-/.test(target)) return "refspec";
  const name = bareName(target);
  const protectedNames = [policy.productionBranch, policy.integrationBranch, ...RESERVED_BRANCHES].map(bareName);
  if (protectedNames.includes(name)) return "protected";
  return FEATURE_BRANCH_PATTERN.test(target) ? null : "not_feature";
}

/** Thrown when any caller tries to push somewhere other than a fresh feature branch. */
export class ProtectedBranchError extends Error {
  constructor(
    readonly attemptedBranch: string,
    readonly violation: string,
  ) {
    super(`push refused: ${violation}`);
    this.name = "ProtectedBranchError";
  }
}

export function assertPushAllowed(target: string, policy: BranchPolicy): void {
  const violation = protectedBranchViolation(target, policy);
  if (violation !== null) throw new ProtectedBranchError(target, violation);
}

export interface PublishView {
  readonly id: string;
  readonly customerId: string;
  readonly prNumber: number;
  readonly prUrl: string;
  readonly baseBranch: string;
  readonly featureBranch: string;
  readonly targetBranch: string;
  readonly baseCommitSha: string;
}

export const publishResponseSchema: z.ZodType<PublishView> = z.object({
  id: z.string(),
  customerId: z.string(),
  prNumber: z.number().int(),
  prUrl: z.string(),
  baseBranch: z.string(),
  featureBranch: z.string(),
  targetBranch: z.string(),
  baseCommitSha: z.string(),
});

import { featureBranchName } from "@agentlab/contracts/pr-governance";

/** Injection token for the Git hosting API. Production binds GitHub; tests bind an in-memory fake. */
export const GIT_HOSTING_PORT = Symbol("GIT_HOSTING_PORT");
/** Injection token for the feature-branch namer (tests bind a tampered namer to prove the push guard). */
export const BRANCH_NAMER = Symbol("BRANCH_NAMER");

export interface PullRequestRequest {
  /** Normalized https clone URL of the repository. */
  readonly repositoryUrl: string;
  /** Repository credential; sent only in the Authorization header. */
  readonly token: string | null;
  readonly head: string;
  readonly base: string;
  readonly title: string;
  readonly body: string;
}

export interface PullRequest {
  readonly number: number;
  readonly url: string;
}

export interface GitHostingPort {
  /** Throws `unsupported_host` when the repository URL cannot get a PR here (checked before any push). */
  assertSupported(repositoryUrl: string): void;
  /** Opens a draft PR `head -> base`, or returns the open PR with this head and base (idempotent). */
  openPullRequest(request: PullRequestRequest): Promise<PullRequest>;
}

export interface FeatureBranchNamer {
  name(proposalId: string, toolName: string | null): string;
}

export class DefaultBranchNamer implements FeatureBranchNamer {
  name(proposalId: string, toolName: string | null): string {
    return featureBranchName(proposalId, toolName);
  }
}

export class HostingError extends Error {
  constructor(readonly code: "hosting_unauthorized" | "hosting_failed" | "unsupported_host") {
    super(code);
    this.name = "HostingError";
  }
}

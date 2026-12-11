import type { BranchPolicy } from "@agentlab/contracts/pr-governance";
import type { GateFile } from "./gates.token.js";

/** Injection token for the ephemeral Git workspace. E2E binds a runner whose remotes are local bare repositories. */
export const GIT_WORKSPACE_PORT = Symbol("GIT_WORKSPACE_PORT");

export interface WorkspaceRequest {
  readonly url: string;
  /** Always the repository's production branch (`master`): the only allowed base. */
  readonly branch: string;
  /** HTTPS token, child environment only (never argv or logs). */
  readonly token: string | null;
}

export interface StagedChanges {
  readonly files: readonly GateFile[];
  readonly diffText: string;
}

export interface PublishRequest {
  readonly branch: string;
  readonly message: string;
  readonly policy: BranchPolicy;
  /**
   * Author and committer date. A fixed date (the proposal's creation) makes a retry rebuild the
   * same commit on the same master HEAD, so re-pushing the feature branch is a no-op.
   */
  readonly committedAt: Date;
}

export interface Workspace {
  readonly dir: string;
  /** `git rev-parse HEAD` right after the clone of the production branch. */
  readonly baseCommitSha: string;
  trackedFiles(): Promise<ReadonlySet<string>>;
  /** UTF-8 content of a tracked regular file (no symlinks, no paths outside the clone). */
  readFile(path: string): Promise<string>;
  writeFiles(files: readonly { readonly path: string; readonly content: string }[]): Promise<void>;
  /** `git apply --check` first; a malformed patch or one that does not apply throws `WorkspaceError("patch_rejected")`. */
  applyPatch(patch: string): Promise<void>;
  stagedChanges(): Promise<StagedChanges>;
  /** Creates `branch` from HEAD, commits, and pushes only `HEAD:refs/heads/<branch>`. Returns the new commit. */
  publish(request: PublishRequest): Promise<string>;
  dispose(): Promise<void>;
}

export interface GitWorkspacePort {
  open(request: WorkspaceRequest): Promise<Workspace>;
}

export class WorkspaceError extends Error {
  constructor(readonly code: "clone_failed" | "patch_rejected" | "unsafe_path" | "push_failed" | "branch_exists") {
    super(code);
    this.name = "WorkspaceError";
  }
}

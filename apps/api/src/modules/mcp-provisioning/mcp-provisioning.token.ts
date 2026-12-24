import type { ProvisioningErrorCode, TemplateMode } from "@agentlab/contracts/mcp-provisioning";
import type { HttpStatus } from "@nestjs/common";

export const GITHUB_PROVISIONING_PORT = Symbol("GITHUB_PROVISIONING_PORT");
export const GITHUB_REQUEST_TIMEOUT_MS = 15_000;
export const PROVISIONING_BUDGET_MS = 45_000;
export const STALE_PROVISIONING_MS = 90_000;
export const TEMPLATE_POLL_ATTEMPTS = 5;
export const TEMPLATE_POLL_DELAY_MS = 400;

export type ProvisioningErrorStatus =
  | HttpStatus.CONFLICT
  | HttpStatus.UNPROCESSABLE_ENTITY
  | HttpStatus.BAD_GATEWAY
  | HttpStatus.GATEWAY_TIMEOUT;

export interface StarterFile {
  readonly path: string;
  readonly content: string;
}

export interface RemoteProvisionRequest {
  readonly token: string;
  readonly githubOwner: string;
  readonly repoName: string;
  readonly templateMode: TemplateMode;
  readonly templateRepo: string | null;
  readonly productionBranch: string;
  readonly integrationBranch: string;
  readonly starterFiles: readonly StarterFile[];
  readonly onRepositoryCreated: (remoteRepoUrl: string) => Promise<void>;
}

export interface RemoteProvisionResult {
  readonly gitUrl: string;
  readonly initialCommitSha: string;
}

/** Injectable GitHub REST API port (zero git subprocesses, zero tokens on disk). */
export interface GitHubProvisioningPort {
  provisionRepository(request: RemoteProvisionRequest): Promise<RemoteProvisionResult>;
}

/** Structured remote failure raised by GitHubProvisioningService without leaking tokens or raw payloads. */
export class ProvisioningRemoteError extends Error {
  constructor(
    readonly code: ProvisioningErrorCode,
    readonly httpStatus: ProvisioningErrorStatus,
    readonly remoteRepoUrl?: string,
  ) {
    super(code);
    this.name = "ProvisioningRemoteError";
  }
}

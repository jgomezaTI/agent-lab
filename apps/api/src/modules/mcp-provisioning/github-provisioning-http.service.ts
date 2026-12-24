import { HttpStatus, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { configString } from "../../config/read.js";
import { SystemClock } from "../platform/index.js";
import { GITHUB_REQUEST_TIMEOUT_MS, ProvisioningRemoteError } from "./mcp-provisioning.token.js";

export interface GitHubCallOptions {
  readonly method: "GET" | "POST" | "PATCH";
  readonly path: string;
  readonly token: string;
  readonly deadlineMs: number;
  readonly body?: object;
}

export interface GitHubHttpResult {
  readonly status: number;
  readonly headers: Headers;
  readonly data: unknown;
}

const PUBLIC_GITHUB_API_BASE_URL = "https://api.github.com";
const DEPLOYED_ENVIRONMENTS: readonly string[] = ["staging", "prod", "production"];

/**
 * O-4: provisioning only talks to https://api.github.com in deployed environments (NODE_ENV=production or
 * AGENTLAB_ENV staging/prod/production). Local and test runs keep the configured GITHUB_API_BASE_URL so the
 * local GitHub mock still works. Scoped to provisioning so pr-governance keeps its current behaviour.
 */
export function provisioningApiBaseUrl(configured: string, nodeEnv: unknown, agentlabEnv: unknown): string {
  const isDeployed = nodeEnv === "production" || (typeof agentlabEnv === "string" && DEPLOYED_ENVIRONMENTS.includes(agentlabEnv.trim()));
  return isDeployed ? PUBLIC_GITHUB_API_BASE_URL : configured;
}

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY_REQUESTS = 429;

function isRateLimit(status: number, headers: Headers): boolean {
  return status === HTTP_TOO_MANY_REQUESTS || (status === HTTP_FORBIDDEN && headers.get("x-ratelimit-remaining") === "0");
}

export function mapGitHubFailure(result: GitHubHttpResult, remoteUrl?: string): ProvisioningRemoteError {
  if (isRateLimit(result.status, result.headers)) {
    return new ProvisioningRemoteError("github_rate_limited", HttpStatus.GATEWAY_TIMEOUT, remoteUrl);
  }
  if (result.status === HTTP_UNAUTHORIZED || result.status === HTTP_FORBIDDEN) {
    return new ProvisioningRemoteError("github_unauthorized", HttpStatus.BAD_GATEWAY, remoteUrl);
  }
  const code = remoteUrl === undefined ? "github_remote_failed" : "remote_init_failed";
  return new ProvisioningRemoteError(code, HttpStatus.BAD_GATEWAY, remoteUrl);
}

/** Strict GitHub REST HTTP transport (redirect: error, bounded timeout, no token logging). */
@Injectable()
export class GitHubProvisioningHttpService {
  constructor(private readonly config: ConfigService, private readonly clock: SystemClock) {}

  async call(options: GitHubCallOptions): Promise<GitHubHttpResult> {
    const remaining = options.deadlineMs - this.clock.now();
    if (remaining <= 0) throw new ProvisioningRemoteError("github_timeout", HttpStatus.GATEWAY_TIMEOUT);
    const timeoutMs = Math.min(GITHUB_REQUEST_TIMEOUT_MS, remaining);
    const base = provisioningApiBaseUrl(
      configString(this.config, "GITHUB_API_BASE_URL"),
      this.config.get("NODE_ENV"),
      this.config.get("AGENTLAB_ENV"),
    );
    let response: Response;
    try {
      response = await fetch(`${base}${options.path}`, {
        method: options.method,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${options.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch (error) {
      const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new ProvisioningRemoteError(
        isTimeout ? "github_timeout" : "github_remote_failed",
        isTimeout ? HttpStatus.GATEWAY_TIMEOUT : HttpStatus.BAD_GATEWAY,
      );
    }
    return { status: response.status, headers: response.headers, data: this.parseJsonBody(await response.text(), response.status) };
  }

  private parseJsonBody(text: string, status: number): unknown {
    if (text.length === 0 || !text.trim().startsWith("{")) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      Logger.warn(`Non-JSON GitHub response body (status=${String(status)}): ${error instanceof Error ? error.name : "parse_error"}`);
      return null;
    }
  }
}

import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { configString } from "../../config/read.js";
import { HostingError, type GitHostingPort, type PullRequest, type PullRequestRequest } from "./pr-governance.token.js";

const HOSTING_TIMEOUT_MS = 15_000;
const GITHUB_REPO = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
const pullResponseSchema = z.object({
  number: z.number().int().positive(),
  html_url: z.url({ protocol: /^https$/ }),
  base: z.object({ ref: z.string() }).optional(),
});
const pullListResponseSchema = z.array(pullResponseSchema);

/** GitHub REST adapter (native fetch). Draft PRs only, no redirects, the token only in the header. */
@Injectable()
export class GitHubHosting implements GitHostingPort {
  constructor(private readonly config: ConfigService) {}

  assertSupported(repositoryUrl: string): void {
    this.ownerAndName(repositoryUrl);
  }

  private ownerAndName(repositoryUrl: string): { readonly owner: string; readonly name: string } {
    const match = GITHUB_REPO.exec(repositoryUrl);
    if (match?.[1] === undefined || match[2] === undefined) throw new HostingError("unsupported_host");
    return { owner: match[1], name: match[2] };
  }

  async openPullRequest(request: PullRequestRequest): Promise<PullRequest> {
    const { owner, name } = this.ownerAndName(request.repositoryUrl);
    if (request.token === null) throw new HostingError("hosting_unauthorized");
    const repo = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
    const query = `state=open&head=${encodeURIComponent(`${owner}:${request.head}`)}&base=${encodeURIComponent(request.base)}`;
    const existing = pullListResponseSchema.safeParse(await this.call(`/repos/${repo}/pulls?${query}`, request.token));
    const found = existing.success ? existing.data.find((pull) => pull.base?.ref === request.base) : undefined;
    if (found !== undefined) return { number: found.number, url: found.html_url };
    const body = { title: request.title, head: request.head, base: request.base, body: request.body, draft: true };
    const created = pullResponseSchema.safeParse(await this.call(`/repos/${repo}/pulls`, request.token, body));
    if (!created.success) throw new HostingError("hosting_failed");
    return { number: created.data.number, url: created.data.html_url };
  }

  private async call(path: string, token: string, body?: object): Promise<unknown> {
    const base = configString(this.config, "GITHUB_API_BASE_URL");
    const response = await fetch(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.timeout(HOSTING_TIMEOUT_MS),
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }).catch(() => {
      throw new HostingError("hosting_failed");
    });
    if (response.status === 401 || response.status === 403) throw new HostingError("hosting_unauthorized");
    if (!response.ok) throw new HostingError("hosting_failed");
    const payload: unknown = await response.json();
    return payload;
  }
}

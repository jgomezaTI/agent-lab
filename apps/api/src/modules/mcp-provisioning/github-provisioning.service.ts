import { GOLDEN_WRAPPER_PATH, GOLDEN_WRAPPER_SHA256 } from "@agentlab/contracts/mcp-factory";
import { HttpStatus, Injectable } from "@nestjs/common";
import { z } from "zod";
import { SystemClock } from "../platform/index.js";
import { GitHubProvisioningHttpService, mapGitHubFailure, type GitHubHttpResult } from "./github-provisioning-http.service.js";
import {
  PROVISIONING_BUDGET_MS,
  ProvisioningRemoteError,
  TEMPLATE_POLL_ATTEMPTS,
  TEMPLATE_POLL_DELAY_MS,
  type GitHubProvisioningPort,
  type RemoteProvisionRequest,
  type RemoteProvisionResult,
  type StarterFile,
} from "./mcp-provisioning.token.js";
import { normalizedSha256 } from "./starter-blueprint.service.js";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

const repoCreatedResponseSchema = z.object({ default_branch: z.string().min(1) });
const userResponseSchema = z.object({ login: z.string().min(1) });
const refResponseSchema = z.object({ object: z.object({ sha: z.string().min(1) }) });
const shaResponseSchema = z.object({ sha: z.string().min(1) });
const contentResponseSchema = z.object({ content: z.string(), encoding: z.literal("base64") });

interface RepoTarget {
  readonly owner: string;
  readonly repo: string;
  readonly token: string;
  readonly gitUrl: string;
  readonly deadlineMs: number;
}

interface BranchSyncInput {
  readonly createdBranch: string;
  readonly commitSha: string;
  readonly productionBranch: string;
  readonly integrationBranch: string;
}

function canonicalGitUrl(owner: string, repo: string): string {
  return `https://github.com/${owner}/${repo}.git`;
}

function encodeRepoPath(owner: string, repo: string): string {
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

function encodeBranchPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

function hasNameTakenError(data: unknown): boolean {
  return JSON.stringify(data ?? "").toLowerCase().includes("already exists");
}

function decodeBase64(encoded: string): string {
  return Buffer.from(encoded.replace(/\s+/g, ""), "base64").toString("utf8");
}

/** Pure GitHub REST API provisioning adapter (zero git subprocesses, zero force: true). */
@Injectable()
export class GitHubProvisioningService implements GitHubProvisioningPort {
  private readonly waitMs: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      globalThis.setTimeout(resolve, ms);
    });

  constructor(private readonly http: GitHubProvisioningHttpService, private readonly clock: SystemClock) {}

  /** Test seam for zero-latency template polling in unit tests. */
  withDelay(delay: (ms: number) => Promise<void>): GitHubProvisioningService {
    const clone = Object.create(GitHubProvisioningService.prototype) as GitHubProvisioningService;
    return Object.assign(clone, this, { waitMs: delay });
  }

  async provisionRepository(request: RemoteProvisionRequest): Promise<RemoteProvisionResult> {
    const gitUrl = canonicalGitUrl(request.githubOwner, request.repoName);
    const deadlineMs = this.clock.now() + PROVISIONING_BUDGET_MS;
    await this.assertRepoAvailable(request, gitUrl, deadlineMs);
    if (request.templateMode === "github_template") {
      return this.provisionFromTemplate(request, gitUrl, deadlineMs);
    }
    return this.provisionBuiltinStarter(request, gitUrl, deadlineMs);
  }

  private async assertRepoAvailable(request: RemoteProvisionRequest, gitUrl: string, deadlineMs: number): Promise<void> {
    const res = await this.http.call({
      method: "GET",
      path: `/repos/${encodeRepoPath(request.githubOwner, request.repoName)}`,
      token: request.token,
      deadlineMs,
    });
    if (res.status === HTTP_OK) throw new ProvisioningRemoteError("github_repo_already_exists", HttpStatus.CONFLICT, gitUrl);
    if (res.status === HTTP_NOT_FOUND) return;
    throw mapGitHubFailure(res);
  }

  private async provisionBuiltinStarter(
    request: RemoteProvisionRequest,
    gitUrl: string,
    deadlineMs: number,
  ): Promise<RemoteProvisionResult> {
    const createdBranch = await this.createEmptyPrivateRepo(request, gitUrl, deadlineMs);
    await request.onRepositoryCreated(gitUrl);
    const target: RepoTarget = { owner: request.githubOwner, repo: request.repoName, token: request.token, gitUrl, deadlineMs };
    const bootstrapSha = await this.readBranchSha(target, createdBranch);
    const commitSha = await this.createStarterCommit(target, bootstrapSha, request.starterFiles);
    await this.reconcileBranches(target, {
      createdBranch,
      commitSha,
      productionBranch: request.productionBranch,
      integrationBranch: request.integrationBranch,
    });
    return { gitUrl, initialCommitSha: commitSha };
  }

  private async createEmptyPrivateRepo(request: RemoteProvisionRequest, gitUrl: string, deadlineMs: number): Promise<string> {
    const payload = { name: request.repoName, private: true, auto_init: true };
    const orgRes = await this.http.call({
      method: "POST",
      path: `/orgs/${encodeURIComponent(request.githubOwner)}/repos`,
      token: request.token,
      deadlineMs,
      body: payload,
    });
    const finalRes = orgRes.status === HTTP_NOT_FOUND ? await this.createUserRepo(request, payload, deadlineMs) : orgRes;
    if (finalRes.status === HTTP_CONFLICT || (finalRes.status === HTTP_UNPROCESSABLE && hasNameTakenError(finalRes.data))) {
      throw new ProvisioningRemoteError("github_repo_already_exists", HttpStatus.CONFLICT, gitUrl);
    }
    if (finalRes.status !== HTTP_CREATED) throw mapGitHubFailure(finalRes);
    const parsed = repoCreatedResponseSchema.safeParse(finalRes.data);
    if (!parsed.success) throw new ProvisioningRemoteError("remote_init_failed", HttpStatus.BAD_GATEWAY, gitUrl);
    return parsed.data.default_branch;
  }

  private async createUserRepo(request: RemoteProvisionRequest, payload: object, deadlineMs: number): Promise<GitHubHttpResult> {
    const userRes = await this.http.call({ method: "GET", path: "/user", token: request.token, deadlineMs });
    if (userRes.status !== HTTP_OK) throw mapGitHubFailure(userRes);
    const parsed = userResponseSchema.safeParse(userRes.data);
    if (!parsed.success || parsed.data.login.toLowerCase() !== request.githubOwner.toLowerCase()) {
      throw new ProvisioningRemoteError("github_unauthorized", HttpStatus.BAD_GATEWAY);
    }
    return this.http.call({ method: "POST", path: "/user/repos", token: request.token, deadlineMs, body: payload });
  }

  private async provisionFromTemplate(
    request: RemoteProvisionRequest,
    gitUrl: string,
    deadlineMs: number,
  ): Promise<RemoteProvisionResult> {
    const [templateOwner, templateRepo] = (request.templateRepo ?? "").split("/");
    if (templateOwner === undefined || templateRepo === undefined) {
      throw new ProvisioningRemoteError("template_non_compliant", HttpStatus.UNPROCESSABLE_ENTITY);
    }
    await this.verifyWrapperContent({ owner: templateOwner, repo: templateRepo, token: request.token, deadlineMs });
    const genRes = await this.http.call({
      method: "POST",
      path: `/repos/${encodeRepoPath(templateOwner, templateRepo)}/generate`,
      token: request.token,
      deadlineMs,
      body: { owner: request.githubOwner, name: request.repoName, private: true, include_all_branches: false },
    });
    if (genRes.status === HTTP_CONFLICT || (genRes.status === HTTP_UNPROCESSABLE && hasNameTakenError(genRes.data))) {
      throw new ProvisioningRemoteError("github_repo_already_exists", HttpStatus.CONFLICT, gitUrl);
    }
    if (genRes.status !== HTTP_CREATED) throw mapGitHubFailure(genRes);
    const parsed = repoCreatedResponseSchema.safeParse(genRes.data);
    if (!parsed.success) throw new ProvisioningRemoteError("remote_init_failed", HttpStatus.BAD_GATEWAY, gitUrl);
    await request.onRepositoryCreated(gitUrl);

    const target: RepoTarget = { owner: request.githubOwner, repo: request.repoName, token: request.token, gitUrl, deadlineMs };
    const commitSha = await this.pollBranchSha(target, parsed.data.default_branch);
    await this.verifyWrapperContent({ owner: target.owner, repo: target.repo, token: target.token, deadlineMs, ref: commitSha, remoteUrl: gitUrl });
    await this.reconcileBranches(target, {
      createdBranch: parsed.data.default_branch,
      commitSha,
      productionBranch: request.productionBranch,
      integrationBranch: request.integrationBranch,
    });
    return { gitUrl, initialCommitSha: commitSha };
  }

  private async verifyWrapperContent(input: {
    readonly owner: string;
    readonly repo: string;
    readonly token: string;
    readonly deadlineMs: number;
    readonly ref?: string;
    readonly remoteUrl?: string;
  }): Promise<void> {
    const suffix = input.ref === undefined ? "" : `?ref=${encodeURIComponent(input.ref)}`;
    const res = await this.http.call({
      method: "GET",
      path: `/repos/${encodeRepoPath(input.owner, input.repo)}/contents/${GOLDEN_WRAPPER_PATH}${suffix}`,
      token: input.token,
      deadlineMs: input.deadlineMs,
    });
    if (res.status === HTTP_NOT_FOUND) {
      throw new ProvisioningRemoteError("template_non_compliant", HttpStatus.UNPROCESSABLE_ENTITY, input.remoteUrl);
    }
    if (res.status !== HTTP_OK) throw mapGitHubFailure(res, input.remoteUrl);
    const parsed = contentResponseSchema.safeParse(res.data);
    if (!parsed.success || normalizedSha256(decodeBase64(parsed.data.content)) !== GOLDEN_WRAPPER_SHA256) {
      throw new ProvisioningRemoteError("template_non_compliant", HttpStatus.UNPROCESSABLE_ENTITY, input.remoteUrl);
    }
  }

  private async readBranchSha(target: RepoTarget, branch: string): Promise<string> {
    const res = await this.http.call({
      method: "GET",
      path: `/repos/${encodeRepoPath(target.owner, target.repo)}/git/ref/heads/${encodeBranchPath(branch)}`,
      token: target.token,
      deadlineMs: target.deadlineMs,
    });
    if (res.status !== HTTP_OK) throw mapGitHubFailure(res, target.gitUrl);
    const parsed = refResponseSchema.safeParse(res.data);
    if (!parsed.success) throw new ProvisioningRemoteError("remote_init_failed", HttpStatus.BAD_GATEWAY, target.gitUrl);
    return parsed.data.object.sha;
  }

  private async pollBranchSha(target: RepoTarget, branch: string): Promise<string> {
    for (let attempt = 1; attempt <= TEMPLATE_POLL_ATTEMPTS; attempt += 1) {
      const res = await this.http.call({
        method: "GET",
        path: `/repos/${encodeRepoPath(target.owner, target.repo)}/git/ref/heads/${encodeBranchPath(branch)}`,
        token: target.token,
        deadlineMs: target.deadlineMs,
      });
      if (res.status === HTTP_OK) {
        const parsed = refResponseSchema.safeParse(res.data);
        if (parsed.success) return parsed.data.object.sha;
      }
      if (res.status !== HTTP_NOT_FOUND && res.status !== HTTP_CONFLICT) throw mapGitHubFailure(res, target.gitUrl);
      if (attempt < TEMPLATE_POLL_ATTEMPTS) await this.waitMs(TEMPLATE_POLL_DELAY_MS);
    }
    throw new ProvisioningRemoteError("remote_init_failed", HttpStatus.BAD_GATEWAY, target.gitUrl);
  }

  private async createStarterCommit(target: RepoTarget, bootstrapSha: string, files: readonly StarterFile[]): Promise<string> {
    const repoPath = encodeRepoPath(target.owner, target.repo);
    const treeEntries: { path: string; mode: "100644"; type: "blob"; sha: string }[] = [];
    for (const file of files) {
      const blobRes = await this.http.call({
        method: "POST",
        path: `/repos/${repoPath}/git/blobs`,
        token: target.token,
        deadlineMs: target.deadlineMs,
        body: { content: Buffer.from(file.content, "utf8").toString("base64"), encoding: "base64" },
      });
      const blob = shaResponseSchema.safeParse(blobRes.data);
      if (blobRes.status !== HTTP_CREATED || !blob.success) throw mapGitHubFailure(blobRes, target.gitUrl);
      treeEntries.push({ path: file.path, mode: "100644", type: "blob", sha: blob.data.sha });
    }
    const treeRes = await this.http.call({ method: "POST", path: `/repos/${repoPath}/git/trees`, token: target.token, deadlineMs: target.deadlineMs, body: { tree: treeEntries } });
    const tree = shaResponseSchema.safeParse(treeRes.data);
    if (treeRes.status !== HTTP_CREATED || !tree.success) throw mapGitHubFailure(treeRes, target.gitUrl);
    const commitRes = await this.http.call({
      method: "POST",
      path: `/repos/${repoPath}/git/commits`,
      token: target.token,
      deadlineMs: target.deadlineMs,
      body: { message: "chore: initialize MAS MCP server starter", tree: tree.data.sha, parents: [bootstrapSha] },
    });
    const commit = shaResponseSchema.safeParse(commitRes.data);
    if (commitRes.status !== HTTP_CREATED || !commit.success) throw mapGitHubFailure(commitRes, target.gitUrl);
    return commit.data.sha;
  }

  private async reconcileBranches(target: RepoTarget, branches: BranchSyncInput): Promise<void> {
    const repoPath = encodeRepoPath(target.owner, target.repo);
    for (const branch of [branches.productionBranch, branches.integrationBranch]) {
      const isCreated = branch === branches.createdBranch;
      const res = isCreated
        ? await this.http.call({ method: "PATCH", path: `/repos/${repoPath}/git/refs/heads/${encodeBranchPath(branch)}`, token: target.token, deadlineMs: target.deadlineMs, body: { sha: branches.commitSha, force: false } })
        : await this.http.call({ method: "POST", path: `/repos/${repoPath}/git/refs`, token: target.token, deadlineMs: target.deadlineMs, body: { ref: `refs/heads/${branch}`, sha: branches.commitSha } });
      if (res.status !== HTTP_OK && res.status !== HTTP_CREATED) throw mapGitHubFailure(res, target.gitUrl);
    }
    const patchRes = await this.http.call({ method: "PATCH", path: `/repos/${repoPath}`, token: target.token, deadlineMs: target.deadlineMs, body: { default_branch: branches.productionBranch, private: true } });
    if (patchRes.status !== HTTP_OK) throw mapGitHubFailure(patchRes, target.gitUrl);
  }
}

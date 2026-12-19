/** 015 fixtures: governed bare remotes (master != testing), scripted LLM, in-memory PR hosting. No network. */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GitWorkspaceRunner,
  type GitWorkspacePort,
  type LlmCompletion,
  type LlmPort,
  type LlmRequest,
  type Workspace,
  type WorkspaceRequest,
} from "../../src/modules/mcp-factory/index.js";
import type { GitHostingPort, PullRequest, PullRequestRequest } from "../../src/modules/pr-governance/index.js";
import { HostingError } from "../../src/modules/pr-governance/pr-governance.token.js";
import { gitEnvironment } from "../../src/modules/repo-scanner/index.js";
import { writeTree } from "./git-fixtures.e2e.js";
import { mcpTemplatesUrl } from "./mcp-templates.js";

export const GIT = "/usr/bin/git";
const TEMPLATES = mcpTemplatesUrl(import.meta.url);
const IDENTITY = ["-c", "user.name=AgentLab Fixture", "-c", "user.email=fixture@agentlab.test"] as const;

function git(cwd: string, args: string[]): string {
  return execFileSync(GIT, [...IDENTITY, ...args], { cwd, env: gitEnvironment(cwd, null, { isLocalRemoteAllowed: true }), encoding: "utf8" }).trim();
}

export function goldenWrapper(): string {
  return readFileSync(new URL("secure-tool-wrapper.ts", TEMPLATES), "utf8");
}

/** A golden template example rewritten as `tools/custom/<toolName>.ts` of a client MCP repository. */
export function goldenTool(kind: "read" | "write", toolName: string): string {
  return readFileSync(new URL(`example-${kind}-tool.template.ts`, TEMPLATES), "utf8")
    .replace('from "./secure-tool-wrapper"', 'from "../secure-tool-wrapper"')
    .replace(kind === "read" ? "plataforma_recurso_listar" : "plataforma_recurso_actualizar", toolName);
}

/** A GitHub PAT-shaped literal, assembled at runtime so no credential sits in the source. */
export function leakedToken(): string {
  return ["gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("");
}

export interface GovernedRemote {
  readonly bare: string;
  head(branch: string): string;
  /** Every ref and its object id (proves a refused push left the remote untouched). */
  refs(): string;
}

/** Bare remote: `master` with `files`, `testing` one commit ahead (diverged, QA-only file). */
export function governedRemote(files: Readonly<Record<string, string>>, options: { isMcp: boolean } = { isMcp: true }): GovernedRemote {
  const root = mkdtempSync(join(tmpdir(), "agentlab-governed-"));
  const work = join(root, "work");
  mkdirSync(work);
  git(work, ["init", "--quiet", "--initial-branch", "master"]);
  writeTree(work, { "README.md": "# fixture\n", ...(options.isMcp ? { "tools/secure-tool-wrapper.ts": goldenWrapper() } : {}), ...files });
  git(work, ["add", "--all"]);
  git(work, ["commit", "--quiet", "-m", "master"]);
  git(work, ["checkout", "--quiet", "-b", "testing"]);
  writeTree(work, { "QA.md": "testing only\n" });
  git(work, ["add", "--all"]);
  git(work, ["commit", "--quiet", "-m", "testing"]);
  const bare = join(root, "remote.git");
  git(root, ["clone", "--quiet", "--bare", work, bare]);
  return {
    bare,
    head: (branch) => git(bare, ["rev-parse", `refs/heads/${branch}`]),
    refs: () => git(bare, ["for-each-ref", "--format=%(refname) %(objectname)"]),
  };
}

/** Production workspace semantics, with `https://...` URLs mapped to local bare remotes. */
export class FixtureWorkspaces implements GitWorkspacePort {
  readonly opened: WorkspaceRequest[] = [];
  private readonly runner = new GitWorkspaceRunner({ gitBinary: GIT, isLocalRemoteAllowed: true });

  constructor(private readonly remotes: Record<string, GovernedRemote> = {}) {}

  add(url: string, remote: GovernedRemote): void {
    this.remotes[url] = remote;
  }

  open(request: WorkspaceRequest): Promise<Workspace> {
    this.opened.push(request);
    const remote = this.remotes[request.url];
    if (remote === undefined) return this.runner.open({ ...request, url: "file:///nonexistent" });
    return this.runner.open({ ...request, url: `file://${remote.bare}` });
  }
}

export type Scenario = (request: LlmRequest) => string;

/** LLM double: the `[[scenario:NAME]]` marker in the request picks the scripted answer. */
export class ScriptedLlm implements LlmPort {
  readonly requests: LlmRequest[] = [];

  constructor(private readonly scenarios: Readonly<Record<string, Scenario>>) {}

  complete(request: LlmRequest): Promise<LlmCompletion> {
    this.requests.push(request);
    const name = /\[\[scenario:([a-z0-9_-]+)\]\]/.exec(request.user)?.[1] ?? "";
    const scenario = this.scenarios[name];
    if (scenario === undefined) return Promise.reject(new Error("llm_failed"));
    return Promise.resolve({ text: scenario(request), model: "fixture-model" });
  }
}

export function filesAnswer(files: Readonly<Record<string, string>>): string {
  return JSON.stringify({ files: Object.entries(files).map(([path, content]) => ({ path, content })) });
}

/** Unified diff that adds `line` at the end of `path` (one-line file `original`). */
export function appendPatch(path: string, original: string, line: string): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, "@@ -1 +1,2 @@", ` ${original}`, `+${line}`, ""].join("\n");
}

/** Unified diff that creates `path` with one line. */
export function newFilePatch(path: string, line: string): string {
  return [`diff --git a/${path} b/${path}`, "new file mode 100644", "--- /dev/null", `+++ b/${path}`, "@@ -0,0 +1 @@", `+${line}`, ""].join("\n");
}

/** In-memory Git hosting: records PR requests; never touches GitHub. */
export class InMemoryGitHosting implements GitHostingPort {
  readonly requests: PullRequestRequest[] = [];
  shouldFail = false;
  isUnsupported = false;

  assertSupported(): void {
    if (this.isUnsupported) throw new HostingError("unsupported_host");
  }

  openPullRequest(request: PullRequestRequest): Promise<PullRequest> {
    this.requests.push(request);
    if (this.shouldFail) return Promise.reject(new Error("hosting down"));
    const number = this.requests.length;
    return Promise.resolve({ number, url: `https://github.com/fixture/repo/pull/${String(number)}` });
  }
}

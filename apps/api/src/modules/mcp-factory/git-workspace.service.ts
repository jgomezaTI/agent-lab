import { execFile } from "node:child_process";
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { promisify } from "node:util";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { assertPushAllowed } from "@agentlab/contracts/pr-governance";
import { configString } from "../../config/read.js";
import { cloneArgs, gitEnvironment } from "../repo-scanner/index.js";
import { gateFiles, parseRaw } from "./git-changes.service.js";
import {
  WorkspaceError,
  type GitWorkspacePort,
  type PublishRequest,
  type StagedChanges,
  type Workspace,
  type WorkspaceRequest,
} from "./git-workspace.token.js";

const run = promisify(execFile);
const GIT_TIMEOUT_MS = 60_000;
/** 16 MiB of git output per command. */
const MAX_OUTPUT_BYTES = 16_777_216;
/** Plain-text, rename-free diff output (the gates and the comparison read file paths, not renames). */
const DIFF_FLAGS: readonly string[] = ["--no-renames", "--no-ext-diff", "--no-color"];
const COMMIT_IDENTITY: readonly string[] = ["-c", "user.name=AgentLab", "-c", "user.email=agentlab@mas-consultores.cl"];

export interface GitWorkspaceOptions {
  readonly gitBinary: string;
  /** E2E only: accept `file://` remotes (local bare fixtures). Production accepts `https://` only. */
  readonly isLocalRemoteAllowed: boolean;
}

function isSafeRelative(path: string): boolean {
  return path !== "" && !path.startsWith("/") && !path.includes("\\") && !path.split("/").some((part) => part === ".." || part === "." || part === "");
}

/** A diff without blob ids and line numbers, so the same change on another master compares equal. */
function comparable(diff: string): string {
  return diff
    .split("\n")
    .filter((line) => !line.startsWith("index "))
    .map((line) => (line.startsWith("@@") ? "@@" : line))
    .join("\n");
}

/** One ephemeral clone of the production branch. Hooks off, no inherited environment, never force-pushes. */
class EphemeralWorkspace implements Workspace {
  constructor(
    private readonly git: { readonly binary: string; readonly env: Record<string, string>; readonly root: string },
    readonly dir: string,
    readonly baseCommitSha: string,
  ) {}

  private async exec(args: readonly string[], extraEnv: Readonly<Record<string, string>> = {}): Promise<string> {
    const { stdout } = await run(this.git.binary, ["-C", this.dir, "-c", "core.hooksPath=/dev/null", ...args], {
      env: { ...this.git.env, ...extraEnv },
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
    });
    return stdout;
  }

  async trackedFiles(): Promise<ReadonlySet<string>> {
    const output = await this.exec(["ls-files", "-z"]);
    return new Set(output.split("\0").filter((path) => path !== ""));
  }

  async readFile(path: string): Promise<string> {
    const base = await realpath(this.dir);
    const target = join(base, path);
    const resolved = isSafeRelative(path) ? await realpath(target).catch(() => null) : null;
    const stat = resolved === target ? await lstat(target) : null;
    if (stat?.isFile() !== true) throw new WorkspaceError("unsafe_path");
    return readFile(target, "utf8");
  }

  private async ensureSafeDirectory(base: string, relativeDir: string): Promise<void> {
    if (relativeDir === "" || relativeDir === ".") return;
    let current = base;
    for (const segment of relativeDir.split("/")) {
      current = join(current, segment);
      const info = await lstat(current).catch(() => null);
      if (info === null) {
        await mkdir(current);
      } else if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new WorkspaceError("unsafe_path");
      }
      const resolved = await realpath(current);
      if (resolved !== base && !resolved.startsWith(`${base}${sep}`)) {
        throw new WorkspaceError("unsafe_path");
      }
    }
  }

  async writeFiles(files: readonly { readonly path: string; readonly content: string }[]): Promise<void> {
    const base = await realpath(this.dir);
    for (const file of files) {
      if (!isSafeRelative(file.path)) throw new WorkspaceError("unsafe_path");
      const relativeDir = dirname(file.path);
      await this.ensureSafeDirectory(base, relativeDir);
      const target = join(base, file.path);
      const parent = await realpath(dirname(target));
      if (parent !== base && !parent.startsWith(`${base}${sep}`)) throw new WorkspaceError("unsafe_path");
      const existing = await lstat(target).catch(() => null);
      if (existing !== null && (existing.isSymbolicLink() || !existing.isFile())) throw new WorkspaceError("unsafe_path");
      await writeFile(target, file.content, "utf8");
    }
  }

  async applyPatch(patch: string): Promise<void> {
    const patchFile = join(this.git.root, "change.patch");
    await writeFile(patchFile, patch.endsWith("\n") ? patch : `${patch}\n`, "utf8");
    try {
      await this.exec(["apply", "--check", "--whitespace=nowarn", patchFile]);
      await this.exec(["apply", "--whitespace=nowarn", patchFile]);
    } catch {
      throw new WorkspaceError("patch_rejected");
    }
  }

  async stagedChanges(): Promise<StagedChanges> {
    await this.exec(["add", "-A"]);
    const diffArgs = ["diff", "--cached", ...DIFF_FLAGS];
    const raw = await this.exec([...diffArgs, "--raw", "-z"]);
    const numstat = await this.exec([...diffArgs, "--numstat", "-z"]);
    const diffText = await this.exec(diffArgs);
    const contents = new Map<string, string>();
    for (const path of parseRaw(raw).keys()) {
      const stat = await lstat(join(this.dir, path)).catch(() => null);
      if (stat?.isFile() === true) contents.set(path, await readFile(join(this.dir, path), "utf8"));
    }
    return { files: gateFiles({ raw, numstat, diff: diffText, contents }), diffText };
  }

  async publish(request: PublishRequest): Promise<string> {
    assertPushAllowed(request.branch, request.policy);
    try {
      await this.exec(["checkout", "-b", request.branch]);
      await this.exec(["add", "-A"]);
      const date = request.committedAt.toISOString();
      await this.exec([...COMMIT_IDENTITY, "commit", "--no-verify", "-m", request.message], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
      const published = await this.alreadyPublished(request.branch);
      if (published !== null) return published;
      await this.exec(["push", "--no-verify", "origin", `HEAD:refs/heads/${request.branch}`]);
      return (await this.exec(["rev-parse", "HEAD"])).trim();
    } catch (error) {
      throw error instanceof WorkspaceError ? error : new WorkspaceError("push_failed");
    }
  }

  /**
   * A feature branch left by an earlier attempt. Master may have moved since, so the rebuilt commit
   * differs and a plain push would be refused (non fast-forward) on every retry. When the remote branch
   * carries the same change, it is reused as is (no push, never a force); a branch with other content
   * is not ours to overwrite: `branch_exists`, which is not retryable.
   */
  private async alreadyPublished(branch: string): Promise<string | null> {
    const listing = await this.exec(["ls-remote", "--heads", "origin", `refs/heads/${branch}`]);
    const remoteSha = listing.split("\t")[0]?.trim() ?? "";
    if (remoteSha === "") return null;
    const own = (await this.exec(["rev-parse", "HEAD"])).trim();
    if (remoteSha === own) return own;
    const isSame = await this.sameChange(branch);
    if (!isSame) throw new WorkspaceError("branch_exists");
    return remoteSha;
  }

  private async sameChange(branch: string): Promise<boolean> {
    const compare = async (): Promise<boolean> => {
      await this.exec(["fetch", "--no-tags", "--depth=2", "origin", `refs/heads/${branch}`]);
      const remote = await this.exec(["diff", ...DIFF_FLAGS, "FETCH_HEAD^", "FETCH_HEAD"]);
      const own = await this.exec(["diff", ...DIFF_FLAGS, "HEAD^", "HEAD"]);
      return remote !== "" && comparable(remote) === comparable(own);
    };
    // Any git failure (no parent, fetch refused) means the branch cannot be shown to be ours.
    return compare().then(
      (isSame) => isSame,
      () => false,
    );
  }

  dispose(): Promise<void> {
    return rm(this.git.root, { recursive: true, force: true });
  }
}

/** Opens ephemeral workspaces with the system git through execFile (no shell). */
export class GitWorkspaceRunner implements GitWorkspacePort {
  constructor(private readonly options: GitWorkspaceOptions) {}

  private isAllowedRemote(url: string): boolean {
    return url.startsWith("https://") || (this.options.isLocalRemoteAllowed && url.startsWith("file://"));
  }

  async open(request: WorkspaceRequest): Promise<Workspace> {
    if (!this.isAllowedRemote(request.url)) throw new WorkspaceError("clone_failed");
    const root = await mkdtemp(join(tmpdir(), "agentlab-factory-"));
    try {
      const auth = request.token === null ? null : { url: request.url, token: request.token };
      const env = gitEnvironment(root, auth, { isLocalRemoteAllowed: this.options.isLocalRemoteAllowed });
      const dir = join(root, "work");
      const options = { env, timeout: GIT_TIMEOUT_MS };
      await run(this.options.gitBinary, cloneArgs(request.url, request.branch, dir), options);
      const { stdout } = await run(this.options.gitBinary, ["-C", dir, "rev-parse", "HEAD"], options);
      return new EphemeralWorkspace({ binary: this.options.gitBinary, env, root }, dir, stdout.trim());
    } catch {
      await rm(root, { recursive: true, force: true });
      throw new WorkspaceError("clone_failed");
    }
  }
}

/** Production adapter: https remotes only. */
@Injectable()
export class SystemGitWorkspace extends GitWorkspaceRunner {
  constructor(config: ConfigService) {
    super({ gitBinary: configString(config, "GIT_BINARY"), isLocalRemoteAllowed: false });
  }
}

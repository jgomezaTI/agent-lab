import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProtectedBranchError } from "@agentlab/contracts/pr-governance";
import { describe, expect, it } from "vitest";
import { gitEnvironment } from "../repo-scanner/index.js";
import { addedLinesByFile, parseNumstat, parseRaw } from "./git-changes.service.js";
import { GitWorkspaceRunner } from "./git-workspace.service.js";
import { WorkspaceError } from "./git-workspace.token.js";

const OUTSIDE_LINK = "tools/outside";
const MASTER_REF = "refs/heads/master";

const ID = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test"] as const;
const POLICY = { productionBranch: "master", integrationBranch: "testing" };
const FEATURE = "feature/agentlab-moodle-usuarios-listar-0a1b2c3d";
const COMMITTED_AT = new Date("2026-12-11T12:00:00Z");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", [...ID, ...args], { cwd, env: gitEnvironment(cwd, null, { isLocalRemoteAllowed: true }), encoding: "utf8" }).trim();
}

/** Bare remote whose `master` and `testing` point to different commits. */
function remote(): { bare: string; url: string } {
  const root = mkdtempSync(join(tmpdir(), "agentlab-unit-ws-"));
  const work = join(root, "work");
  mkdirSync(join(work, "tools"), { recursive: true });
  writeFileSync(join(work, "tools/secure-tool-wrapper.ts"), "export const MAX_RECORDS_PER_CALL = 50;\n");
  writeFileSync(join(work, "README.md"), "# fixture\n");
  symlinkSync("/tmp", join(work, OUTSIDE_LINK));
  git(work, ["init", "-q", "-b", "master"]);
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "master base"]);
  git(work, ["checkout", "-q", "-b", "testing"]);
  writeFileSync(join(work, "QA.md"), "qa only\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "testing only"]);
  const bare = join(root, "remote.git");
  git(root, ["clone", "-q", "--bare", work, bare]);
  return { bare, url: `file://${bare}` };
}

const runner = new GitWorkspaceRunner({ gitBinary: "git", isLocalRemoteAllowed: true });
const TOOL = { path: "tools/custom/moodle_usuarios_listar.ts", content: 'import { z } from "zod";\nexport const a = z.object({});\n' };

describe("015/AC-03 ephemeral workspace branches from master only", () => {
  // covers: AC-03
  it("AC-03 the clone is master HEAD, never testing, and the feature branch has master as parent", async () => {
    const { bare, url } = remote();
    const masterHead = git(bare, ["rev-parse", MASTER_REF]);
    const testingHead = git(bare, ["rev-parse", "refs/heads/testing"]);
    expect(masterHead).not.toBe(testingHead);
    const workspace = await runner.open({ url, branch: "master", token: null });
    expect(workspace.baseCommitSha).toBe(masterHead);
    expect((await workspace.trackedFiles()).has("QA.md")).toBe(false);
    await workspace.writeFiles([TOOL]);
    const staged = await workspace.stagedChanges();
    expect(staged.files).toMatchObject([{ path: TOOL.path, changeType: "added", content: TOOL.content, linesAdded: 2, isBinary: false }]);
    expect(staged.diffText).toContain("+export const a");
    const commit = await workspace.publish({ branch: FEATURE, message: "feat(tools): add moodle_usuarios_listar mcp tool", policy: POLICY, committedAt: COMMITTED_AT });
    expect(git(bare, ["rev-parse", `refs/heads/${FEATURE}`])).toBe(commit);
    expect(git(bare, ["rev-parse", `${commit}^`])).toBe(masterHead);
    expect(git(bare, ["rev-parse", MASTER_REF])).toBe(masterHead);
    expect(git(bare, ["rev-parse", "refs/heads/testing"])).toBe(testingHead);
    await workspace.dispose();
    expect(existsSync(workspace.dir)).toBe(false);
  });

  it("015/M6 a retried publish rebuilds the same commit, so re-pushing the branch is a no-op", async () => {
    const { bare, url } = remote();
    const publishOnce = async (): Promise<string> => {
      const workspace = await runner.open({ url, branch: "master", token: null });
      await workspace.writeFiles([TOOL]);
      const sha = await workspace.publish({ branch: FEATURE, message: "feat(tools): retry", policy: POLICY, committedAt: COMMITTED_AT });
      await workspace.dispose();
      return sha;
    };
    const first = await publishOnce();
    expect(await publishOnce()).toBe(first);
    expect(git(bare, ["rev-parse", `refs/heads/${FEATURE}`])).toBe(first);
  });

  it("AC-03 a stored diff re-applies on a fresh clone; a bad patch is rejected", async () => {
    const { url } = remote();
    const first = await runner.open({ url, branch: "master", token: null });
    await first.writeFiles([TOOL]);
    const { diffText } = await first.stagedChanges();
    await first.dispose();
    const second = await runner.open({ url, branch: "master", token: null });
    await second.applyPatch(diffText);
    expect((await second.stagedChanges()).diffText).toBe(diffText);
    await expect(second.applyPatch("not a patch")).rejects.toEqual(new WorkspaceError("patch_rejected"));
    await second.dispose();
  });
});

describe("015/AC-04 the workspace never pushes a protected branch", () => {
  // covers: AC-04
  it.each(["master", "testing", MASTER_REF, "HEAD:master", "+feature/agentlab-x-0a1b2c3d", "main", "feature/other"])(
    "AC-04 push to %s is refused and the remote is unchanged",
    async (branch) => {
      const { bare, url } = remote();
      const refs = git(bare, ["for-each-ref", "--format=%(refname) %(objectname)"]);
      const workspace = await runner.open({ url, branch: "master", token: null });
      await workspace.writeFiles([TOOL]);
      await expect(workspace.publish({ branch, message: "x", policy: POLICY, committedAt: COMMITTED_AT })).rejects.toBeInstanceOf(ProtectedBranchError);
      expect(git(bare, ["for-each-ref", "--format=%(refname) %(objectname)"])).toBe(refs);
      await workspace.dispose();
    },
  );
});

function listen(server: Server): Promise<Server> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve(server);
    });
  });
}

function port(server: Server): string {
  return String((server.address() as AddressInfo).port);
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

describe("015/A2 publish never follows an HTTP redirect", () => {
  // covers: AC-04
  it("AC-04 every git command refuses redirects and ext; production also refuses local remotes", () => {
    const keys = (vars: Record<string, string>): Record<string, string> =>
      Object.fromEntries(Array.from({ length: Number(vars["GIT_CONFIG_COUNT"]) }, (_, index) => [vars[`GIT_CONFIG_KEY_${String(index)}`] ?? "", vars[`GIT_CONFIG_VALUE_${String(index)}`] ?? ""]));
    expect(keys(gitEnvironment("/tmp/h", null))).toEqual({ "http.followRedirects": "false", "protocol.ext.allow": "never", "protocol.file.allow": "never" });
    expect(keys(gitEnvironment("/tmp/h", null, { isLocalRemoteAllowed: true }))).toEqual({ "http.followRedirects": "false", "protocol.ext.allow": "never" });
  });

  it("AC-04 a 302 from the remote fails the push and the redirect target receives nothing", async () => {
    const seen: IncomingMessage[] = [];
    const target = await listen(createServer((request, response) => (seen.push(request), response.writeHead(404).end())));
    const origin = await listen(
      createServer((request, response) => response.writeHead(302, { location: `http://127.0.0.1:${port(target)}/stolen.git${(request.url ?? "/").replace(/^\/repo\.git/, "")}` }).end()),
    );
    const { url } = remote();
    const workspace = await runner.open({ url, branch: "master", token: null });
    git(workspace.dir, ["remote", "set-url", "origin", `http://127.0.0.1:${port(origin)}/repo.git`]);
    await workspace.writeFiles([TOOL]);
    await expect(workspace.publish({ branch: FEATURE, message: "x", policy: POLICY, committedAt: COMMITTED_AT })).rejects.toEqual(new WorkspaceError("push_failed"));
    await workspace.dispose();
    await Promise.all([close(origin), close(target)]);
    expect(seen).toHaveLength(0);
  }, 30_000);
});

describe("015/AC-05 workspace path safety", () => {
  // covers: AC-05
  it("AC-05 refuses traversal, symlinked parents and non-files", async () => {
    const { url } = remote();
    const workspace = await runner.open({ url, branch: "master", token: null });
    await expect(workspace.writeFiles([{ path: "../escape.ts", content: "x" }])).rejects.toEqual(new WorkspaceError("unsafe_path"));
    await expect(workspace.writeFiles([{ path: "tools/outside/x.ts", content: "x" }])).rejects.toEqual(new WorkspaceError("unsafe_path"));
    await expect(workspace.writeFiles([{ path: OUTSIDE_LINK, content: "x" }])).rejects.toEqual(new WorkspaceError("unsafe_path"));
    await expect(workspace.readFile(OUTSIDE_LINK)).rejects.toEqual(new WorkspaceError("unsafe_path"));
    await expect(workspace.readFile("../x")).rejects.toEqual(new WorkspaceError("unsafe_path"));
    expect(await workspace.readFile("tools/secure-tool-wrapper.ts")).toContain("MAX_RECORDS_PER_CALL");
    await workspace.dispose();
  });

  it("AC-05 only https remotes in production, missing branches fail the clone", async () => {
    const { bare, url } = remote();
    const production = new GitWorkspaceRunner({ gitBinary: "git", isLocalRemoteAllowed: false });
    await expect(production.open({ url: `file://${bare}`, branch: "master", token: null })).rejects.toEqual(new WorkspaceError("clone_failed"));
    await expect(runner.open({ url, branch: "nope", token: null })).rejects.toEqual(new WorkspaceError("clone_failed"));
    await expect(runner.open({ url: "ssh://x/y", branch: "master", token: null })).rejects.toEqual(new WorkspaceError("clone_failed"));
  });

  it("AC-05 git change parsers flag deletions, mode changes and binaries", () => {
    const raw = [":100644 000000 a b D", "gone.ts", ":100644 100755 a b M", "run.sh", ":000000 120000 a b A", "link", ""].join("\0");
    expect([...parseRaw(raw).entries()]).toEqual([
      ["gone.ts", { status: "D", isSpecialMode: false }],
      ["run.sh", { status: "M", isSpecialMode: true }],
      ["link", { status: "A", isSpecialMode: true }],
    ]);
    expect(parseNumstat(["-\t-\tlogo.png", "3\t1\tsrc/a.ts", ""].join("\0")).get("logo.png")).toEqual({ added: 0, removed: 0, isBinary: true });
    const diff = "--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new\n--- a/gone.ts\n+++ /dev/null\n-bye\n";
    expect([...addedLinesByFile(diff).entries()]).toEqual([["x.ts", ["new"]]]);
  });
});

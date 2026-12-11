/** Local git fixture repositories and a checkout adapter that clones them offline (no network). */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cloneArgs, gitEnvironment, type Checkout, type CheckoutRequest, type GitCheckoutPort } from "../../src/modules/repo-scanner/index.js";

const GIT = "/usr/bin/git";
const LOCAL = { isLocalRemoteAllowed: true } as const;

function git(cwd: string, args: string[]): string {
  return execFileSync(GIT, args, { cwd, env: gitEnvironment(cwd, null, LOCAL), encoding: "utf8" });
}

export function writeTree(root: string, files: Readonly<Record<string, string | Buffer>>): void {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}

/** `git init` + one commit on `branch`. Returns the repository path. */
export function createFixtureRepo(
  base: string,
  spec: { name: string; branch: string; files: Readonly<Record<string, string | Buffer>>; symlinks?: Readonly<Record<string, string>> },
): string {
  const dir = join(base, spec.name);
  mkdirSync(dir, { recursive: true });
  git(dir, ["init", "--quiet", "--initial-branch", spec.branch]);
  writeTree(dir, spec.files);
  for (const [path, target] of Object.entries(spec.symlinks ?? {})) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    symlinkSync(target, join(dir, path));
  }
  git(dir, ["add", "--all"]);
  git(dir, ["-c", "user.name=AgentLab Fixture", "-c", "user.email=fixture@agentlab.test", "commit", "--quiet", "-m", "fixture"]);
  return dir;
}

/** Maps `https://git.fixture.test/<slug>/<name>.git` to a local fixture and clones it with the production flags. */
export class FixtureCheckout implements GitCheckoutPort {
  readonly requests: CheckoutRequest[] = [];

  constructor(private readonly repos: Readonly<Record<string, string>>) {}

  checkout(request: CheckoutRequest): Promise<Checkout> {
    this.requests.push(request);
    const source = this.repos[request.url];
    if (source === undefined) return Promise.reject(new Error("clone_failed"));
    return Promise.resolve().then(() => cloneFixture(source, request.ref));
  }
}

/** Clones with the production flags; a git failure throws and becomes the rejection of `checkout`. */
function cloneFixture(source: string, ref: string): Checkout {
  const root = mkdtempSync(join(tmpdir(), "agentlab-fixture-clone-"));
  const dir = join(root, "checkout");
  const dispose = (): Promise<void> => {
    rmSync(root, { recursive: true, force: true });
    return Promise.resolve();
  };
  try {
    execFileSync(GIT, cloneArgs(`file://${source}`, ref, dir), { env: gitEnvironment(root, null, LOCAL), stdio: "ignore" });
    const commitSha = execFileSync(GIT, ["-C", dir, "rev-parse", "HEAD"], { env: gitEnvironment(root, null, LOCAL), encoding: "utf8" }).trim();
    return { dir, commitSha, dispose };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error instanceof Error ? error : new Error("clone_failed");
  }
}

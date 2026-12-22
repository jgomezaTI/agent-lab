import { spawn } from "node:child_process";
import { copyFile, cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

const WEB_ROOT = resolve(import.meta.dirname, "../..");
const REPO_ROOT = resolve(WEB_ROOT, "../..");
const SERVER_SRC = join(REPO_ROOT, "deploy/web-server.mjs");
const DIST_DIR = join(WEB_ROOT, "dist");

async function main() {
  const enforcePort = process.argv[2];
  const reportOnlyPort = process.argv[3];

  if (enforcePort === undefined || enforcePort === "") {
    process.stderr.write("serve-csp.mjs requires <enforcePort> [reportOnlyPort]\n");
    process.exit(1);
  }

  const tempRoot = await mkdtemp(join(tmpdir(), "agentlab-csp-e2e-"));
  const publicDir = join(tempRoot, "public");
  await copyFile(SERVER_SRC, join(tempRoot, "web-server.mjs"));
  await cp(DIST_DIR, publicDir, { recursive: true });

  /** @type {import("node:child_process").ChildProcess[]} */
  const children = [];
  let isCleaning = false;

  /** @param {number} exitCode */
  async function cleanup(exitCode = 0) {
    if (isCleaning) return;
    isCleaning = true;
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill("SIGTERM");
      }
    }
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
    process.exit(exitCode);
  }

  /**
   * @param {string} port
   * @param {string} cspMode
   */
  function spawnServer(port, cspMode) {
    const child = spawn(process.execPath, [join(tempRoot, "web-server.mjs")], {
      env: { ...process.env, WEB_PORT: port, CSP_MODE: cspMode },
      stdio: "inherit",
    });
    children.push(child);
    child.once("exit", (code) => {
      if (code !== null && code !== 0) {
        void cleanup(code);
      }
    });
    return child;
  }

  process.on("SIGTERM", () => {
    void cleanup(0);
  });
  process.on("SIGINT", () => {
    void cleanup(0);
  });

  spawnServer(enforcePort, "enforce");
  if (reportOnlyPort !== undefined && reportOnlyPort !== "") {
    spawnServer(reportOnlyPort, "report-only");
  }
}

await main();

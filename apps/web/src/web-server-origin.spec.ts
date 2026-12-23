import { type ChildProcess, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const WEB_SERVER_SRC = join(REPO_ROOT, "deploy/web-server.mjs");
const SERVER_FILE = "web-server.mjs";
const VALID_INDEX_HTML =
  '<!doctype html><html lang="es-CL"><head><meta name="csp-nonce" content="__CSP_NONCE__" /><title>AgentLab</title></head><body><div id="root"></div></body></html>';
const STARTUP_WAIT_MS = 5000;
const POLL_INTERVAL_MS = 40;
const LOG_FLUSH_WAIT_MS = 100;
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;

function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        server.close(() => {
          reject(new Error("Could not allocate free port"));
        });
        return;
      }
      const { port } = address;
      server.close(() => {
        resolvePort(port);
      });
    });
  });
}

async function createFixtureDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "agentlab-origin-test-"));
  const publicDir = join(dir, "public");
  await mkdir(publicDir, { recursive: true });
  await copyFile(WEB_SERVER_SRC, join(dir, SERVER_FILE));
  await writeFile(join(publicDir, "index.html"), VALID_INDEX_HTML, "utf8");
  return dir;
}

async function waitForReady(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_WAIT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited early with code ${String(child.exitCode)}`);
    const res = await fetch(`${baseUrl}/healthz`).then(
      (answer) => answer,
      () => null,
    );
    if (res !== null && res.ok) return;
    await new Promise((done) => {
      setTimeout(done, POLL_INTERVAL_MS);
    });
  }
  throw new Error("Timed out waiting for web-server.mjs to start");
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  child.kill("SIGTERM");
  await new Promise((done) => {
    child.once("exit", done);
  });
}

interface FakeApi {
  readonly port: number;
  readonly received: { host: string; origin: string; xForwardedHost: string | undefined };
  close(): Promise<void>;
}

/** API double that answers 403 origin_rejected unless the forwarded Host equals the Origin host (same-origin login). */
async function startFakeApi(): Promise<FakeApi> {
  const received: { host: string; origin: string; xForwardedHost: string | undefined } = { host: "", origin: "", xForwardedHost: undefined };
  const api = createServer((req, res) => {
    received.host = req.headers.host ?? "";
    received.origin = req.headers.origin ?? "";
    const rawXfh = req.headers["x-forwarded-host"];
    received.xForwardedHost = typeof rawXfh === "string" ? rawXfh : undefined;
    const originHost = received.origin !== "" ? new URL(received.origin).host : "";
    if (originHost !== received.host) {
      res.writeHead(HTTP_FORBIDDEN, { "content-type": "application/problem+json" }).end(JSON.stringify({ status: HTTP_FORBIDDEN, code: "origin_rejected" }));
      return;
    }
    res.writeHead(HTTP_OK, { "content-type": "application/json" }).end(JSON.stringify({ ok: true }));
  });
  const port = await getFreePort();
  await new Promise<void>((resolveListen) => {
    api.listen(port, "127.0.0.1", () => {
      resolveListen();
    });
  });
  return {
    port,
    received,
    close: () =>
      new Promise<void>((resolveClose) => {
        api.close(() => {
          resolveClose();
        });
      }),
  };
}

async function postLogin(baseUrl: string, origin: string, extraHeaders?: Record<string, string>): Promise<number> {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, ...extraHeaders },
    body: JSON.stringify({ email: "a@b.cl", password: "x" }),
  });
  return res.status;
}

describe("web-server.mjs Host forwarding and origin rejection logging (spec 026)", () => {
  it("026 AC-14 forwards original Host header to API_UPSTREAM so same-origin login works without CORS_ORIGIN", async () => {
    const api = await startFakeApi();
    const dir = await createFixtureDir();
    const webPort = await getFreePort();
    const child = spawn(process.execPath, [join(dir, SERVER_FILE)], {
      env: { WEB_PORT: String(webPort), API_UPSTREAM: `http://127.0.0.1:${String(api.port)}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    const baseUrl = `http://127.0.0.1:${String(webPort)}`;
    try {
      await waitForReady(baseUrl, child);
      expect(await postLogin(baseUrl, baseUrl, { "x-forwarded-host": "spoofed.evil.example" })).toBe(HTTP_OK);
      expect(api.received.host).toBe(`127.0.0.1:${String(webPort)}`);
      expect(api.received.xForwardedHost).toBeUndefined();
      expect(stdout).toContain(`http://127.0.0.1:${String(api.port)}`);

      expect(await postLogin(baseUrl, "https://evil.example")).toBe(HTTP_FORBIDDEN);
      await new Promise((done) => {
        setTimeout(done, LOG_FLUSH_WAIT_MS);
      });
      expect(stderr).toContain("origin_rejected");
      expect(stderr).not.toContain("evil.example");
      expect(stderr).not.toContain(`127.0.0.1:${String(webPort)}`);
    } finally {
      await stopChild(child);
      await api.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("026 AC-17 documents running deploy/web-server.mjs locally with API_UPSTREAM and CORS_ORIGIN in README.md", async () => {
    const readmeText = await readFile(join(REPO_ROOT, "README.md"), "utf8");
    expect(readmeText).toContain("Servir la web con `deploy/web-server.mjs` en local");
    expect(readmeText).toContain("API_UPSTREAM");
    expect(readmeText).toContain("CORS_ORIGIN");
  });
});

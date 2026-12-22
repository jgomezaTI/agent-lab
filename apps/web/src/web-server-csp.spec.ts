import { type ChildProcess, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const WEB_SERVER_SRC = join(REPO_ROOT, "deploy/web-server.mjs");
const INDEX_HTML_NAME = "index.html";
const SERVER_FILE = "web-server.mjs";
const ASSET_FILE = "assets/app-test1234.css";
const ASSET_PATH = `/${ASSET_FILE}`;
const NONCE_MARKER = "__CSP_NONCE__";
const CSP_HEADER = "content-security-policy";
const CSP_RO_HEADER = "content-security-policy-report-only";
const CACHE_CONTROL_HEADER = "cache-control";
const NO_STORE = "no-store";
const UNSAFE_INLINE = "unsafe-inline";

const VALID_INDEX_HTML =
  '<!doctype html><html lang="es-CL"><head><meta name="csp-nonce" content="__CSP_NONCE__" /><title>AgentLab</title></head><body><div id="root"></div></body></html>';
const NO_MARKER_HTML = '<!doctype html><html lang="es-CL"><head><title>AgentLab</title></head><body></body></html>';
const DUPLICATE_MARKER_HTML =
  '<!doctype html><html lang="es-CL"><head><meta name="csp-nonce" content="__CSP_NONCE__" /><meta name="dup" content="__CSP_NONCE__" /></head><body></body></html>';

const MIN_NONCE_BYTES = 16;
const UNIQUENESS_SAMPLE_COUNT = 100;
const STARTUP_WAIT_MS = 5000;
const POLL_INTERVAL_MS = 40;
const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_INTERNAL_ERROR = 500;
const FIRST_CAPTURE_GROUP = 1;

const LEGACY_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const STRICT_CSP_NO_NONCE =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

interface RunningServer {
  readonly baseUrl: string;
  readonly publicDir: string;
}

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

async function createFixtureDir(indexHtml: string): Promise<{ dir: string; publicDir: string }> {
  const dir = await mkdtemp(join(tmpdir(), "agentlab-csp-test-"));
  const publicDir = join(dir, "public");
  await mkdir(join(publicDir, "assets"), { recursive: true });
  await copyFile(WEB_SERVER_SRC, join(dir, SERVER_FILE));
  await writeFile(join(publicDir, INDEX_HTML_NAME), indexHtml, "utf8");
  await writeFile(join(publicDir, ASSET_FILE), "body { color: inherit; }", "utf8");
  await writeFile(join(publicDir, "theme-init.js"), "document.documentElement.style.colorScheme = 'light';", "utf8");
  return { dir, publicDir };
}

async function waitForReady(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + STARTUP_WAIT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early with code ${String(child.exitCode)}`);
    }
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

function buildServerEnv(port: number, cspMode?: string): NodeJS.ProcessEnv {
  const webPort = String(port);
  return cspMode === undefined ? { WEB_PORT: webPort } : { WEB_PORT: webPort, CSP_MODE: cspMode };
}

async function withServer(
  options: { indexHtml?: string; cspMode?: string },
  run: (server: RunningServer) => Promise<void>,
): Promise<void> {
  const { dir, publicDir } = await createFixtureDir(options.indexHtml ?? VALID_INDEX_HTML);
  const port = await getFreePort();
  const child = spawn(process.execPath, [join(dir, SERVER_FILE)], {
    env: buildServerEnv(port, options.cspMode),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const baseUrl = `http://127.0.0.1:${String(port)}`;
  try {
    await waitForReady(baseUrl, child);
    await run({ baseUrl, publicDir });
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((done) => {
        child.once("exit", done);
      });
    }
    await rm(dir, { recursive: true, force: true });
  }
}

async function runFailingStartup(options: { indexHtml?: string; cspMode?: string }): Promise<{ exitCode: number | null; stderr: string }> {
  const { dir } = await createFixtureDir(options.indexHtml ?? VALID_INDEX_HTML);
  const port = await getFreePort();
  try {
    return await new Promise((resolveExit) => {
      const child = spawn(process.execPath, [join(dir, SERVER_FILE)], {
        env: buildServerEnv(port, options.cspMode),
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("exit", (exitCode) => {
        resolveExit({ exitCode, stderr });
      });
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function extractHeaderNonce(cspHeader: string | null): string | null {
  if (cspHeader === null || cspHeader === "") return null;
  const match = /'nonce-([A-Za-z0-9+/=]+)'/.exec(cspHeader);
  return match?.[FIRST_CAPTURE_GROUP] ?? null;
}

function extractMetaNonce(html: string): string | null {
  const match = /<meta\s+name="csp-nonce"\s+content="([^"]*)"\s*\/>/.exec(html);
  return match?.[FIRST_CAPTURE_GROUP] ?? null;
}

function assertBaseSecurityHeaders(headers: Headers): void {
  expect(headers.get("x-content-type-options")).toBe("nosniff");
  expect(headers.get("referrer-policy")).toBe("no-referrer");
  expect(headers.get("x-frame-options")).toBe("DENY");
}

describe("deploy/web-server.mjs CSP nonce support", () => {
  it("023 AC-01 issues a unique >=128-bit nonce per HTML response matching header and meta across 100 requests", async () => {
    await withServer({}, async ({ baseUrl }) => {
      const seen = new Set<string>();
      for (let i = 0; i < UNIQUENESS_SAMPLE_COUNT; i += 1) {
        const res = await fetch(`${baseUrl}/`);
        expect(res.status).toBe(HTTP_OK);
        const html = await res.text();
        expect(html).not.toContain(NONCE_MARKER);
        const headerNonce = extractHeaderNonce(res.headers.get(CSP_HEADER));
        const metaNonce = extractMetaNonce(html);
        expect(headerNonce).not.toBeNull();
        expect(metaNonce).toBe(headerNonce);
        expect(Buffer.from(headerNonce ?? "", "base64").byteLength).toBeGreaterThanOrEqual(MIN_NONCE_BYTES);
        seen.add(headerNonce ?? "");
      }
      expect(seen.size).toBe(UNIQUENESS_SAMPLE_COUNT);
    });
  });

  it("023 AC-02 rewrites HTML and SPA fallback routes with nonce and leaves non-HTML responses untouched", async () => {
    await withServer({}, async ({ baseUrl }) => {
      for (const path of ["/clients", "/activity", "/index.html", "/nonexistent-spa-route"]) {
        const res = await fetch(`${baseUrl}${path}`);
        expect(res.status).toBe(HTTP_OK);
        const html = await res.text();
        const headerNonce = extractHeaderNonce(res.headers.get(CSP_HEADER));
        expect(headerNonce).not.toBeNull();
        expect(extractMetaNonce(html)).toBe(headerNonce);
        expect(html).not.toContain(NONCE_MARKER);
      }

      for (const path of [ASSET_PATH, "/theme-init.js", "/healthz", "/missing-file.js"]) {
        const res = await fetch(`${baseUrl}${path}`);
        const body = await res.text();
        const csp = res.headers.get(CSP_HEADER);
        expect(csp).toBe(STRICT_CSP_NO_NONCE);
        expect(extractHeaderNonce(csp)).toBeNull();
        expect(body).not.toContain(NONCE_MARKER);
      }
    });
  });

  it("023 AC-03 sets Cache-Control no-store on HTML and preserves immutable on /assets/", async () => {
    await withServer({}, async ({ baseUrl }) => {
      const htmlRes = await fetch(`${baseUrl}/`);
      expect(htmlRes.headers.get(CACHE_CONTROL_HEADER)).toBe(NO_STORE);

      const assetRes = await fetch(`${baseUrl}${ASSET_PATH}`);
      expect(assetRes.headers.get(CACHE_CONTROL_HEADER)).toBe("public, max-age=31536000, immutable");
    });
  });

  it("023 AC-04 fails fast on startup and returns 500 without marker or unsafe-inline if marker is missing or duplicated", async () => {
    const missingStartup = await runFailingStartup({ indexHtml: NO_MARKER_HTML });
    expect(missingStartup.exitCode).not.toBe(0);
    expect(missingStartup.stderr).toContain(NONCE_MARKER);

    const dupStartup = await runFailingStartup({ indexHtml: DUPLICATE_MARKER_HTML });
    expect(dupStartup.exitCode).not.toBe(0);
    expect(dupStartup.stderr).toContain(NONCE_MARKER);

    await withServer({}, async ({ baseUrl, publicDir }) => {
      await writeFile(join(publicDir, INDEX_HTML_NAME), DUPLICATE_MARKER_HTML, "utf8");
      const res = await fetch(`${baseUrl}/`);
      expect(res.status).toBe(HTTP_INTERNAL_ERROR);
      const body = await res.text();
      expect(body).not.toContain(NONCE_MARKER);
      const csp = res.headers.get(CSP_HEADER) ?? "";
      expect(csp).toBe(STRICT_CSP_NO_NONCE);
      expect(csp).not.toContain(UNSAFE_INLINE);
      expect(res.headers.get(CACHE_CONTROL_HEADER)).toBe(NO_STORE);
    });
  });

  it("023 AC-05 enforces strict CSP without unsafe-inline and preserves all security directives on GET and HEAD", async () => {
    await withServer({}, async ({ baseUrl }) => {
      const getRes = await fetch(`${baseUrl}/`);
      const getCsp = getRes.headers.get(CSP_HEADER) ?? "";
      const getNonce = extractHeaderNonce(getCsp);
      expect(getNonce).not.toBeNull();
      expect(getCsp).not.toContain(UNSAFE_INLINE);
      expect(getCsp).toBe(
        `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-${getNonce ?? ""}'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
      );
      assertBaseSecurityHeaders(getRes.headers);

      const headRes = await fetch(`${baseUrl}/`, { method: "HEAD" });
      expect(headRes.status).toBe(HTTP_OK);
      const headCsp = headRes.headers.get(CSP_HEADER) ?? "";
      expect(extractHeaderNonce(headCsp)).not.toBeNull();
      expect(headCsp).not.toContain(UNSAFE_INLINE);
      assertBaseSecurityHeaders(headRes.headers);

      const notFoundRes = await fetch(`${baseUrl}/absent.png`);
      expect(notFoundRes.status).toBe(HTTP_NOT_FOUND);
      expect(notFoundRes.headers.get(CSP_HEADER)).toBe(STRICT_CSP_NO_NONCE);
      assertBaseSecurityHeaders(notFoundRes.headers);
    });
  });

  it("023 AC-12 supports default enforce, explicit enforce, report-only, and rejects invalid CSP_MODE", async () => {
    await withServer({ cspMode: "enforce" }, async ({ baseUrl }) => {
      const enforceRes = await fetch(`${baseUrl}/`);
      expect(enforceRes.headers.get(CSP_HEADER)).not.toContain(UNSAFE_INLINE);
      expect(enforceRes.headers.get(CSP_RO_HEADER)).toBeNull();
    });

    await withServer({ cspMode: "report-only" }, async ({ baseUrl }) => {
      const reportHtmlRes = await fetch(`${baseUrl}/`);
      const reportHtml = await reportHtmlRes.text();
      expect(reportHtmlRes.headers.get(CSP_HEADER)).toBe(LEGACY_CSP);
      const roHeader = reportHtmlRes.headers.get(CSP_RO_HEADER);
      const roNonce = extractHeaderNonce(roHeader);
      expect(roNonce).not.toBeNull();
      expect(extractMetaNonce(reportHtml)).toBe(roNonce);
      expect(roHeader).not.toContain(UNSAFE_INLINE);

      const reportHealthRes = await fetch(`${baseUrl}/healthz`);
      expect(reportHealthRes.headers.get(CSP_HEADER)).toBe(LEGACY_CSP);
      expect(reportHealthRes.headers.get(CSP_RO_HEADER)).toBe(STRICT_CSP_NO_NONCE);
    });

    const invalidStartup = await runFailingStartup({ cspMode: "bogus" });
    expect(invalidStartup.exitCode).not.toBe(0);
    expect(invalidStartup.stderr).toContain("CSP_MODE");
  });
});

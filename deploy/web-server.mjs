/**
 * AgentLab web container: serves the built SPA from ./public and proxies /api/ to the api
 * service on the internal Compose network. Node built-ins only (no dependencies).
 *
 *   WEB_PORT              listen port (default 8080)
 *   API_UPSTREAM          api origin on the internal network (default http://api:3000)
 *   TRUST_UPSTREAM_PROXY  set to "true" only when deployed behind a trusted proxy/ALB that strips/sets X-Forwarded-For (default false)
 *   CSP_MODE              "enforce" (default) or "report-only"; invalid values prevent startup
 */
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import http from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const PUBLIC_DIR = resolve(import.meta.dirname, "public");
const INDEX_FILE = join(PUBLIC_DIR, "index.html");
const DEFAULT_PORT = 8080;
const PROXY_TIMEOUT_MS = 60_000;
const HEADERS_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 120_000;
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const MAX_PROBLEM_INSPECT_BYTES = 8192;
const HTTP_INTERNAL_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;
const NONCE_BYTES = 16;
const NONCE_MARKER = "__CSP_NONCE__";
const IMMUTABLE_PREFIX = "/assets/";
const HOP_BY_HOP_REQUEST = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]);
const HOP_BY_HOP_RESPONSE = new Set([...HOP_BY_HOP_REQUEST, "host"]);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const BASE_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};
const LEGACY_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
const STRICT_CSP_NO_NONCE =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

const upstream = new URL(process.env.API_UPSTREAM ?? "http://api:3000");
const trustUpstreamProxy = process.env.TRUST_UPSTREAM_PROXY === "true";
const port = Number.parseInt(process.env.WEB_PORT ?? "", 10) || DEFAULT_PORT;
let cspMode = "enforce";

/** Validates and normalizes CSP_MODE ("enforce" default | "report-only"). */
export function resolveCspMode(raw = process.env.CSP_MODE) {
  if (raw === undefined || raw === "" || raw === "enforce") return "enforce";
  if (raw === "report-only") return "report-only";
  throw new Error(`Invalid CSP_MODE "${raw}". Allowed values: enforce, report-only`);
}

/** Generates a 128-bit cryptographic nonce encoded as base64. */
export function createNonce() {
  return randomBytes(NONCE_BYTES).toString("base64");
}

/** Counts literal __CSP_NONCE__ markers in an HTML string. */
export function countNonceMarkers(html) {
  let count = 0;
  let index = html.indexOf(NONCE_MARKER);
  while (index !== -1) {
    count += 1;
    index = html.indexOf(NONCE_MARKER, index + NONCE_MARKER.length);
  }
  return count;
}

function strictCspWithNonce(nonce) {
  return `default-src 'self'; img-src 'self' data:; style-src 'self' 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`;
}

/** Builds security headers for HTML (with nonce) or non-HTML (without nonce) responses. */
export function securityHeaders(nonce = null, mode = cspMode) {
  const strict = nonce === null ? STRICT_CSP_NO_NONCE : strictCspWithNonce(nonce);
  if (mode === "report-only") {
    return {
      ...BASE_SECURITY_HEADERS,
      "content-security-policy": LEGACY_CSP,
      "content-security-policy-report-only": strict,
    };
  }
  return {
    ...BASE_SECURITY_HEADERS,
    "content-security-policy": strict,
  };
}

/** Resolves a URL path inside PUBLIC_DIR, or null when it escapes it. */
export function publicPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const target = resolve(PUBLIC_DIR, `.${normalize(`/${decoded}`)}`);
  return target === PUBLIC_DIR || target.startsWith(`${PUBLIC_DIR}${sep}`) ? target : null;
}

async function fileAt(path) {
  if (path === null) return null;
  try {
    const info = await stat(path);
    return info.isFile() ? path : null;
  } catch {
    return null;
  }
}

async function serveHtml(req, res, file) {
  const template = await readFile(file, "utf8");
  if (countNonceMarkers(template) !== 1) {
    res
      .writeHead(HTTP_INTERNAL_ERROR, {
        ...securityHeaders(null, "enforce"),
        "content-type": TYPES[".txt"],
        "cache-control": "no-store",
      })
      .end("Internal Server Error");
    return;
  }
  const nonce = createNonce();
  const body = template.replace(NONCE_MARKER, nonce);
  const contentLength = Buffer.byteLength(body, "utf8");
  res.writeHead(HTTP_OK, {
    ...securityHeaders(nonce),
    "content-type": TYPES[".html"],
    "cache-control": "no-store",
    "content-length": String(contentLength),
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  const file = (await fileAt(publicPath(pathname))) ?? (extname(pathname) === "" ? INDEX_FILE : null);
  if (file === null) {
    res.writeHead(HTTP_NOT_FOUND, { ...securityHeaders(), "content-type": TYPES[".txt"] }).end("Not found");
    return;
  }
  if (file === INDEX_FILE) {
    await serveHtml(req, res, file);
    return;
  }
  const cache = pathname.startsWith(IMMUTABLE_PREFIX) ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(HTTP_OK, { ...securityHeaders(), "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": cache });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

export function forwardedHeaders(req, trustProxy = trustUpstreamProxy) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP_REQUEST.has(name) && value !== undefined) headers[name] = value;
  }
  const remote = req.socket.remoteAddress ?? "";
  if (trustProxy && typeof req.headers["x-forwarded-for"] === "string" && req.headers["x-forwarded-for"].trim() !== "") {
    headers["x-forwarded-for"] = `${req.headers["x-forwarded-for"]}, ${remote}`;
  } else {
    headers["x-forwarded-for"] = remote;
  }
  headers["x-forwarded-proto"] = trustProxy && typeof req.headers["x-forwarded-proto"] === "string" ? req.headers["x-forwarded-proto"] : "http";
  if (!trustProxy) {
    delete headers["x-forwarded-host"];
  }
  return headers;
}

function proxy(req, res) {
  const outbound = http.request(
    { protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers: forwardedHeaders(req), timeout: PROXY_TIMEOUT_MS },
    (answer) => {
      const status = answer.statusCode ?? HTTP_BAD_GATEWAY;
      const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !HOP_BY_HOP_RESPONSE.has(name)));
      res.writeHead(status, headers);
      const contentType = typeof answer.headers["content-type"] === "string" ? answer.headers["content-type"] : "";
      if (status === HTTP_FORBIDDEN && contentType.includes("application/problem+json")) {
        const chunks = [];
        let inspectedBytes = 0;
        answer.on("data", (chunk) => {
          if (inspectedBytes < MAX_PROBLEM_INSPECT_BYTES) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            chunks.push(buf.subarray(0, MAX_PROBLEM_INSPECT_BYTES - inspectedBytes));
            inspectedBytes += buf.length;
          }
        });
        answer.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (parsed && typeof parsed === "object" && parsed.code === "origin_rejected") {
              process.stderr.write(
                "web-server warning: upstream API returned 403 origin_rejected. Verify proxy Host forwarding or CORS_ORIGIN configuration.\n",
              );
            }
          } catch {
            // Ignore malformed or truncated bodies.
          }
        });
      }
      answer.pipe(res);
    },
  );
  outbound.on("timeout", () => {
    outbound.destroy();
    if (!res.headersSent) res.writeHead(HTTP_GATEWAY_TIMEOUT, securityHeaders()).end();
  });
  outbound.on("error", () => {
    if (!res.headersSent) res.writeHead(HTTP_BAD_GATEWAY, securityHeaders()).end();
    else res.destroy();
  });
  req.pipe(outbound);
}

export function handle(req, res) {
  const pathname = new URL(req.url ?? "/", "http://web.internal").pathname;
  if (pathname === "/healthz") {
    res.writeHead(HTTP_OK, { ...securityHeaders(), "content-type": TYPES[".json"] }).end('{"status":"ok"}');
    return;
  }
  if (pathname.startsWith("/api/")) {
    proxy(req, res);
    return;
  }
  serveStatic(req, res, pathname).catch(() => {
    if (!res.headersSent) res.writeHead(HTTP_BAD_GATEWAY, securityHeaders()).end();
  });
}

async function validateStartup() {
  cspMode = resolveCspMode(process.env.CSP_MODE);
  let html;
  try {
    html = await readFile(INDEX_FILE, "utf8");
  } catch {
    throw new Error(`Cannot read ${INDEX_FILE} at startup`);
  }
  const count = countNonceMarkers(html);
  if (count !== 1) {
    throw new Error(`Expected exactly 1 ${NONCE_MARKER} marker in index.html, found ${count}`);
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  try {
    await validateStartup();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`web-server startup failed: ${message}\n`);
    process.exit(1);
  }
  const server = http.createServer(handle);
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.listen(port, () => {
    process.stdout.write(`web-server listening on port ${String(port)} (upstream: ${upstream.origin})\n`);
  });
  process.on("SIGTERM", () => server.close());
}

/**
 * AgentLab web container: serves the built SPA from ./public and proxies /api/ to the api
 * service on the internal Compose network. Node built-ins only (no dependencies).
 *
 *   WEB_PORT      listen port (default 8080)
 *   API_UPSTREAM          api origin on the internal network (default http://api:3000)
 *   TRUST_UPSTREAM_PROXY  set to "true" only when deployed behind a trusted proxy/ALB that strips/sets X-Forwarded-For (default false)
 */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import http from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const PUBLIC_DIR = resolve(import.meta.dirname, "public");
const DEFAULT_PORT = 8080;
const PROXY_TIMEOUT_MS = 60_000;
const HEADERS_TIMEOUT_MS = 20_000;
const REQUEST_TIMEOUT_MS = 120_000;
const HTTP_NOT_FOUND = 404;
const HTTP_BAD_GATEWAY = 502;
const HTTP_GATEWAY_TIMEOUT = 504;
const IMMUTABLE_PREFIX = "/assets/";
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host"]);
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
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
};

const upstream = new URL(process.env.API_UPSTREAM ?? "http://api:3000");
const trustUpstreamProxy = process.env.TRUST_UPSTREAM_PROXY === "true";
const port = Number.parseInt(process.env.WEB_PORT ?? "", 10) || DEFAULT_PORT;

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

async function serveStatic(req, res, pathname) {
  const file = (await fileAt(publicPath(pathname))) ?? (extname(pathname) === "" ? join(PUBLIC_DIR, "index.html") : null);
  if (file === null) {
    res.writeHead(HTTP_NOT_FOUND, { ...SECURITY_HEADERS, "content-type": TYPES[".txt"] }).end("Not found");
    return;
  }
  const cache = pathname.startsWith(IMMUTABLE_PREFIX) ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, { ...SECURITY_HEADERS, "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": cache });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

export function forwardedHeaders(req, trustProxy = trustUpstreamProxy) {
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!HOP_BY_HOP.has(name) && value !== undefined) headers[name] = value;
  }
  const remote = req.socket.remoteAddress ?? "";
  if (trustProxy && typeof req.headers["x-forwarded-for"] === "string" && req.headers["x-forwarded-for"].trim() !== "") {
    headers["x-forwarded-for"] = `${req.headers["x-forwarded-for"]}, ${remote}`;
  } else {
    headers["x-forwarded-for"] = remote;
  }
  headers["x-forwarded-proto"] = trustProxy && typeof req.headers["x-forwarded-proto"] === "string" ? req.headers["x-forwarded-proto"] : "http";
  return headers;
}

function proxy(req, res) {
  const outbound = http.request(
    { protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port, method: req.method, path: req.url, headers: forwardedHeaders(req), timeout: PROXY_TIMEOUT_MS },
    (answer) => {
      const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !HOP_BY_HOP.has(name)));
      res.writeHead(answer.statusCode ?? HTTP_BAD_GATEWAY, headers);
      answer.pipe(res);
    },
  );
  outbound.on("timeout", () => {
    outbound.destroy();
    if (!res.headersSent) res.writeHead(HTTP_GATEWAY_TIMEOUT, SECURITY_HEADERS).end();
  });
  outbound.on("error", () => {
    if (!res.headersSent) res.writeHead(HTTP_BAD_GATEWAY, SECURITY_HEADERS).end();
    else res.destroy();
  });
  req.pipe(outbound);
}

export function handle(req, res) {
  const pathname = new URL(req.url ?? "/", "http://web.internal").pathname;
  if (pathname === "/healthz") {
    res.writeHead(200, { ...SECURITY_HEADERS, "content-type": TYPES[".json"] }).end('{"status":"ok"}');
    return;
  }
  if (pathname.startsWith("/api/")) {
    proxy(req, res);
    return;
  }
  serveStatic(req, res, pathname).catch(() => {
    if (!res.headersSent) res.writeHead(HTTP_BAD_GATEWAY, SECURITY_HEADERS).end();
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = http.createServer(handle);
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.listen(port);
  process.on("SIGTERM", () => server.close());
}

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AuditLogger } from "./audit.js";
import { actorFrom, createBearerVerifier, createWindowLimiter } from "./auth.js";
import type { KnowledgeBase } from "./knowledge.js";
import { MAX_BODY_BYTES } from "./limits.js";
import { createMcpServer } from "./mcp-server.js";
import type { KnowledgeTool } from "./tool-contract.js";

const MINUTE_MS = 60_000;
/** Whole-process caps (no per-caller map, so memory stays flat under abuse). */
const MCP_REQUESTS_PER_MINUTE = 1_200;
const AUTH_FAILURES_PER_MINUTE = 60;
const PAYLOAD_TOO_LARGE = 413;
const METHOD_NOT_ALLOWED = 405;
const UNSUPPORTED_MEDIA = 415;
const JSON_RPC_PARSE_ERROR = -32_700;
const RETRY_AFTER = { "retry-after": "60" } as const;

export interface HttpServerDeps {
  readonly clientId: string;
  readonly bearerToken: string;
  readonly timeoutMs: number;
  readonly kb: KnowledgeBase;
  readonly logger: AuditLogger;
  readonly tools: readonly KnowledgeTool[];
  readonly now?: () => number;
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

function send(res: ServerResponse, reply: Reply): void {
  res.writeHead(reply.status, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...reply.headers });
  res.end(JSON.stringify(reply.body));
}

class BodyTooLarge extends Error {}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = chunk as Buffer;
    total += buffer.byteLength;
    if (total > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

/** `GET /healthz`: answers from memory only (no corpus, no index, no network). */
function healthz(req: IncomingMessage, clientId: string): Reply {
  if (req.method !== "GET" && req.method !== "HEAD") return { status: METHOD_NOT_ALLOWED, body: { error: "method_not_allowed" }, headers: { allow: "GET" } };
  return { status: 200, body: { status: "ok", service: "knowledge-mcp", clientId } };
}

async function serveMcp(req: IncomingMessage, res: ServerResponse, deps: HttpServerDeps & { readonly now: () => number }): Promise<void> {
  let body: unknown;
  try {
    body = await readJson(req);
  } catch (error) {
    const isTooLarge = error instanceof BodyTooLarge;
    deps.logger.info("mcp_request_rejected", { reason: isTooLarge ? "payload_too_large" : "parse_error" });
    send(res, isTooLarge ? { status: PAYLOAD_TOO_LARGE, body: { error: "payload_too_large" } } : { status: 400, body: { jsonrpc: "2.0", error: { code: JSON_RPC_PARSE_ERROR, message: "Parse error" }, id: null } });
    return;
  }
  const scope = { kb: deps.kb, logger: deps.logger, timeoutMs: deps.timeoutMs, actor: actorFrom(req.headers["x-actor-id"]), now: deps.now };
  const mcp = createMcpServer(deps.tools, scope);
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void mcp.close();
  });
  await mcp.connect(transport);
  await transport.handleRequest(req, res, body);
}

interface Gates {
  readonly verify: ReturnType<typeof createBearerVerifier>;
  readonly allowRequest: () => boolean;
  readonly allowFailure: () => boolean;
  readonly logger: AuditLogger;
}

/** Method, Origin, process rate limit, Bearer, content type. Null means "serve the MCP request". */
function gateMcp(req: IncomingMessage, gates: Gates): Reply | null {
  if (req.method !== "POST") return { status: METHOD_NOT_ALLOWED, body: { error: "method_not_allowed" }, headers: { allow: "POST" } };
  if (req.headers.origin !== undefined) return { status: 403, body: { error: "origin_not_allowed" } };
  if (!gates.allowRequest()) return { status: 429, body: { error: "rate_limited" }, headers: RETRY_AFTER };
  const check = gates.verify(req.headers.authorization);
  if (check !== "ok") {
    const isLimited = !gates.allowFailure();
    gates.logger.authRejected(isLimited ? "rate_limited" : check);
    return isLimited ? { status: 429, body: { error: "rate_limited" }, headers: RETRY_AFTER } : { status: 401, body: { error: "unauthorized" }, headers: { "www-authenticate": "Bearer" } };
  }
  const isJson = (req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json");
  return isJson ? null : { status: UNSUPPORTED_MEDIA, body: { error: "unsupported_media_type" } };
}

/**
 * Exactly two routes (FR-002): `POST /mcp` (Bearer, else 401 + `WWW-Authenticate: Bearer`) and `GET /healthz`.
 * Requests with an `Origin` header are refused (server-to-server only, no browser can drive the tools).
 */
export function createHttpServer(deps: HttpServerDeps): Server {
  const now = deps.now ?? Date.now;
  const gates: Gates = {
    verify: createBearerVerifier(deps.bearerToken),
    allowRequest: createWindowLimiter({ limit: MCP_REQUESTS_PER_MINUTE, windowMs: MINUTE_MS, now }),
    allowFailure: createWindowLimiter({ limit: AUTH_FAILURES_PER_MINUTE, windowMs: MINUTE_MS, now }),
    logger: deps.logger,
  };
  return createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (path === "/healthz") {
      send(res, healthz(req, deps.clientId));
      return;
    }
    const rejected = path === "/mcp" ? gateMcp(req, gates) : { status: 404, body: { error: "not_found" } };
    if (rejected !== null) {
      send(res, rejected);
      return;
    }
    serveMcp(req, res, { ...deps, now }).catch(() => {
      deps.logger.error("mcp_request_failed", { path: "/mcp" });
      if (!res.headersSent) send(res, { status: 500, body: { error: "internal_error" } });
    });
  });
}

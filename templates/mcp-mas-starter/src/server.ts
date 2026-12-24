import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import pino from "pino";

const DEFAULT_PORT = 8080;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;

export const logger = pino({
  level: process.env["LOG_LEVEL"] ?? "info",
  redact: {
    paths: ["req.headers.authorization", "*.password", "*.token", "*.secret", "*.rut", "*.email"],
    censor: "[REDACTED]",
  },
});

function hasValidBearer(req: IncomingMessage, expected: string): boolean {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const presented = Buffer.from(header.slice(7));
  const reference = Buffer.from(expected);
  if (presented.length !== reference.length) return false;
  return timingSafeEqual(presented, reference);
}

function sendJson(res: ServerResponse, status: number, payload: Record<string, unknown>): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

export function startServer(): void {
  const bearer = process.env["MCP_BEARER_TOKEN"] ?? "";
  if (bearer.length === 0) throw new Error("MCP_BEARER_TOKEN is required");
  const port = Number(process.env["PORT"] ?? DEFAULT_PORT);
  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/healthz") {
      sendJson(res, HTTP_OK, { status: "ok" });
      return;
    }
    if (!hasValidBearer(req, bearer)) {
      sendJson(res, HTTP_UNAUTHORIZED, { error: "unauthorized" });
      return;
    }
    if (url === "/mcp") {
      sendJson(res, HTTP_OK, { protocol: "mcp-streamable-http", toolsDir: "tools/custom" });
      return;
    }
    sendJson(res, HTTP_NOT_FOUND, { error: "not_found" });
  });
  server.listen(port, "0.0.0.0", () => {
    logger.info({ event: "mcp.server.started", port }, "MAS Client MCP Server listening");
  });
}

if (import.meta.url === `file://${process.argv[1] ?? ""}`) {
  startServer();
}

import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startKnowledgeServer, type RunningKnowledgeServer, type StartOptions } from "../src/app.js";
import { createAuditLogger, type AuditLogger } from "../src/audit.js";
import type { KnowledgeConfig } from "../src/config.js";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const SGD_CORPUS = `${FIXTURES}corpus/sgdhabitat`;
export const ENAEX_CORPUS = `${FIXTURES}corpus/enaex_brasil`;
/** Synthetic test token (never a real credential). */
export const TEST_TOKEN = "test-token-0123456789abcdef0123456789abcdef";
export const FIXED_NOW = new Date("2026-12-11T12:00:00.000Z");

/** pino lines captured in memory (synchronous destination). */
export interface CapturedLogs {
  readonly lines: string[];
  readonly logger: AuditLogger;
  json(): Record<string, unknown>[];
}

export function captureLogs(clientId = "sgdhabitat"): CapturedLogs {
  const lines: string[] = [];
  const logger = createAuditLogger({ clientId, level: "info", destination: { write: (line: string) => { lines.push(line); } } });
  return { lines, logger, json: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>) };
}

export function testConfig(overrides: Partial<KnowledgeConfig> = {}): KnowledgeConfig {
  return { port: 0, clientId: "sgdhabitat", corpusDir: SGD_CORPUS, bearerToken: TEST_TOKEN, logLevel: "info", timeoutMs: 10_000, ...overrides };
}

export async function startTestServer(overrides: Partial<KnowledgeConfig> = {}, options: StartOptions = {}): Promise<RunningKnowledgeServer & { logs: CapturedLogs; url: string }> {
  const config = testConfig(overrides);
  const logs = captureLogs(config.clientId);
  const running = await startKnowledgeServer(config, { audit: logs.logger, host: "127.0.0.1", now: () => FIXED_NOW, ...options });
  return { ...running, logs, url: `http://127.0.0.1:${String(running.port)}` };
}

export async function connectClient(url: string, token = TEST_TOKEN): Promise<Client> {
  const client = new Client({ name: "support-agent-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}`, "x-actor-id": "agente-soporte" } } }));
  return client;
}

/** Parses the JSON text content of a tool result (envelope on errors, output on success). */
export function textJson(result: unknown): Record<string, unknown> {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return JSON.parse(content[0]?.text ?? "{}") as Record<string, unknown>;
}

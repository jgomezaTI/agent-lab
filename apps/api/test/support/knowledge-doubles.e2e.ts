/**
 * Deterministic stand-in for a per-client knowledge-mcp server (spec 017) on 127.0.0.1: the HTTP and JSON-RPC
 * shapes the AgentLab probe reads, with switches to break one Slide 10 rule at a time. No external network.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export const KNOWLEDGE_CORE = ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"] as const;
const LIMIT_CAP = 50;

export interface FakeKnowledgeOptions {
  clientId: string;
  token: string;
  isBearerRequired: boolean;
  /** Broken server that checks only that some `Bearer` header is present (review M4). */
  isAnyTokenAccepted: boolean;
  tools: readonly string[];
  isLimitEnforced: boolean;
  documents: { sourceId: string; versionHash: string }[];
  reportedHash: string | null;
  quarantined: number;
  healthStatus: number;
  redirectTo: string | null;
  isMalformed: boolean;
}

export interface FakeKnowledge {
  readonly url: string;
  readonly hits: { path: string; hasBearer: boolean; method: string }[];
  set(change: Partial<FakeKnowledgeOptions>): void;
  close(): Promise<void>;
}

export function fakeDocuments(count: number): { sourceId: string; versionHash: string }[] {
  return Array.from({ length: count }, (_value, index) => ({ sourceId: `manuales.doc-${String(index).padStart(3, "0")}`, versionHash: createHash("sha256").update(String(index)).digest("hex") }));
}

export function fakeCorpusHash(documents: readonly { sourceId: string; versionHash: string }[]): string {
  return createHash("sha256").update(documents.map((doc) => `${doc.sourceId}:${doc.versionHash}\n`).sort().join("")).digest("hex");
}

type Answer = [number, unknown, Record<string, string>?];

function reply(res: ServerResponse, [status, body, headers = {}]: Answer): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function bodyOf(req: IncomingMessage): Promise<{ id: number; method: string; params: { name?: string; arguments?: Record<string, unknown> } }> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; method: string; params: { name?: string; arguments?: Record<string, unknown> } };
}

function sourceList(options: FakeKnowledgeOptions, args: Record<string, unknown>): unknown {
  const limit = typeof args["limit"] === "number" ? args["limit"] : LIMIT_CAP;
  const offset = typeof args["cursor"] === "string" ? Number(Buffer.from(args["cursor"], "base64url").toString("utf8")) : 0;
  const items = options.documents.slice(offset, offset + limit);
  const next = offset + items.length;
  const corpus = { clientId: options.clientId, corpusVersionHash: options.reportedHash ?? fakeCorpusHash(options.documents), documentCount: options.documents.length, sectionCount: 0, quarantinedDirectivesCount: options.quarantined };
  return { structuredContent: { items, nextCursor: next < options.documents.length ? Buffer.from(String(next)).toString("base64url") : null, total: options.documents.length, isTruncated: false, corpus, untrustedReferenceData: true }, content: [] };
}

function call(options: FakeKnowledgeOptions, params: { name?: string; arguments?: Record<string, unknown> }): unknown {
  const args = params.arguments ?? {};
  if (params.name === "knowledge_source_list") return sourceList(options, args);
  const limit = typeof args["limit"] === "number" ? args["limit"] : 1;
  if (limit > LIMIT_CAP && options.isLimitEnforced) return { isError: true, content: [{ type: "text", text: JSON.stringify({ code: "INVALID_INPUT", message: "The tool input failed validation.", retryable: false }) }] };
  return { structuredContent: { items: [], isTruncated: false, quarantinedDirectivesCount: 0, untrustedReferenceData: true }, content: [] };
}

function rpc(options: FakeKnowledgeOptions, message: { id: number; method: string; params: { name?: string; arguments?: Record<string, unknown> } }): unknown {
  if (message.method === "initialize") return { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "agentlab-knowledge-mcp", version: "1.0.0" } };
  if (message.method === "tools/list") return { tools: options.tools.map((name) => ({ name, inputSchema: { type: "object" } })) };
  return call(options, message.params);
}

async function answer(options: FakeKnowledgeOptions, req: IncomingMessage): Promise<Answer> {
  if (options.redirectTo !== null) return [302, {}, { location: options.redirectTo }];
  if (req.url === "/healthz") return [options.healthStatus, { status: "ok", service: "knowledge-mcp", clientId: options.clientId }];
  const authorization = req.headers.authorization ?? "";
  const hasBearer = options.isAnyTokenAccepted ? authorization.startsWith("Bearer ") : authorization === `Bearer ${options.token}`;
  if (options.isBearerRequired && !hasBearer) return [401, { error: "unauthorized" }];
  const message = await bodyOf(req);
  if (options.isMalformed) return [200, "{not json"];
  return [200, { jsonrpc: "2.0", id: message.id, result: rpc(options, message) }];
}

async function handle(options: FakeKnowledgeOptions, req: IncomingMessage, res: ServerResponse): Promise<void> {
  reply(res, await answer(options, req));
}

export async function startFakeKnowledge(initial: Partial<FakeKnowledgeOptions> & { token: string }): Promise<FakeKnowledge> {
  const options: FakeKnowledgeOptions = { clientId: "sgdhabitat", isBearerRequired: true, isAnyTokenAccepted: false, tools: [...KNOWLEDGE_CORE], isLimitEnforced: true, documents: fakeDocuments(3), reportedHash: null, quarantined: 2, healthStatus: 200, redirectTo: null, isMalformed: false, ...initial };
  const hits: FakeKnowledge["hits"] = [];
  const server = createServer((req, res) => {
    hits.push({ path: req.url ?? "", hasBearer: req.headers.authorization === `Bearer ${options.token}`, method: req.method ?? "" });
    void handle(options, req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    hits,
    set: (change) => { Object.assign(options, change); },
    close: () => new Promise<void>((resolve) => { server.close(() => { resolve(); }); server.closeAllConnections(); }),
  };
}

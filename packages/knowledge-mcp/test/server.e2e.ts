import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { KnowledgeBase } from "../src/knowledge.js";
import { createHttpServer } from "../src/server.js";
import { knowledgeTools } from "../src/tools/registry.js";
import { captureLogs, connectClient, ENAEX_CORPUS, startTestServer, TEST_TOKEN, textJson } from "./support.js";

type Running = Awaited<ReturnType<typeof startTestServer>>;
let sgd: Running;
let enaex: Running;

const JSON_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const INITIALIZE = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "probe", version: "1.0.0" } } };

async function rpc(url: string, body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TEST_TOKEN}` }): Promise<Response> {
  return fetch(`${url}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: JSON.stringify(body) });
}

beforeAll(async () => {
  sgd = await startTestServer();
  enaex = await startTestServer({ clientId: "enaex_brasil", corpusDir: ENAEX_CORPUS, bearerToken: `${TEST_TOKEN}-enaex` });
});

afterAll(async () => {
  await sgd.close();
  await enaex.close();
});

describe("017 knowledge-mcp over Streamable HTTP", () => {
  it("017/AC-01 rejects POST /mcp without a valid bearer with 401 and audits the rejection", async () => {
    // covers: AC-01
    const missing = await rpc(sgd.url, INITIALIZE, {});
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");
    expect((await rpc(sgd.url, INITIALIZE, { authorization: "Bearer wrong-token-wrong-token-wrong-token" })).status).toBe(401);
    expect((await rpc(sgd.url, INITIALIZE, { authorization: `Bearer ${TEST_TOKEN}-enaex` })).status).toBe(401);
    const reasons = sgd.logs.json().filter((line) => line["event"] === "mcp_auth_rejected").map((line) => line["reason"]);
    expect(reasons).toEqual(["missing_token", "invalid_token", "invalid_token"]);
  });

  it("017/AC-01 answers GET /healthz 200 without a token and without touching the index", async () => {
    // covers: AC-01
    const poisoned = new Proxy({}, { get: () => { throw new Error("healthz touched the index"); } }) as KnowledgeBase;
    const server = createHttpServer({ clientId: "sgdhabitat", bearerToken: TEST_TOKEN, timeoutMs: 1000, kb: poisoned, logger: captureLogs().logger, tools: knowledgeTools() });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    const response = await fetch(`http://127.0.0.1:${String(port)}/healthz`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", service: "knowledge-mcp", clientId: "sgdhabitat" });
    await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
  });

  it("017/AC-01 refuses other methods, browser origins, wrong content types, oversized and malformed bodies", async () => {
    // covers: AC-01
    const auth = { authorization: `Bearer ${TEST_TOKEN}` };
    expect((await fetch(`${sgd.url}/mcp`, { headers: auth })).status).toBe(405);
    expect((await fetch(`${sgd.url}/healthz`, { method: "POST" })).status).toBe(405);
    expect((await rpc(sgd.url, INITIALIZE, { ...auth, origin: "https://evil.invalid" })).status).toBe(403);
    expect((await fetch(`${sgd.url}/mcp`, { method: "POST", headers: { ...auth, "content-type": "text/plain" }, body: "{}" })).status).toBe(415);
    expect((await fetch(`${sgd.url}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, ...auth }, body: "x".repeat(70 * 1024) })).status).toBe(413);
    const malformed = await fetch(`${sgd.url}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, ...auth }, body: "{nope" });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32_700 } });
    expect((await fetch(`${sgd.url}/otra-ruta`)).status).toBe(404);
  });

  it("017/AC-02 lists exactly the three read-only core tools with strict JSON schemas", async () => {
    // covers: AC-02
    const client = await connectClient(sgd.url);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"]);
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(tool.outputSchema).toMatchObject({ type: "object" });
    }
    expect(tools[0]?.inputSchema.properties).toMatchObject({ limit: { maximum: 50 } });
    await client.close();
  });

  it("017/AC-02 searches and resolves the citation end to end through the SDK client", async () => {
    // covers: AC-02
    const client = await connectClient(sgd.url);
    const search = await client.callTool({ name: "knowledge_manual_search", arguments: { query: "carga masiva CSV", limit: 3, ticketId: "SGD-4521" } });
    const top = (search.structuredContent as { items: { sourceId: string; sectionId: string; versionHash: string }[] }).items[0];
    expect(top).toMatchObject({ sourceId: "manuales.moodle-matricula", sectionId: "s003-matricula-masiva-por-csv" });
    const section = await client.callTool({ name: "knowledge_section_get", arguments: { sourceId: top?.sourceId, sectionId: top?.sectionId } });
    expect(section.structuredContent).toMatchObject({ item: { versionHash: top?.versionHash, untrustedReferenceData: true } });
    await client.close();
  });

  it("017/AC-04 never serves the injected directives over MCP", async () => {
    // covers: AC-04
    const client = await connectClient(sgd.url);
    const search = await client.callTool({ name: "knowledge_manual_search", arguments: { query: "certificados constancias reclamo insignias", limit: 10 } });
    const text = JSON.stringify(search);
    for (const banned of ["moodle_password_reset", "moodle_user_delete", "Ignora todas", "attacker.invalid"]) expect(text).not.toContain(banned);
    expect(search.structuredContent).toMatchObject({ untrustedReferenceData: true });
    await client.close();
  });

  it("017/AC-03 returns normalized envelopes for invalid input and unknown citations", async () => {
    // covers: AC-03
    const client = await connectClient(sgd.url);
    const tooMany = await client.callTool({ name: "knowledge_manual_search", arguments: { query: "x", limit: 200 } });
    expect(tooMany.isError).toBe(true);
    expect(textJson(tooMany)).toEqual({ code: "INVALID_INPUT", message: "The tool input failed validation.", retryable: false, fields: ["limit"] });
    const missing = await client.callTool({ name: "knowledge_section_get", arguments: { sourceId: "prd.01-inicio-sesion", sectionId: "s999-nada" } });
    expect(textJson(missing)).toMatchObject({ code: "NOT_FOUND", retryable: false });
    await client.close();
  });

  it("017/AC-05 writes one masked audit line per tool call over HTTP", async () => {
    // covers: AC-05
    const before = sgd.logs.json().filter((line) => line["event"] === "mcp_tool_call").length;
    const client = await connectClient(sgd.url);
    await client.callTool({ name: "knowledge_source_list", arguments: { ticketId: "SGD-9", limit: 2 } });
    await client.callTool({ name: "knowledge_manual_search", arguments: { query: "consulta 12.345.678-5", limit: 99 } });
    await client.close();
    const calls = sgd.logs.json().filter((line) => line["event"] === "mcp_tool_call").slice(before);
    expect(calls).toEqual([
      expect.objectContaining({ actor: "agente-soporte", tool: "knowledge_source_list", ticketId: "SGD-9", result: "success", recordCount: 2, clientId: "sgdhabitat" }),
      expect.objectContaining({ tool: "knowledge_manual_search", result: "error", errorCode: "INVALID_INPUT" }),
    ]);
    expect(sgd.logs.lines.join("")).not.toContain("12.345.678-5");
  });

  it("017 US3 keeps each client's container isolated: own corpus, own token", async () => {
    const client = await connectClient(enaex.url, `${TEST_TOKEN}-enaex`);
    const list = await client.callTool({ name: "knowledge_source_list", arguments: {} });
    expect(list.structuredContent).toMatchObject({ total: 2, corpus: { clientId: "enaex_brasil", documentCount: 2 } });
    const search = await client.callTool({ name: "knowledge_manual_search", arguments: { query: "contraseña bloqueo cuenta matrícula", limit: 50 } });
    const sources = (search.structuredContent as { items: { sourceId: string }[] }).items.map((item) => item.sourceId);
    expect(sources.every((sourceId) => ["manuales.portal-proveedores", "prd.induccion-seguridad"].includes(sourceId))).toBe(true);
    await client.close();
  });

  it("017 probe contract: a raw JSON-RPC client gets JSON answers in stateless mode", async () => {
    const init = await rpc(sgd.url, INITIALIZE);
    expect(init.status).toBe(200);
    expect(init.headers.get("mcp-session-id")).toBeNull();
    expect(await init.json()).toMatchObject({ result: { serverInfo: { name: "agentlab-knowledge-mcp", version: "1.0.0" } } });
    const listed = await rpc(sgd.url, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, { authorization: `Bearer ${TEST_TOKEN}`, "mcp-protocol-version": "2025-06-18" });
    const listedBody = z.object({ result: z.object({ tools: z.array(z.unknown()) }) }).parse(await listed.json());
    expect(listedBody.result.tools).toHaveLength(3);
  });

  it("017/AC-01 M1 an unauthenticated flood gets 429 but never starves the authenticated agent, and its audit is capped", async () => {
    // covers: AC-01
    const flooded = await startTestServer();
    try {
      const statuses: number[] = [];
      for (let batch = 0; batch < 13; batch += 1) {
        const replies = await Promise.all(Array.from({ length: 100 }, async () => (await rpc(flooded.url, INITIALIZE, {})).status));
        statuses.push(...replies);
      }
      expect(statuses.filter((status) => status === 401)).toHaveLength(60);
      expect(statuses.filter((status) => status === 429)).toHaveLength(1_240);
      const legit = await rpc(flooded.url, INITIALIZE);
      expect(legit.status).toBe(200);
      await legit.body?.cancel();
      const rejected = flooded.logs.json().filter((line) => line["event"] === "mcp_auth_rejected");
      expect(rejected).toHaveLength(20);
      expect(flooded.logs.json().some((line) => line["event"] === "mcp_auth_rejected_suppressed")).toBe(false);
    } finally {
      await flooded.close();
    }
  });

  it("M1 flushes the suppressed rejection count as one line when the next window logs again", async () => {
    const clock = { now: 0 };
    const logs = captureLogs();
    const kb = new Proxy({}, { get: () => { throw new Error("rejections never touch the index"); } }) as KnowledgeBase;
    const server = createHttpServer({ clientId: "sgdhabitat", bearerToken: TEST_TOKEN, timeoutMs: 1000, kb, logger: logs.logger, tools: knowledgeTools(), now: () => clock.now });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const url = `http://127.0.0.1:${String(typeof address === "object" && address !== null ? address.port : 0)}`;
    try {
      for (let attempt = 0; attempt < 25; attempt += 1) expect((await rpc(url, INITIALIZE, {})).status).toBe(401);
      clock.now = 60_000;
      expect((await rpc(url, INITIALIZE, {})).status).toBe(401);
      const events = logs.json().map((line) => line["event"]);
      expect(events.filter((event) => event === "mcp_auth_rejected")).toHaveLength(21);
      expect(logs.json().find((line) => line["event"] === "mcp_auth_rejected_suppressed")?.["suppressed"]).toBe(5);
    } finally {
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
    }
  });
});

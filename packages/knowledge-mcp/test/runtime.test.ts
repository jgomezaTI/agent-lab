import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_ACTOR } from "../src/auth.js";
import { buildKnowledgeBase } from "../src/knowledge.js";
import { defineKnowledgeTool } from "../src/tool-contract.js";
import { knowledgeManualSearch } from "../src/tools/core/knowledge_manual_search.js";
import { runTool, withTimeout, type ToolCallScope } from "../src/tool-runtime.js";
import { captureLogs, textJson } from "./support.js";

const TIGHT_TIMEOUT_MS = 20;
const SECRET_QUERY = "consulta-confidencial-xyz";

function scopeWith(timeoutMs = 10_000): ToolCallScope & { logs: ReturnType<typeof captureLogs> } {
  const logs = captureLogs();
  let tick = 0;
  return { kb: buildKnowledgeBase("sgdhabitat", []), logger: logs.logger, timeoutMs, actor: DEFAULT_ACTOR, now: () => (tick += 5), logs };
}

/** Never settles on its own: it only rejects when the runtime's abort signal fires (deterministic timeout). */
const hanging = defineKnowledgeTool({
  name: "knowledge_test_hang",
  title: "hang",
  description: "test only",
  inputSchema: z.object({ ticketId: z.string().optional() }).strict(),
  outputSchema: z.object({}).strict(),
  run: async (_input, context) => new Promise((_resolve, reject) => { context.signal.addEventListener("abort", () => { reject(context.signal.reason as Error); }); }),
});

describe("017 tool runtime", () => {
  it("017 SC-001 maps a call that outlives the timeout to UPSTREAM_TIMEOUT (retryable) and audits it", async () => {
    const scope = scopeWith(TIGHT_TIMEOUT_MS);
    const result = await runTool(hanging, { ticketId: "SGD-1" }, scope);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(textJson(result)).toEqual({ code: "UPSTREAM_TIMEOUT", message: "The knowledge index did not answer in time.", retryable: true });
    expect(scope.logs.json()).toEqual([expect.objectContaining({ event: "mcp_tool_call", tool: "knowledge_test_hang", ticketId: "SGD-1", result: "error", errorCode: "UPSTREAM_TIMEOUT", recordCount: 0 })]);
  });

  it("017/AC-05 writes exactly one audit line per call, success or error, never the query text", async () => {
    // covers: AC-05
    const scope = scopeWith();
    await runTool(knowledgeManualSearch, { query: SECRET_QUERY, ticketId: "SGD-77" }, scope);
    await runTool(knowledgeManualSearch, { query: SECRET_QUERY, limit: 200 }, scope);
    const lines = scope.logs.json();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ event: "mcp_tool_call", service: "knowledge-mcp", clientId: "sgdhabitat", actor: DEFAULT_ACTOR, tool: "knowledge_manual_search", ticketId: "SGD-77", result: "success", errorCode: null, durationMs: 5, recordCount: 0 });
    expect(lines[1]).toMatchObject({ result: "error", errorCode: "INVALID_INPUT", ticketId: null });
    expect(scope.logs.lines.join("")).not.toContain(SECRET_QUERY);
  });

  it("017/AC-05 masks a RUT or email carried in the query or ticketId metadata and records durationMs", async () => {
    // covers: AC-05
    const scope = scopeWith();
    await runTool(knowledgeManualSearch, { query: "afiliado 12.345.678-5 juan.perez@habitat.cl", ticketId: "juan.perez@habitat.cl" }, scope);
    await runTool(knowledgeManualSearch, { query: "x", ticketId: "12.345.678-5" }, scope);
    const lines = scope.logs.json();
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line["ticketId"])).toEqual(["j***@habitat.cl", "**.***.***-*"]);
    expect(lines.every((line) => typeof line["durationMs"] === "number")).toBe(true);
    const raw = scope.logs.lines.join("");
    expect(raw).not.toContain("12.345.678-5");
    expect(raw).not.toContain("juan.perez@");
  });

  it("017/AC-05 logs a malformed ticketId as [invalid], never its raw value", async () => {
    // covers: AC-05
    const scope = scopeWith();
    await runTool(knowledgeManualSearch, { query: "x", ticketId: "Juan Pérez +56 32 212 3456" }, scope);
    expect(scope.logs.json()[0]).toMatchObject({ ticketId: "[invalid]" });
    expect(scope.logs.lines.join("")).not.toContain("Pérez");
  });

  it("017/AC-03 returns the INVALID_INPUT envelope with field names and no echoed values", async () => {
    // covers: AC-03
    const result = await runTool(knowledgeManualSearch, { query: "secreto-que-no-debe-volver", limit: 200 }, scopeWith());
    expect(textJson(result)).toEqual({ code: "INVALID_INPUT", message: "The tool input failed validation.", retryable: false, fields: ["limit"] });
    expect(JSON.stringify(result)).not.toContain("secreto-que-no-debe-volver");
  });

  it("maps unexpected failures to INTERNAL_ERROR and resolves fast work before the timeout", async () => {
    const failing = defineKnowledgeTool({ name: "knowledge_test_fail", title: "f", description: "d", inputSchema: z.object({}).strict(), outputSchema: z.object({}).strict(), run: () => Promise.reject(new Error("boom /internal/path")) });
    const result = await runTool(failing, {}, scopeWith());
    expect(textJson(result)).toEqual({ code: "INTERNAL_ERROR", message: "The tool failed unexpectedly.", retryable: false });
    await expect(withTimeout(() => Promise.resolve("listo"), 1_000)).resolves.toBe("listo");
  });
});

import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolError } from "../src/errors.js";
import { buildKnowledgeBase, loadCorpus, type KnowledgeBase } from "../src/knowledge.js";
import { MAX_RECORDS, MAX_RESULT_BYTES, TOOL_NAME_PATTERN } from "../src/limits.js";
import { defineKnowledgeTool, fitToBytes, type KnowledgeTool, type ToolContext } from "../src/tool-contract.js";
import { decodeCursor, encodeCursor, knowledgeSourceList } from "../src/tools/core/knowledge_source_list.js";
import { knowledgeManualSearch } from "../src/tools/core/knowledge_manual_search.js";
import { knowledgeSectionGet } from "../src/tools/core/knowledge_section_get.js";
import { CORE_TOOLS, knowledgeTools } from "../src/tools/registry.js";
import { FIXED_NOW, SGD_CORPUS } from "./support.js";

const PRD_LOGIN = "prd.01-inicio-sesion";
let context: ToolContext;
let kb: KnowledgeBase;

beforeAll(async () => {
  kb = buildKnowledgeBase("sgdhabitat", (await loadCorpus({ corpusDir: SGD_CORPUS, clientId: "sgdhabitat", now: FIXED_NOW })).documents);
  context = { kb, signal: new AbortController().signal };
});

async function codeOf(tool: KnowledgeTool, raw: unknown): Promise<[string, readonly string[]]> {
  try {
    await tool.invoke(raw, context);
  } catch (error) {
    if (error instanceof ToolError) return [error.code, error.fields];
    throw error;
  }
  return ["OK", []];
}

describe("017 core knowledge tools", () => {
  it("017/AC-02 exposes exactly the three core read tools named plataforma_recurso_accion", () => {
    // covers: AC-02
    expect(CORE_TOOLS.map((tool) => tool.name)).toEqual(["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"]);
    expect(knowledgeTools().every((tool) => TOOL_NAME_PATTERN.test(tool.name))).toBe(true);
  });

  it("017/AC-02 returns cited, bounded, untrusted-labelled search results", async () => {
    // covers: AC-02
    const { output, recordCount } = await knowledgeManualSearch.invoke({ query: "bloqueo de cuenta", limit: 3, ticketId: "SGD-123" }, context);
    const items = output["items"] as Record<string, unknown>[];
    expect(recordCount).toBe(items.length);
    expect(items.length).toBeGreaterThan(0);
    expect(items.length).toBeLessThanOrEqual(3);
    expect(items[0]).toMatchObject({ sourceId: PRD_LOGIN, sectionId: "s004-bloqueo-de-cuenta", untrustedReferenceData: true });
    expect(items[0]?.["versionHash"]).toMatch(/^[0-9a-f]{64}$/);
    expect(output).toMatchObject({ untrustedReferenceData: true, isTruncated: false });
  });

  it("017/AC-02 resolves a citation to its sanitized section and reports NOT_FOUND for an unknown one", async () => {
    // covers: AC-02
    const { output } = await knowledgeSectionGet.invoke({ sourceId: PRD_LOGIN, sectionId: "s004-bloqueo-de-cuenta" }, context);
    expect(output["item"]).toMatchObject({ sourceId: PRD_LOGIN, sectionHeading: "Bloqueo de cuenta", untrustedReferenceData: true });
    expect(await codeOf(knowledgeSectionGet, { sourceId: PRD_LOGIN, sectionId: "s999-nada" })).toEqual(["NOT_FOUND", []]);
  });

  it.each([
    [{ query: "x", limit: MAX_RECORDS + 1 }, ["limit"]],
    [{ query: "x", limit: 0 }, ["limit"]],
    [{ query: "" }, ["query"]],
    [{ query: "a".repeat(501) }, ["query"]],
    [{ query: "x", unexpected: true }, ["(root)"]],
    [{ query: "x", sourceId: "../../etc/passwd" }, ["sourceId"]],
    [{ query: "x", sourceId: "prd..secret" }, ["sourceId"]],
    [{ query: "x", ticketId: "DROP TABLE;" }, ["ticketId"]],
    ["not-an-object", ["(root)"]],
  ])("017/AC-03 rejects invalid search input %j with INVALID_INPUT naming only fields", async (raw, fields) => {
    // covers: AC-03
    expect(await codeOf(knowledgeManualSearch, raw)).toEqual(["INVALID_INPUT", fields]);
  });

  it("017/AC-03 rejects path-like section lookups", async () => {
    // covers: AC-03
    expect((await codeOf(knowledgeSectionGet, { sourceId: PRD_LOGIN, sectionId: "../s001" }))[0]).toBe("INVALID_INPUT");
  });

  it("017/AC-02 pages sources with an opaque cursor and rejects a tampered one", async () => {
    // covers: AC-02
    const first = await knowledgeSourceList.invoke({ limit: 4 }, context);
    expect(first.output).toMatchObject({ total: 6, nextCursor: encodeCursor(4), corpus: { documentCount: 6 } });
    const second = await knowledgeSourceList.invoke({ limit: 4, cursor: first.output["nextCursor"] }, context);
    expect((second.output["items"] as unknown[]).length).toBe(2);
    expect(second.output["nextCursor"]).toBeNull();
    expect((await codeOf(knowledgeSourceList, { cursor: "!!" }))[0]).toBe("INVALID_INPUT");
    expect((await codeOf(knowledgeSourceList, { cursor: encodeCursor(9999) }))[0]).toBe("INVALID_INPUT");
    expect(decodeCursor(undefined)).toBe(0);
  });

  it("caps any result at MAX_RESULT_BYTES and flags isTruncated", () => {
    const big = { items: Array.from({ length: 50 }, () => "x".repeat(10_000)), isTruncated: false };
    const fitted = fitToBytes(big);
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(MAX_RESULT_BYTES);
    expect(fitted["isTruncated"]).toBe(true);
    expect(fitToBytes({ items: [] })).toEqual({ items: [] });
  });

  it("refuses badly named or duplicated tools and output that breaks its schema", async () => {
    const shape = { inputSchema: z.object({}).strict(), outputSchema: z.object({ n: z.number() }).strict(), title: "t", description: "d" };
    expect(() => defineKnowledgeTool({ ...shape, name: "BadName", run: () => Promise.resolve({ output: { n: 1 }, recordCount: 0 }) })).toThrow();
    const broken = defineKnowledgeTool({ ...shape, name: "knowledge_test_broken", run: () => Promise.resolve({ output: { n: "x" as unknown as number }, recordCount: 0 }) });
    expect(await codeOf(broken, {})).toEqual(["INTERNAL_ERROR", []]);
    expect(() => knowledgeTools([knowledgeManualSearch])).toThrow("duplicate");
  });
});

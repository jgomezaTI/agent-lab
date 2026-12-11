import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeDocuments, startFakeKnowledge, type FakeKnowledge } from "../../../test/support/knowledge-doubles.e2e.js";
import { corpusHash } from "./knowledge-probe-run.service.js";
import { HttpKnowledgeProbe } from "./knowledge-probe.service.js";
import type { KnowledgeProbeOutcome } from "./knowledge-probe.token.js";

const TOKEN = "probe-test-token-0123456789abcdef01234567";
const servers: { fake: FakeKnowledge; sink: FakeKnowledge } = { fake: undefined as never, sink: undefined as never };
const probe = new HttpKnowledgeProbe();

function failing(outcome: KnowledgeProbeOutcome): string[] {
  return outcome.checks.filter((result) => !result.isPassing).map((result) => result.check);
}

async function run(clientId = "sgdhabitat"): Promise<KnowledgeProbeOutcome> {
  return probe.probe({ baseUrl: servers.fake.url, clientId, token: TOKEN });
}

beforeAll(async () => {
  servers.fake = await startFakeKnowledge({ token: TOKEN });
  servers.sink = await startFakeKnowledge({ token: TOKEN });
});

afterAll(async () => {
  await servers.fake.close();
  await servers.sink.close();
});

describe("017 knowledge MCP Slide 10 probe", () => {
  it("017/AC-06 passes every check against a compliant server and recomputes the corpus hash across pages", async () => {
    // covers: AC-06
    const documents = fakeDocuments(120);
    servers.fake.set({ documents });
    const outcome = await run();
    expect(outcome.errorCode).toBeNull();
    expect(failing(outcome)).toEqual([]);
    expect(outcome.toolNames).toEqual(["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"]);
    expect(outcome.corpus).toEqual({ corpusVersionHash: corpusHash(documents), documentCount: 120, quarantinedCount: 2 });
    expect(servers.fake.hits.filter((hit) => hit.path === "/mcp" && !hit.hasBearer)).toHaveLength(2);
    servers.fake.set({ documents: fakeDocuments(3) });
  });

  it.each([
    ["client_id_match", { clientId: "otro_cliente" }],
    ["bearer_required", { isBearerRequired: false }],
    ["bearer_required", { isAnyTokenAccepted: true }],
    ["tools_listed", { tools: ["knowledge_manual_search"] }],
    ["tool_names_valid", { tools: ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list", "BadTool"] }],
    ["limit_enforced", { isLimitEnforced: false }],
    ["corpus_listed", { reportedHash: "0".repeat(64) }],
  ] as const)("017/AC-06 fails only %s when the server breaks that rule", async (check, change) => {
    // covers: AC-06
    servers.fake.set(change);
    const outcome = await run();
    servers.fake.set({ clientId: "sgdhabitat", isBearerRequired: true, isAnyTokenAccepted: false, tools: ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"], isLimitEnforced: true, reportedHash: null });
    expect(failing(outcome)).toEqual([check]);
    expect(outcome.errorCode).toBeNull();
  });

  it("refuses redirects so the bearer never follows a Location", async () => {
    servers.fake.set({ redirectTo: `${servers.sink.url}/healthz` });
    const outcome = await run();
    servers.fake.set({ redirectTo: null });
    expect(outcome.errorCode).toBe("unreachable");
    expect(failing(outcome)).toHaveLength(7);
    expect(servers.sink.hits).toEqual([]);
  });

  it("reports bad responses, unhealthy servers and unreachable hosts without throwing", async () => {
    servers.fake.set({ isMalformed: true });
    expect((await run()).errorCode).toBe("bad_response");
    servers.fake.set({ isMalformed: false, healthStatus: 503 });
    const unhealthy = await run();
    expect(failing(unhealthy)).toEqual(["healthz_ok", "client_id_match"]);
    servers.fake.set({ healthStatus: 200 });
    const closed = await probe.probe({ baseUrl: "http://127.0.0.1:1", clientId: "x", token: TOKEN });
    expect(closed).toMatchObject({ errorCode: "unreachable", toolNames: [], corpus: null });
  });
});

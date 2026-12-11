import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootFactoryApp, closeFactoryApp, requestChange, requestTool, settled, type FactoryApp } from "./support/factory-app.e2e.js";
import { appendPatch, filesAnswer, goldenTool, leakedToken, newFilePatch } from "./support/factory-fixtures.e2e.js";
import { createUser, login, server, sessionCookies } from "./support/harness.e2e.js";

const TOOL = "moodle_usuarios_listar";
const TOOL_PATH = `tools/custom/${TOOL}.ts`;
const PROPOSALS = "/api/v1/change-proposals";
const VIEWER = "viewer@fabrica.test";
const READ = goldenTool("read", TOOL);

/** Answer for `tools/custom/<name>.ts` built from the golden read template. */
function tool(name: string, edit: (source: string) => string = (source) => source): () => string {
  return () => filesAnswer({ [`tools/custom/${name}.ts`]: edit(goldenTool("read", name)) });
}

const scenarios = {
  good: () => filesAnswer({ [TOOL_PATH]: READ }),
  uncapped: tool("moodle_cursos_listar", (source) => source.replaceAll(".max(MAX_RECORDS_PER_CALL)", "")),
  leaky: tool("moodle_notas_listar", (source) => source.replace("const items =", `const auth = "${leakedToken()}";\n    const items =`)),
  slop: tool("moodle_grupos_listar", (source) => `import leftPad from "left-pad-ai";\n${source}`),
  greeting: () => JSON.stringify({ patch: appendPatch("src/app.php", "<?php", "echo 'hola';") }),
  forbidden: () => JSON.stringify({ patch: newFilePatch("secrets/token.txt", "nope") }),
  garbage: () => "no es json",
};

describe("015 mcp-factory generation over HTTP", () => {
  let kit: FactoryApp;

  beforeAll(async () => {
    kit = await bootFactoryApp("fabrica", scenarios);
  });

  afterAll(async () => {
    await closeFactoryApp(kit);
  });

  it("AC-01 a compliant read tool is generated from master and waits for approval", async () => {
    const created = await requestTool(kit, { scenario: "good", toolName: TOOL });
    expect(created.status).toBe(202);
    const detail = await settled(kit.author, created.id);
    expect(detail).toMatchObject({ status: "pending_approval", baseBranch: "master", targetBranch: "testing", errorCode: null });
    expect(detail["baseCommitSha"]).toBe(kit.mcpRemote.head("master"));
    expect(detail["report"]).toMatchObject({ isPassed: true, findings: [] });
    expect(detail["artifacts"]).toEqual([expect.objectContaining({ filePath: TOOL_PATH, changeType: "added" })]);
    expect(kit.llm.requests.at(-1)?.apiKey).toBe(["fixture", "llm", "key", "5c4d3e"].join("-"));
    const actions = (await kit.prisma.auditLog.findMany({ where: { metadata: { path: ["proposalId"], equals: created.id } } })).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["mcp_factory.proposal_created", "mcp_factory.generation_succeeded"]));
  });

  it("AC-01 a second proposal for the same tool while one is open is a 409", async () => {
    expect((await requestTool(kit, { scenario: "good", toolName: TOOL })).status).toBe(409);
  });

  it("AC-02 a tool without the 50-record cap is rejected with MCP-004 and never pushed", async () => {
    const refs = kit.mcpRemote.refs();
    const created = await requestTool(kit, { scenario: "uncapped", toolName: "moodle_cursos_listar" });
    const detail = await settled(kit.author, created.id);
    expect(detail["status"]).toBe("gate_failed");
    expect(JSON.stringify(detail["report"])).toContain("MCP-004");
    expect(kit.mcpRemote.refs()).toBe(refs);
    expect(await kit.prisma.auditLog.count({ where: { action: "mcp_factory.contract_guard_failed" } })).toBeGreaterThan(0);
  });

  it("AC-08 a hardcoded token and an unlisted package fail the security gate, counts only in audit", async () => {
    const leaky = await settled(kit.author, (await requestTool(kit, { scenario: "leaky", toolName: "moodle_notas_listar" })).id);
    expect(JSON.stringify(leaky["report"])).toContain("SECRET-001");
    const slop = await settled(kit.author, (await requestTool(kit, { scenario: "slop", toolName: "moodle_grupos_listar" })).id);
    expect(JSON.stringify(slop["report"])).toContain("SCA-001");
    const rows = await kit.prisma.auditLog.findMany({ where: { action: "mcp_factory.security_gate_failed" } });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(rows)).not.toContain(leakedToken());
  });

  it("AC-05 a product patch touching a forbidden path is blocked before commit; the remote is untouched", async () => {
    const refs = kit.appRemote.refs();
    const detail = await settled(kit.author, (await requestChange(kit, "forbidden")).id);
    expect(detail).toMatchObject({ status: "gate_failed", errorCode: null });
    expect(JSON.stringify(detail["report"])).toContain("SCOPE-");
    expect(kit.appRemote.refs()).toBe(refs);
    expect(await kit.prisma.auditLog.count({ where: { action: "mcp_factory.diff_scope_blocked" } })).toBeGreaterThan(0);
  });

  it("AC-05 an in-scope product patch reaches pending_approval with its diff", async () => {
    const detail = await settled(kit.author, (await requestChange(kit, "greeting")).id);
    expect(detail["report"]).toMatchObject({ findings: [] });
    expect(detail).toMatchObject({ status: "pending_approval", mode: "product_repo_change", errorCode: null });
    expect(String(detail["diffText"])).toContain("+echo 'hola';");
  });

  it("AC-02 malformed model output ends failed with a stable error code", async () => {
    const detail = await settled(kit.author, (await requestTool(kit, { scenario: "garbage", toolName: "moodle_roles_listar" })).id);
    expect(detail).toMatchObject({ status: "failed", errorCode: "malformed_output" });
  });

  it("security: 401 without a session, 403 without the permission or CSRF, 404 across tenants", async () => {
    expect((await request(server(kit.app)).get(PROPOSALS)).status).toBe(401);
    await createUser(kit.prisma, { email: VIEWER, permissions: ["mcp_factory:ver"], customerIds: [kit.tenant.customerId] });
    const viewer = await login(kit.app, VIEWER);
    expect((await viewer.get(PROPOSALS)).status).toBe(200);
    expect((await viewer.post(PROPOSALS, {})).status).toBe(403);
    const { access, csrf } = await sessionCookies(kit.app, VIEWER);
    const noCsrf = await request(server(kit.app)).post(PROPOSALS).set("Cookie", [access, `csrf_token=${csrf}`]).send({});
    expect(noCsrf.status).toBe(403);
    await createUser(kit.prisma, { email: "otro@fabrica.test", permissions: ["mcp_factory:ver", "mcp_factory:aprobar"], customerIds: [] });
    const outsider = await login(kit.app, "otro@fabrica.test");
    const first = (await kit.author.get(PROPOSALS)).body.items[0]?.id ?? "";
    expect((await outsider.get(`${PROPOSALS}/${first}`)).status).toBe(404);
  });
});

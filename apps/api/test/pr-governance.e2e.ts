import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BRANCH_NAMER } from "../src/modules/pr-governance/index.js";
import { bootFactoryApp, closeFactoryApp, requestChange, requestTool, settled, type FactoryApp } from "./support/factory-app.e2e.js";
import { appendPatch, filesAnswer, GIT, goldenTool } from "./support/factory-fixtures.e2e.js";
import { createUser, login } from "./support/harness.e2e.js";

const PROPOSALS = "/api/v1/change-proposals";
const REASON = { reason: "Revisado por segundo par" };
const WRITE_TOOL = "moodle_usuarios_actualizar";

const scenarios = {
  write: () => filesAnswer({ [`tools/custom/${WRITE_TOOL}.ts`]: goldenTool("write", WRITE_TOOL) }),
  greeting: () => JSON.stringify({ patch: appendPatch("src/app.php", "<?php", "echo 'hola';") }),
};

function parentOf(bare: string, branch: string): string {
  return execFileSync(GIT, ["--git-dir", bare, "rev-parse", `refs/heads/${branch}^`], { encoding: "utf8" }).trim();
}

describe("015 pr-governance: four eyes, master -> feature/* -> PR to testing", () => {
  let kit: FactoryApp;
  let toolId = "";

  beforeAll(async () => {
    kit = await bootFactoryApp("gobierno", scenarios);
    const created = await requestTool(kit, { scenario: "write", toolName: WRITE_TOOL, riskTier: "write_reversible" });
    toolId = created.id;
    expect((await settled(kit.author, toolId))["status"]).toBe("pending_approval");
  });

  afterAll(async () => {
    await closeFactoryApp(kit);
  });

  it("AC-06 publishing before approval is refused and nothing is pushed", async () => {
    const refs = kit.mcpRemote.refs();
    expect((await kit.approver.post(`${PROPOSALS}/${toolId}/publish`)).status).toBe(409);
    expect(kit.mcpRemote.refs()).toBe(refs);
    expect(kit.hosting.requests).toEqual([]);
  });

  it("AC-06 publish needs mcp_factory:publicar (403) and the author cannot approve their own proposal", async () => {
    await createUser(kit.prisma, { email: "lector@gobierno.test", permissions: ["mcp_factory:ver"], customerIds: [kit.tenant.customerId] });
    const reader = await login(kit.app, "lector@gobierno.test");
    expect((await reader.post(`${PROPOSALS}/${toolId}/publish`)).status).toBe(403);
    expect((await reader.post(`${PROPOSALS}/${toolId}/approve`, REASON)).status).toBe(403);
    expect((await kit.author.post(`${PROPOSALS}/${toolId}/approve`, REASON)).status).toBe(403);
    expect((await kit.approver.post(`${PROPOSALS}/${toolId}/approve`, {})).status).toBe(422);
  });

  it("AC-06 a second person approves once; a repeated decision is a 409", async () => {
    const approved = await kit.approver.post(`${PROPOSALS}/${toolId}/approve`, REASON);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: "approved", reason: REASON.reason });
    expect((await kit.approver.post(`${PROPOSALS}/${toolId}/reject`, REASON)).status).toBe(409);
    expect(await kit.prisma.approvalDecision.count({ where: { proposalId: toolId } })).toBe(1);
  });

  it("015/B14 approve and publish across tenants are 404 and change nothing", async () => {
    await createUser(kit.prisma, { email: "ajeno@gobierno.test", permissions: ["mcp_factory:ver", "mcp_factory:aprobar", "mcp_factory:publicar"], customerIds: [] });
    const outsider = await login(kit.app, "ajeno@gobierno.test");
    const refs = kit.mcpRemote.refs();
    expect((await outsider.post(`${PROPOSALS}/${toolId}/reject`, REASON)).status).toBe(404);
    expect((await outsider.post(`${PROPOSALS}/${toolId}/publish`)).status).toBe(404);
    expect(kit.mcpRemote.refs()).toBe(refs);
    expect(await kit.prisma.approvalDecision.count({ where: { proposalId: toolId } })).toBe(1);
    expect((await kit.author.get(`${PROPOSALS}/${toolId}`)).body["status"]).toBe("approved");
  });

  it("AC-03 publish branches from master HEAD and opens a draft PR to testing; catalog -> pr_open", async () => {
    const masterHead = kit.mcpRemote.head("master");
    const testingHead = kit.mcpRemote.head("testing");
    const res = await kit.approver.post(`${PROPOSALS}/${toolId}/publish`);
    expect(res.status).toBe(200);
    const branch = String(res.body["featureBranch"]);
    expect(branch).toMatch(/^feature\/agentlab-/);
    expect(res.body).toMatchObject({ baseBranch: "master", targetBranch: "testing", baseCommitSha: masterHead });
    expect(parentOf(kit.mcpRemote.bare, branch)).toBe(masterHead);
    expect([kit.mcpRemote.head("master"), kit.mcpRemote.head("testing")]).toEqual([masterHead, testingHead]);
    expect(kit.hosting.requests).toEqual([expect.objectContaining({ head: branch, base: "testing" })]);
    const tool = await kit.prisma.mcpToolRecord.findFirstOrThrow({ where: { toolName: WRITE_TOOL } });
    expect(tool).toMatchObject({ lifecycleStatus: "pr_open", prUrl: res.body["prUrl"], featureBranch: branch });
    expect(await kit.prisma.auditLog.count({ where: { action: "pr_governance.pr_opened", result: "success" } })).toBe(1);
    expect((await kit.approver.post(`${PROPOSALS}/${toolId}/publish`)).status).toBe(409);
  });

  it("015/M7 an open PR releases the tool slot; a second in-flight proposal is still a 409", async () => {
    const again = await requestTool(kit, { scenario: "write", toolName: WRITE_TOOL, riskTier: "write_reversible" });
    expect(again.status).toBe(202);
    expect((await requestTool(kit, { scenario: "write", toolName: WRITE_TOOL, riskTier: "write_reversible" })).status).toBe(409);
    expect((await settled(kit.author, again.id))["status"]).toBe("pending_approval");
  });

  it("015/B8 approval decisions reject unknown values and TRUNCATE", async () => {
    const insert = `INSERT INTO approval_decisions (id, proposal_id, customer_id, decision, decided_by_id, reason) VALUES ('d1', '${toolId}', 'c1', 'maybe', 'u1', 'r')`;
    await expect(kit.prisma.$executeRawUnsafe(insert)).rejects.toThrow(/approval_decisions_decision_check/);
    await expect(kit.prisma.$executeRawUnsafe("TRUNCATE approval_decisions")).rejects.toThrow(/append-only/);
    await expect(kit.prisma.$executeRawUnsafe("TRUNCATE generated_file_artifacts CASCADE")).rejects.toThrow(/append-only/);
  });

  it("AC-03 a product change also branches from master and targets testing", async () => {
    const id = (await requestChange(kit, "greeting")).id;
    expect((await settled(kit.author, id))["status"]).toBe("pending_approval");
    await kit.approver.post(`${PROPOSALS}/${id}/approve`, REASON);
    const res = await kit.approver.post(`${PROPOSALS}/${id}/publish`);
    expect(res.status).toBe(200);
    expect(parentOf(kit.appRemote.bare, String(res.body["featureBranch"]))).toBe(kit.appRemote.head("master"));
    expect(kit.hosting.requests.at(-1)).toMatchObject({ base: "testing" });
  });
});

describe("015 pr-governance: protected branches are hard-blocked", () => {
  let kit: FactoryApp;

  beforeAll(async () => {
    kit = await bootFactoryApp("protegido", scenarios, [[BRANCH_NAMER, { name: () => "testing" }]]);
  });

  afterAll(async () => {
    await closeFactoryApp(kit);
  });

  it("AC-04 a namer that targets testing is refused before any push and audited", async () => {
    const id = (await requestChange(kit, "greeting")).id;
    expect((await settled(kit.author, id))["status"]).toBe("pending_approval");
    await kit.approver.post(`${PROPOSALS}/${id}/approve`, REASON);
    const refs = kit.appRemote.refs();
    const res = await kit.approver.post(`${PROPOSALS}/${id}/publish`);
    expect(res.status).toBe(409);
    expect(kit.appRemote.refs()).toBe(refs);
    expect(kit.hosting.requests).toEqual([]);
    expect(await kit.prisma.auditLog.count({ where: { action: "pr_governance.protected_branch_blocked" } })).toBe(1);
    expect((await kit.author.get(`${PROPOSALS}/${id}`)).body["status"]).toBe("approved");
  });
});

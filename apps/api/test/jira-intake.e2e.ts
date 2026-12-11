import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JIRA_CLIENT } from "../src/modules/jira-intake/index.js";
import { JIRA_WEBHOOK_LIMITS } from "../src/modules/jira-intake/jira-intake.service.js";
import { bootFactoryApp, closeFactoryApp, type FactoryApp } from "./support/factory-app.e2e.js";
import { createUser, login, seedTenant } from "./support/harness.e2e.js";
import { DELIVERIES, deliver, InMemoryJira, settledDelivery, ticket, wireJira, type JiraTenant } from "./support/jira-doubles.e2e.js";

const DELIVERY_ID = "rule-77:exec-1";
const JIRA_ACTOR = "system:jira-intake";
const CONNECTIONS = "/api/v1/integrations/jira/connections";
const RULES = "/api/v1/integrations/jira/routing-rules";
const MAPPED_KEY = "LMS-42";
const REJECTED = "jira_intake.webhook_rejected";

const WEBHOOK_MARKER = "/integrations/jira/webhook/";
const FLUSH_ATTEMPTS = 50;
const FLUSH_DELAY_MS = 100;

function readLogs(dir: string): string {
  return readdirSync(dir).map((name) => readFileSync(join(dir, name), "utf8")).join("\n");
}

async function waitForLogs(dir: string, marker: string): Promise<string> {
  for (let attempt = 0; attempt < FLUSH_ATTEMPTS; attempt += 1) {
    const text = readLogs(dir);
    if (text.includes(marker)) return text;
    await new Promise((resolve) => setTimeout(resolve, FLUSH_DELAY_MS));
  }
  return readLogs(dir);
}

const scenarios = { good: () => JSON.stringify({ files: [] }) };

describe("016 jira webhook intake over HTTP", () => {
  let kit: FactoryApp;
  let jira: InMemoryJira;
  let wired: JiraTenant;
  const logDir = mkdtempSync(join(tmpdir(), "agentlab-jira-logs-"));

  beforeAll(async () => {
    process.env["LOG_FILE"] = join(logDir, "api.log");
    process.env["LOG_LEVEL"] = "info";
    jira = new InMemoryJira();
    kit = await bootFactoryApp("jira", scenarios, [[JIRA_CLIENT, jira]]);
    wired = await wireJira(kit.author, kit.tenant, "a");
  });

  afterAll(async () => {
    await closeFactoryApp(kit);
    process.env["LOG_FILE"] = "";
  });

  it("AC-01 missing, wrong or foreign secrets and unknown connections get the same 401 and a webhook_rejected row", async () => {
    // covers: AC-01
    const body = ticket("LMS-1", "auth-1");
    const answers = await Promise.all([
      deliver(kit, wired.connectionId, { body }),
      deliver(kit, wired.connectionId, { secret: `${wired.webhookSecret}x`, body }),
      deliver(kit, "44444444-4444-4444-8444-444444444444", { secret: wired.webhookSecret, body }),
      deliver(kit, "not-a-uuid", { secret: wired.webhookSecret, body }),
    ]);
    expect(answers.map((res) => res.status)).toEqual([401, 401, 401, 401]);
    expect(new Set(answers.map((res) => JSON.stringify({ ...res.body, instance: null, correlationId: null }))).size).toBe(1);
    const rows = await kit.prisma.auditLog.findMany({ where: { action: REJECTED } });
    expect(rows.map((row) => (row.metadata as Record<string, string>)["reason"]).sort()).toEqual(["invalid_secret", "missing_secret", "unknown_connection", "unknown_connection"]);
    expect(JSON.stringify(rows)).not.toContain(wired.webhookSecret);
    expect(await kit.prisma.jiraWebhookDelivery.count()).toBe(0);
  });

  it("AC-01 an authenticated invalid payload is a 422; the tenant never comes from the body", async () => {
    // covers: AC-01
    const res = await deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body: { ...ticket("LMS-2", "bad"), customerId: "33333333-3333-4333-8333-333333333333" } });
    expect(res.status).toBe(422);
    expect(await kit.prisma.jiraWebhookDelivery.count()).toBe(0);
  });

  it("AC-02 a mapped ticket: 202, one read_only proposal by system:jira-intake, exactly one comment; the replay is a 200 no-op", async () => {
    // covers: AC-02
    const body = ticket(MAPPED_KEY, DELIVERY_ID);
    const first = await deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body });
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ deliveryId: DELIVERY_ID, status: "accepted" });
    const settled = await settledDelivery(kit.author, MAPPED_KEY);
    expect(settled).toMatchObject({ status: "completed", errorCode: null, jiraCommentId: "10001" });
    const again = await deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ deliveryId: DELIVERY_ID, status: "duplicate" });
    const proposals = await kit.prisma.changeProposal.findMany({ where: { requestedById: JIRA_ACTOR } });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({ id: settled["proposalId"], riskTier: "read_only", mode: "mcp_custom_tool", toolName: "moodle_usuarios_listar", customerId: kit.tenant.customerId });
    expect(proposals[0]?.prompt).toContain("a***@enaex.cl");
    expect(proposals[0]?.prompt).not.toContain("ana.perez@enaex.cl");
    expect(jira.comments).toHaveLength(1);
    expect(jira.comments[0]).toMatchObject({ siteUrl: "https://enaex.atlassian.net", issueKey: MAPPED_KEY, credential: wired.credential });
    const comment = JSON.stringify(jira.comments[0]?.body);
    expect(comment).toContain("Propuesta generada por AgentLab (rama feature desde master → PR a testing)");
    // FR-004: status, mode, risk tier, repository and correlation id, from the stored proposal and delivery
    const correlationId = settled["correlationId"];
    expect(typeof correlationId).toBe("string");
    for (const [label, value] of [["Estado:", "queued"], ["Modo:", "mcp_custom_tool"], ["Nivel de riesgo:", "read_only"], ["Repositorio:", kit.tenant.mcpRepoId], ["Correlación:", correlationId]]) {
      expect(comment).toContain(`{"type":"text","text":"${String(label)} "},{"type":"text","text":"${String(value)}","marks":[{"type":"code"}]}`);
    }
    expect(await kit.prisma.jiraWebhookDelivery.count({ where: { jiraIssueKey: MAPPED_KEY } })).toBe(1);
    const actions = (await kit.prisma.auditLog.findMany({ where: { actorId: JIRA_ACTOR } })).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["jira_intake.webhook_accepted", "mcp_factory.proposal_created", "jira_intake.comment_posted"]));
  });

  it("AC-02 a ticket without a rule is accepted as unmapped and gets the 'sin regla' comment, no proposal", async () => {
    // covers: AC-02
    const res = await deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body: ticket("LMS-50", "unmapped-1", ["otra"]) });
    expect(res.status).toBe(202);
    expect(await settledDelivery(kit.author, "LMS-50")).toMatchObject({ status: "unmapped", proposalId: null });
    expect(JSON.stringify(jira.comments.at(-1)?.body)).toContain("AgentLab no encontró una regla de enrutamiento");
    expect(await kit.prisma.changeProposal.count({ where: { requestedById: JIRA_ACTOR } })).toBe(1);
  });

  it("AC-02 two concurrent deliveries of the same execution store one row: one 202, one 200, one proposal, one comment", async () => {
    // covers: AC-02
    const body = ticket("LMS-70", "rule-77:exec-race");
    const comments = jira.comments.length;
    const answers = await Promise.all([deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body }), deliver(kit, wired.connectionId, { secret: wired.webhookSecret, body })]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 202]);
    expect(await settledDelivery(kit.author, "LMS-70")).toMatchObject({ status: "completed" });
    expect(await kit.prisma.jiraWebhookDelivery.count({ where: { jiraIssueKey: "LMS-70" } })).toBe(1);
    expect(await kit.prisma.changeProposal.count({ where: { requestedById: JIRA_ACTOR } })).toBe(2);
    expect(jira.comments).toHaveLength(comments + 1);
  });

  it("tenant isolation: another tenant's secret is a 401 here; foreign rows are 404 to delete and invisible in lists", async () => {
    const other = await seedTenant(kit.author, "jira-otro");
    const otherWired = await wireJira(kit.author, other, "b");
    expect((await deliver(kit, wired.connectionId, { secret: otherWired.webhookSecret, body: ticket("LMS-60", "x-1") })).status).toBe(401);
    await createUser(kit.prisma, { email: "integrador@jira.test", permissions: ["integraciones:ver", "integraciones:configurar"], customerIds: [other.customerId] });
    const outsider = await login(kit.app, "integrador@jira.test");
    expect((await outsider.delete(`${CONNECTIONS}/${wired.connectionId}`)).status).toBe(404);
    expect((await outsider.delete(`${RULES}/${wired.ruleId}`)).status).toBe(404);
    expect((await outsider.get(`${DELIVERIES}?customerId=${kit.tenant.customerId}`)).status).toBe(403);
    const visible = await outsider.get(DELIVERIES);
    expect(visible.body.items.every((item) => item.customerId === other.customerId)).toBe(true);
    const connections = await outsider.get(CONNECTIONS);
    expect(connections.body.items.map((item) => item.id)).toEqual([otherWired.connectionId]);
    expect((await outsider.post(RULES, { customerId: kit.tenant.customerId, jiraProjectKey: "HR", triggerLabel: "x", productId: kit.tenant.productId, repositoryId: kit.tenant.mcpRepoId, defaultMode: "mcp_custom_tool" })).status).toBe(403);
  });

  it("configuration rules: one connection per customer, no auto PR, repository role must fit the mode, delete order", async () => {
    const base = { customerId: kit.tenant.customerId, jiraProjectKey: "OPS", triggerLabel: "agentlab", productId: kit.tenant.productId, repositoryId: kit.tenant.mcpRepoId };
    expect((await kit.author.post(RULES, { ...base, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: true })).status).toBe(422);
    expect((await kit.author.post(RULES, { ...base, defaultMode: "product_repo_change" })).status).toBe(422);
    expect((await kit.author.post(RULES, { ...base, jiraProjectKey: "LMS", defaultMode: "mcp_custom_tool" })).status).toBe(409);
    const hook = await kit.prisma.jiraConnection.findUniqueOrThrow({ where: { id: wired.connectionId } });
    expect((await kit.author.post(CONNECTIONS, { customerId: kit.tenant.customerId, siteUrl: "https://enaex.atlassian.net", apiCredentialRefId: hook.apiCredentialRefId, webhookSecretRefId: hook.webhookSecretRefId })).status).toBe(409);
    expect((await kit.author.post(CONNECTIONS, { customerId: kit.tenant.customerId, siteUrl: "https://evil.test", apiCredentialRefId: hook.apiCredentialRefId, webhookSecretRefId: hook.webhookSecretRefId })).status).toBe(422);
    expect((await kit.author.delete(`${CONNECTIONS}/${wired.connectionId}`)).status).toBe(409);
    expect((await kit.author.get("/api/v1/integrations/vault-status")).body).toMatchObject({ backend: "local_dev_encrypted", isProduction: false });
  });

  it("secrets used by a live Jira connection cannot be revoked (409) until the connection is gone", async () => {
    const tenant = await seedTenant(kit.author, "jira-revoca");
    const bound = await wireJira(kit.author, tenant, "c");
    const row = await kit.prisma.jiraConnection.findUniqueOrThrow({ where: { id: bound.connectionId } });
    for (const secretId of [row.apiCredentialRefId, row.webhookSecretRefId]) {
      expect((await kit.author.delete(`/api/v1/secrets/${secretId}`)).status).toBe(409);
    }
    expect((await deliver(kit, bound.connectionId, { secret: bound.webhookSecret, body: ticket("LMS-80", "still-bound", ["otra"]) })).status).toBe(202);
    expect((await kit.author.delete(`${RULES}/${bound.ruleId}`)).status).toBe(200);
    expect((await kit.author.delete(`${CONNECTIONS}/${bound.connectionId}`)).status).toBe(200);
    expect((await kit.author.delete(`/api/v1/secrets/${row.webhookSecretRefId}`)).status).toBe(200);
  });

  it("AC-01 the public webhook has its own per-connection bound (429) and samples rejection rows per caller", async () => {
    // covers: AC-01
    const target = "55555555-5555-4555-8555-555555555555";
    const before = await kit.prisma.auditLog.count({ where: { action: REJECTED } });
    const statuses: number[] = [];
    const BATCH = 20;
    for (let sent = 0; sent <= JIRA_WEBHOOK_LIMITS.perConnection; sent += BATCH) {
      const size = Math.min(BATCH, JIRA_WEBHOOK_LIMITS.perConnection + 1 - sent);
      const answers = await Promise.all(Array.from({ length: size }, () => deliver(kit, target, { body: ticket("LMS-90", "flood") })));
      statuses.push(...answers.map((res) => res.status));
    }
    expect(statuses.filter((status) => status === 401)).toHaveLength(JIRA_WEBHOOK_LIMITS.perConnection);
    expect(statuses.filter((status) => status === 429)).toHaveLength(1);
    const added = (await kit.prisma.auditLog.count({ where: { action: REJECTED } })) - before;
    expect(added).toBeLessThanOrEqual(JIRA_WEBHOOK_LIMITS.auditedRejectionsPerCaller);
  });

  it("AC-06 webhook request logs are single-line JSON without the secret, the Jira credential or the reporter email", async () => {
    // covers: AC-06
    const logs = await waitForLogs(logDir, WEBHOOK_MARKER);
    expect(logs).toContain(WEBHOOK_MARKER);
    const lines = logs.split("\n").filter((line) => line.trim() !== "");
    for (const line of lines) expect(() => JSON.parse(line) as unknown).not.toThrow();
    expect(logs).not.toContain(wired.webhookSecret);
    expect(logs).not.toContain(wired.credential);
    expect(logs).not.toContain("ana.perez@enaex.cl");
  });
});

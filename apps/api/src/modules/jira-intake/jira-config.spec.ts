import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { systemTenantContext, TenantAccessService, type TenantContext } from "../authz/index.js";
import { IntegrationsStatusController } from "./integrations-status.controller.js";
import { JiraConfigService } from "./jira-config.service.js";
import { JiraConnectionsController } from "./jira-connections.controller.js";
import { jiraIntakePermissions } from "./jira-intake.permissions.js";
import { JiraIntakeRepository, type ConnectionRow, type DeliveryRow, type RuleRow } from "./jira-intake.repository.js";
import { JiraRulesController } from "./jira-rules.controller.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const PRODUCT = "66666666-6666-4666-8666-666666666666";
const REPO = "77777777-7777-4777-8777-777777777777";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const SITE = "https://enaex.atlassian.net";
const SYSTEM_ACTOR = "system:jira-intake";
const CREATE_PROPOSAL = "mcp_factory:crear";
const PAGE = { page: 1, pageSize: 20, sort: "createdAt", order: "desc" } as const;

const connection: ConnectionRow = { id: "c1", customerId: A, siteUrl: SITE, apiCredentialRefId: "api", webhookSecretRefId: "hook", createdAt: NOW };
const rule: RuleRow = { id: "rule-1", customerId: A, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: PRODUCT, repositoryId: REPO, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false, createdAt: NOW };
const delivery: DeliveryRow = { id: "d1", customerId: A, connectionId: "c1", deliveryId: "x", jiraIssueKey: "LMS-1", status: "completed", ruleId: "rule-1", proposalId: "p", jiraCommentId: "1", errorCode: null, correlationId: "corr", createdAt: NOW };

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = jiraIntakePermissions.actions.map((action) => `integraciones:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: codes });
}

function kit(options: { isForeign?: boolean; rules?: number; role?: string; isConflict?: boolean; isBindable?: boolean } = {}) {
  const pages: unknown[] = [];
  const owner = options.isForeign === true ? B : A;
  const conflict = (): Promise<never> => Promise.reject(Object.assign(new Error("dup"), { code: "P2002" }));
  const repository = {
    connections: (args: unknown) => Promise.resolve(pages.push(args) && { rows: [connection], total: 1 }),
    rules: (args: unknown) => Promise.resolve(pages.push(args) && { rows: [rule], total: 1 }),
    deliveries: (args: unknown) => Promise.resolve(pages.push(args) && { rows: [delivery], total: 1 }),
    findConnection: (id: string) => Promise.resolve(id === "c1" ? { ...connection, customerId: owner } : null),
    findRule: (id: string) => Promise.resolve(id === "rule-1" ? { ...rule, customerId: owner } : null),
    createConnection: (row: ConnectionRow) => (options.isConflict === true ? conflict() : Promise.resolve({ ...row, createdAt: NOW })),
    createRule: (row: RuleRow) => (options.isConflict === true ? conflict() : Promise.resolve({ ...row, createdAt: NOW })),
    deleteConnection: () => Promise.resolve(connection),
    deleteRule: () => Promise.resolve(rule),
    liveRuleCount: () => Promise.resolve(options.rules ?? 0),
  };
  const repositories = { requireActive: () => Promise.resolve({ customerId: A, productId: PRODUCT, repoRole: options.role ?? "mcp_server" }) };
  const bindings: unknown[] = [];
  const vault = {
    assertBoundUsable: (request: unknown, field: string) => {
      bindings.push([request, field]);
      return options.isBindable === false ? Promise.reject(new ValidationProblem([{ path: field, code: "custom", message: "integrations.validation.secretMismatch" }])) : Promise.resolve();
    },
  };
  const config = { get: (name: string) => ({ VAULT_BACKEND: "aws_ssm", AGENTLAB_ENV: "prod", NODE_ENV: "production" })[name] };
  const service = new JiraConfigService(repository as never, repositories as never, vault as never, { uuid: () => "new-id" } as never, { now: () => NOW.getTime() }, config as never);
  return { service, pages, bindings };
}

const CONNECTION_INPUT = { customerId: A, siteUrl: SITE, apiCredentialRefId: "a", webhookSecretRefId: "w" };
const RULE_INPUT = { customerId: A, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: PRODUCT, repositoryId: REPO, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false } as const;

describe("016 integrations configuration is tenant-scoped", () => {
  it("lists connections, rules and deliveries through the CASL where fragment plus filters", async () => {
    const run = kit();
    const scoped = await tenant([A]);
    expect((await run.service.connections(scoped, { ...PAGE, customerId: A })).items[0]).toMatchObject({ id: "c1", webhookPath: "/api/v1/integrations/jira/webhook/c1", createdAt: NOW.toISOString() });
    expect((await run.service.rules(scoped, { ...PAGE, jiraProjectKey: "LMS" })).items[0]).toMatchObject({ id: "rule-1", shouldAutoOpenDraftPr: false });
    expect((await run.service.deliveries(scoped, { ...PAGE, status: "completed" })).items[0]).toMatchObject({ id: "d1", status: "completed" });
    expect(JSON.stringify(run.pages)).toContain(A);
    expect(JSON.stringify(run.pages[1])).toContain("\"jiraProjectKey\":\"LMS\"");
    expect(JSON.stringify(run.pages[2])).toContain("\"status\":\"completed\"");
    await expect(run.service.deliveries(scoped, { ...PAGE, customerId: B })).rejects.toThrow(ForbiddenException);
  });

  it("creates a connection only with usable secrets of the same customer (credential bound to the site host, webhook secret inbound)", async () => {
    const run = kit();
    expect(await run.service.createConnection(await tenant([A]), CONNECTION_INPUT)).toMatchObject({ id: "new-id", customerId: A });
    expect(run.bindings).toEqual([
      [{ secretRefId: "a", customerId: A, providerType: "jira_api_token", url: SITE }, "apiCredentialRefId"],
      [{ secretRefId: "w", customerId: A, providerType: "jira_webhook_secret" }, "webhookSecretRefId"],
    ]);
    await expect(kit({ isBindable: false }).service.createConnection(await tenant([A]), CONNECTION_INPUT)).rejects.toThrow(ValidationProblem);
    await expect(kit({ isConflict: true }).service.createConnection(await tenant([A]), CONNECTION_INPUT)).rejects.toThrow(ConflictException);
    await expect(run.service.createConnection(await tenant([B]), CONNECTION_INPUT)).rejects.toThrow(ForbiddenException);
  });

  it("cross-tenant deletes are 404; a connection with live rules is 409", async () => {
    const scoped = await tenant([A]);
    expect(await kit().service.deleteConnection(scoped, "c1")).toMatchObject({ id: "c1" });
    expect(await kit().service.deleteRule(scoped, "rule-1")).toMatchObject({ id: "rule-1" });
    await expect(kit({ isForeign: true }).service.deleteConnection(scoped, "c1")).rejects.toThrow(NotFoundException);
    await expect(kit({ isForeign: true }).service.deleteRule(scoped, "rule-1")).rejects.toThrow(NotFoundException);
    await expect(kit().service.deleteConnection(scoped, "missing")).rejects.toThrow(NotFoundException);
    await expect(kit().service.deleteRule(scoped, "missing")).rejects.toThrow(NotFoundException);
    await expect(kit({ rules: 1 }).service.deleteConnection(scoped, "c1")).rejects.toThrow(ConflictException);
  });

  it("rules need a repository of the same customer and product whose role fits the mode", async () => {
    const scoped = await tenant([A]);
    expect(await kit().service.createRule(scoped, RULE_INPUT)).toMatchObject({ id: "new-id", defaultMode: "mcp_custom_tool" });
    await expect(kit({ role: "product_app" }).service.createRule(scoped, RULE_INPUT)).rejects.toThrow(ValidationProblem);
    await expect(kit().service.createRule(scoped, { ...RULE_INPUT, productId: B })).rejects.toThrow(ValidationProblem);
    await expect(kit({ isConflict: true }).service.createRule(scoped, RULE_INPUT)).rejects.toThrow(ConflictException);
    await expect(kit().service.createRule(await tenant([B]), RULE_INPUT)).rejects.toThrow(ForbiddenException);
  });

  it("vault status reports backend and environment only", () => {
    expect(kit().service.vaultStatus()).toEqual({ backend: "aws_ssm", environment: "prod", isProduction: true });
    const bare = new JiraConfigService({} as never, {} as never, {} as never, {} as never, {} as never, { get: () => undefined } as never);
    expect(bare.vaultStatus()).toEqual({ backend: "local_dev_encrypted", environment: "", isProduction: false });
  });

  it("controllers delegate every route", async () => {
    const echo = new Proxy({}, { get: (_t, name) => () => Promise.resolve(name) });
    const scoped = await tenant([A]);
    const connections = new JiraConnectionsController(echo as never);
    const rules = new JiraRulesController(echo as never);
    const status = new IntegrationsStatusController(echo as never);
    expect(await Promise.all([
      connections.list(scoped, PAGE),
      connections.create(scoped, CONNECTION_INPUT),
      connections.remove(scoped, { id: "c1" }),
      rules.list(scoped, PAGE),
      rules.create(scoped, RULE_INPUT),
      rules.remove(scoped, { id: "r1" }),
      status.deliveries(scoped, PAGE),
      Promise.resolve(status.vaultStatus()),
    ])).toEqual(["connections", "createConnection", "deleteConnection", "rules", "createRule", "deleteRule", "deliveries", "vaultStatus"]);
  });

  it("the system principal is limited to one customer and never global", () => {
    const system = systemTenantContext({ actorId: SYSTEM_ACTOR, customerId: A, permissions: [CREATE_PROPOSAL, "plataforma:global"], correlationId: null });
    expect(system).toMatchObject({ isGlobal: false, customerIds: [A], permissions: [CREATE_PROPOSAL] });
    expect(system.ability.can(CREATE_PROPOSAL, "ChangeProposal")).toBe(true);
  });
});

describe("016 jira-intake repository", () => {
  it("scopes reads to live rows of live customers and resolves duplicates with ON CONFLICT DO NOTHING", async () => {
    const calls: [string, unknown][] = [];
    const answerFor = (method: string, answer: unknown): unknown => {
      if (method === "count") return 1;
      return method.endsWith("Many") ? answer : null;
    };
    const delegate = (name: string, answer: unknown = null): unknown =>
      new Proxy({}, {
        get: (_t, method: string) => (args: unknown) => {
          calls.push([`${name}.${method}`, args]);
          return Promise.resolve(answerFor(method, answer));
        },
      });
    const prisma = {
      jiraConnection: delegate("connection", []),
      jiraRoutingRule: delegate("rule", []),
      jiraWebhookDelivery: delegate("delivery", { count: 1 }),
      $transaction: (work: Promise<unknown>[]) => Promise.all(work),
    };
    const repo = new JiraIntakeRepository(prisma as never);
    const page = { where: {}, skip: 0, take: 20, orderBy: { createdAt: "desc" as const } };
    await repo.connections(page);
    await repo.rules(page);
    await repo.findConnection("c1");
    await repo.findRule("r1");
    await repo.liveRuleCount(A);
    expect(await repo.matchRule(A, { projectKey: "LMS", labels: [] })).toBeNull();
    await repo.matchRule(A, { projectKey: "LMS", labels: ["agentlab"] });
    await repo.createConnection({ ...connection, createdById: "u1" });
    await repo.createRule(rule);
    await repo.deleteConnection("c1", { deletedAt: NOW, deletedBy: "u1" });
    await repo.deleteRule("r1", { deletedAt: NOW, deletedBy: "u1" });
    await repo.findDelivery("d1");
    expect((await repo.deliveries(page)).total).toBe(1);
    await repo.updateDelivery("d1", { errorCode: "x" });
    expect(await repo.insertDelivery({ id: "d1", customerId: A, connectionId: "c1", deliveryId: "x", jiraIssueKey: "LMS-1", status: "accepted", ruleId: null, correlationId: null })).toBe(true);
    expect(await repo.failStale(NOW, "interrupted", ["live"])).toBe(2);
    const text = JSON.stringify(calls);
    expect(text).toContain("\"skipDuplicates\":true");
    expect(text).toContain("\"customer\":{\"deletedAt\":null}");
    expect(text).toContain("\"notIn\":[\"live\"]");
    expect(text).toContain("\"orderBy\":[{\"createdAt\":\"asc\"},{\"id\":\"asc\"}]");
  });
});

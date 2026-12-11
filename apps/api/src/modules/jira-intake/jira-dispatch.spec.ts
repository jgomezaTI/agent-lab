import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import { FactorySlots } from "../mcp-factory/index.js";
import { JiraClientError, type JiraCommentRequest } from "./jira-client.token.js";
import { DELIVERY_SWEEP_INTERVAL_MS, JiraDispatchService, proposalErrorCode, STALE_DELIVERY_MS } from "./jira-dispatch.service.js";
import type { ConnectionRow, DeliveryRow, DeliveryUpdate, RuleRow } from "./jira-intake.repository.js";
import type { ParsedTicket } from "./jira-ticket.service.js";

const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const PROPOSAL = "55555555-5555-4555-8555-555555555555";
const PRODUCT = "66666666-6666-4666-8666-666666666666";
const REPO = "77777777-7777-4777-8777-777777777777";
const CREDENTIAL = ["bot@enaex.cl", ["jira", "unit", "canary"].join("-")].join(":");
const NOW = new Date("2026-12-11T12:00:00.000Z");
const ticket: ParsedTicket = { issueKey: "LMS-42", projectKey: "LMS", labels: ["agentlab"], prompt: "LMS-42: Listar cursos activos del LMS", toolName: undefined };
const connection: ConnectionRow = { id: "c1", customerId: CUSTOMER, siteUrl: "https://enaex.atlassian.net", apiCredentialRefId: "api", webhookSecretRefId: "hook", createdAt: NOW };
const rule: RuleRow = { id: "rule-1", customerId: CUSTOMER, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: PRODUCT, repositoryId: REPO, defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false, createdAt: NOW };

/** Real AuditService over a no-op repository: every row still passes the event-key and metadata policy. */
const AUDIT_POLICY = new AuditService({ insert: () => Promise.resolve(), insertDetached: () => Promise.resolve() } as never);

function delivery(overrides: Partial<DeliveryRow> = {}): DeliveryRow {
  return { id: "d1", customerId: CUSTOMER, connectionId: "c1", deliveryId: "x", jiraIssueKey: "LMS-42", status: "accepted", ruleId: "rule-1", proposalId: null, jiraCommentId: null, errorCode: null, correlationId: "corr", createdAt: NOW, ...overrides };
}

interface Options {
  row?: DeliveryRow | null;
  connection?: ConnectionRow | null;
  rule?: RuleRow | null;
  credential?: string | null;
  createFails?: Error;
  jiraFails?: Error;
}

function kit(options: Options = {}) {
  const updates: DeliveryUpdate[] = [];
  const audits: { eventKey: string; result: string; metadata: Record<string, string> }[] = [];
  const created: { tenant: { actorId: string; customerIds: readonly string[]; permissions: readonly string[]; isGlobal: boolean }; input: Record<string, unknown> }[] = [];
  const comments: JiraCommentRequest[] = [];
  const sweeps: unknown[][] = [];
  const repository = {
    findDelivery: () => Promise.resolve(options.row === undefined ? delivery() : options.row),
    findConnection: () => Promise.resolve(options.connection === undefined ? connection : options.connection),
    findRule: () => Promise.resolve(options.rule === undefined ? rule : options.rule),
    updateDelivery: (_id: string, change: DeliveryUpdate) => Promise.resolve(updates.push(change)),
    failStale: (...args: unknown[]) => Promise.resolve(sweeps.push(args)),
  };
  const factory = {
    create: (tenant: (typeof created)[number]["tenant"], input: Record<string, unknown>) => {
      created.push({ tenant, input });
      return options.createFails === undefined ? Promise.resolve({ id: PROPOSAL, status: "queued", mode: input["mode"], repositoryId: REPO, riskTier: "read_only" }) : Promise.reject(options.createFails);
    },
  };
  const vault = { revealBound: () => Promise.resolve(options.credential === undefined ? CREDENTIAL : options.credential) };
  const audit = { record: (row: (typeof audits)[number]) => AUDIT_POLICY.record(row as never).then(() => audits.push(row)) };
  const jira = {
    addComment: (request: JiraCommentRequest) => {
      comments.push(request);
      return options.jiraFails === undefined ? Promise.resolve("10042") : Promise.reject(options.jiraFails);
    },
  };
  const config = { get: () => "https://agentlab.mas.cl/" };
  const clock = { now: () => NOW.getTime() };
  const service = new JiraDispatchService(repository as never, factory as never, vault as never, audit as never, jira, new FactorySlots(1, 0), config as never, clock);
  return { service, updates, audits, created, comments, sweeps };
}

const event = { deliveryRowId: "d1", ticket };

describe("016/AC-02 dispatch creates one proposal as system:jira-intake and posts exactly one comment", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("AC-02 mapped delivery: read_only proposal with a single-customer principal, one ADF comment with the proposal and approval links", async () => {
    // covers: AC-02
    const run = kit();
    await run.service.handle(event);
    expect(run.created).toHaveLength(1);
    expect(run.created[0]?.tenant).toMatchObject({ actorId: "system:jira-intake", customerIds: [CUSTOMER], permissions: ["mcp_factory:crear"], isGlobal: false });
    expect(run.created[0]?.input).toEqual({ customerId: CUSTOMER, productId: PRODUCT, repositoryId: REPO, mode: "mcp_custom_tool", riskTier: "read_only", prompt: ticket.prompt, toolName: "jira_lms_42" });
    expect(run.comments).toHaveLength(1);
    const comment = JSON.stringify(run.comments[0]?.body);
    expect(comment).toContain("Propuesta generada por AgentLab (rama feature desde master → PR a testing)");
    expect(comment).toContain(`https://agentlab.mas.cl/mcp-factory?proposalId=${PROPOSAL}`);
    expect(comment).toContain("https://agentlab.mas.cl/approvals");
    expect(comment).not.toContain(ticket.prompt);
    // covers: FR-004 (status, mode, repository and correlation id come from the proposal and the delivery)
    for (const [label, value] of [["Estado:", "queued"], ["Modo:", "mcp_custom_tool"], ["Nivel de riesgo:", "read_only"], ["Repositorio:", REPO], ["Correlación:", "corr"]] as const) {
      expect(comment).toContain(`{"type":"text","text":"${label} "},{"type":"text","text":"${value}","marks":[{"type":"code"}]}`);
    }
    expect(run.comments[0]).toMatchObject({ siteUrl: connection.siteUrl, credential: CREDENTIAL, issueKey: "LMS-42" });
    expect(run.updates).toEqual([{ status: "completed", proposalId: PROPOSAL }, { jiraCommentId: "10042" }]);
    expect(run.audits.map((row) => [row.eventKey, row.result])).toEqual([["mcp_factory.proposal_created", "success"], ["jira_intake.comment_posted", "success"]]);
  });

  it("AC-02 unmapped delivery: no proposal, the es-CL 'sin regla' comment", async () => {
    // covers: AC-02
    const run = kit({ row: delivery({ status: "unmapped", ruleId: null }) });
    await run.service.handle(event);
    expect(run.created).toEqual([]);
    expect(JSON.stringify(run.comments[0]?.body)).toContain("AgentLab no encontró una regla de enrutamiento para este ticket");
    expect(run.updates).toEqual([{ jiraCommentId: "10042" }]);
  });

  it.each([
    ["the rule was deleted", { rule: null }, "rule_unavailable"],
    ["the rule moved to another customer", { rule: { ...rule, customerId: "other" } }, "rule_unavailable"],
    ["the factory rejects the input", { rule: { ...rule, defaultMode: "product_repo_change" } }, "proposal_rejected"],
    ["the factory refuses the proposal", { createFails: new ConflictException() }, "proposal_exists"],
  ] as const)("failure when %s: delivery failed with a code, dispatch_failed audited, one failure comment", async (_label, options, errorCode) => {
    const run = kit({ ...options, ...(errorCode === "proposal_rejected" ? { createFails: new ValidationProblem([]) } : {}) });
    await run.service.handle(event);
    expect(run.updates[0]).toEqual({ status: "failed", errorCode });
    expect(run.audits[0]).toMatchObject({ eventKey: "jira_intake.dispatch_failed", result: "failure", metadata: { errorCode } });
    expect(run.comments).toHaveLength(1);
    expect(JSON.stringify(run.comments[0]?.body)).toContain(errorCode);
  });

  it("an invalid toolName from the ticket fails as invalid_ticket without calling the factory", async () => {
    const run = kit();
    await run.service.handle({ deliveryRowId: "d1", ticket: { ...ticket, toolName: "Not A Tool" } });
    expect(run.created).toEqual([]);
    expect(run.updates[0]).toEqual({ status: "failed", errorCode: "invalid_ticket" });
  });

  it("skips deliveries already commented, already failed or gone; fails when the connection is gone", async () => {
    for (const row of [null, delivery({ jiraCommentId: "1" }), delivery({ errorCode: "interrupted" })]) {
      const run = kit({ row });
      await run.service.handle(event);
      expect([run.updates, run.comments]).toEqual([[], []]);
    }
    const orphan = kit({ connection: null });
    await orphan.service.handle(event);
    expect(orphan.updates).toEqual([{ status: "failed", errorCode: "connection_unavailable" }]);
    expect(orphan.comments).toEqual([]);
  });

  it("Jira failures and a missing credential are recorded as comment_posted failure with a stable code (never the credential)", async () => {
    const rejected = kit({ jiraFails: new JiraClientError("jira_rejected") });
    await rejected.service.handle(event);
    expect(rejected.updates).toEqual([{ status: "completed", proposalId: PROPOSAL }, { errorCode: "jira_rejected" }]);
    expect(rejected.audits.at(-1)).toMatchObject({ eventKey: "jira_intake.comment_posted", result: "failure", metadata: { errorCode: "jira_rejected" } });
    const crashed = kit({ jiraFails: new Error("socket hang up") });
    await crashed.service.handle(event);
    expect(crashed.updates.at(-1)).toEqual({ errorCode: "jira_unreachable" });
    const noCredential = kit({ credential: null });
    await noCredential.service.handle(event);
    expect(noCredential.comments).toEqual([]);
    expect(noCredential.updates.at(-1)).toEqual({ errorCode: "credential_unavailable" });
    const failedTwice = kit({ rule: null, jiraFails: new JiraClientError("jira_timeout") });
    await failedTwice.service.handle(event);
    expect(failedTwice.updates).toEqual([{ status: "failed", errorCode: "rule_unavailable" }]);
    expect(JSON.stringify([rejected.audits, crashed.audits, noCredential.audits])).not.toContain(CREDENTIAL);
  });

  it("maps proposal exceptions to stable codes", () => {
    expect([new ConflictException(), new ValidationProblem([]), new NotFoundException(), new ForbiddenException(), new Error("x")].map(proposalErrorCode)).toEqual([
      "proposal_exists",
      "proposal_rejected",
      "repository_unavailable",
      "forbidden",
      "internal_error",
    ]);
  });

  it("a full dispatch queue fails the delivery as queue_full; a crash fails it as internal_error", async () => {
    const run = kit();
    const slots = new FactorySlots(1, 0);
    const blocked = slots.run(() => new Promise<void>(() => undefined));
    Object.assign(run.service, { slots });
    await run.service.handle(event);
    expect(run.updates).toEqual([{ status: "failed", errorCode: "queue_full" }, { jiraCommentId: "10042" }]);
    expect(JSON.stringify(run.comments[0]?.body)).toContain("Código: queue_full");
    expect(blocked).toBeInstanceOf(Promise);
    const crash = kit();
    Object.assign(crash.service, { slots: { run: () => Promise.reject(new Error("boom")) } });
    await crash.service.handle(event);
    expect(crash.updates).toEqual([{ status: "failed", errorCode: "internal_error" }, { jiraCommentId: "10042" }]);
    const orphan = kit({ connection: null });
    Object.assign(orphan.service, { slots: { run: () => Promise.reject(new Error("boom")) } });
    await orphan.service.handle(event);
    expect([orphan.updates, orphan.comments]).toEqual([[{ status: "failed", errorCode: "internal_error" }], []]);
    const commented = kit({ row: delivery({ jiraCommentId: "1" }) });
    Object.assign(commented.service, { slots: { run: () => Promise.reject(new Error("boom")) } });
    await commented.service.handle(event);
    expect(commented.updates).toEqual([]);
  });

  it("sweeps stale deliveries at boot and on an unref'd interval, skipping live ones, and clears the timer on destroy", async () => {
    vi.useFakeTimers({ now: NOW });
    const run = kit();
    run.service.onApplicationBootstrap();
    await vi.advanceTimersByTimeAsync(0);
    expect(run.sweeps[0]).toEqual([new Date(NOW.getTime() - STALE_DELIVERY_MS), "interrupted", []]);
    await vi.advanceTimersByTimeAsync(DELIVERY_SWEEP_INTERVAL_MS);
    expect(run.sweeps).toHaveLength(2);
    Object.assign(run.service, { repository: { failStale: () => Promise.reject(new Error("db down")) } });
    await vi.advanceTimersByTimeAsync(DELIVERY_SWEEP_INTERVAL_MS);
    run.service.onModuleDestroy();
    run.service.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("boots even when the first sweep fails (logged, not thrown)", async () => {
    vi.useFakeTimers({ now: NOW });
    const run = kit();
    Object.assign(run.service, { repository: { failStale: () => Promise.reject(new Error("relation does not exist")) } });
    expect(() => {
      run.service.onApplicationBootstrap();
    }).not.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    run.service.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});

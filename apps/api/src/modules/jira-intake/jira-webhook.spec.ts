import { UnauthorizedException } from "@nestjs/common";
import { ThrottlerException } from "@nestjs/throttler";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import { ackHttpStatus, JIRA_DELIVERY_ACCEPTED, JIRA_WEBHOOK_LIMITS, JiraIntakeService, type WebhookRequest } from "./jira-intake.service.js";
import type { ConnectionRow, DeliveryWrite, RuleRow } from "./jira-intake.repository.js";
import { JiraWebhookController } from "./jira-webhook.controller.js";
import { ipFingerprint, webhookSecretMatches } from "./webhook-secret.guard.js";

const CONNECTION = "33333333-3333-4333-8333-333333333333";
const CUSTOMER = "11111111-1111-4111-8111-111111111111";
const DELIVERY = "rule-77:exec-1";
const IP = "203.0.113.9";
const SECRET = ["whsec", "unit", "canary", "a1b2"].join("-");
const NOW = new Date("2026-12-11T12:00:00.000Z");

const connection: ConnectionRow = { id: CONNECTION, customerId: CUSTOMER, siteUrl: "https://enaex.atlassian.net", apiCredentialRefId: "api", webhookSecretRefId: "hook", createdAt: NOW };
const rule: RuleRow = {
  id: "rule-1",
  customerId: CUSTOMER,
  jiraProjectKey: "LMS",
  triggerLabel: "agentlab",
  productId: "p1",
  repositoryId: "r1",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
  createdAt: NOW,
};

/** Real AuditService over a no-op repository: every row still passes the event-key and metadata policy. */
const AUDIT_POLICY = new AuditService({ insert: () => Promise.resolve(), insertDetached: () => Promise.resolve() } as never);

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    deliveryId: DELIVERY,
    issue: { key: "LMS-42", fields: { project: { key: "LMS" }, labels: ["agentlab"], summary: "Listar cursos", description: "Necesitamos listar cursos activos" } },
    ...overrides,
  };
}

interface Kit {
  service: JiraIntakeService;
  inserted: DeliveryWrite[];
  audits: { eventKey: string; customerId?: string | null; metadata?: Record<string, string> }[];
  detached: { eventKey: string; customerId?: string | null; metadata?: Record<string, string> }[];
  emitted: unknown[];
  revealed: unknown[];
  hits: Map<string, number>;
}

interface KitOptions {
  found?: ConnectionRow | null;
  expected?: string | null;
  matched?: RuleRow | null;
  /** Milliseconds the fake clock moves per read; 0 freezes it, so a 401 waits for the full floor. */
  clockStep?: number;
}

function kit(options: KitOptions = {}): Kit {
  const inserted: DeliveryWrite[] = [];
  const audits: Kit["audits"] = [];
  const detached: Kit["detached"] = [];
  const emitted: unknown[] = [];
  const revealed: unknown[] = [];
  const keys = new Set<string>();
  const found = options.found === undefined ? connection : options.found;
  const repository = {
    findConnection: (id: string) => Promise.resolve(id === CONNECTION ? found : null),
    matchRule: () => Promise.resolve(options.matched === undefined ? rule : options.matched),
    insertDelivery: (row: DeliveryWrite) => {
      const key = `${row.customerId}|${row.jiraIssueKey}|${row.deliveryId}`;
      if (keys.has(key)) return Promise.resolve(false);
      keys.add(key);
      inserted.push(row);
      return Promise.resolve(true);
    },
  };
  const vault = {
    revealBound: (request: unknown) => {
      revealed.push(request);
      return Promise.resolve(options.expected === undefined ? SECRET : options.expected);
    },
  };
  const audit = {
    record: (row: Kit["audits"][number]) => AUDIT_POLICY.record(row as never).then(() => audits.push(row)),
    recordDetached: (row: Kit["detached"][number]) => AUDIT_POLICY.recordDetached(row as never).then(() => detached.push(row)),
  };
  const unitOfWork = { run: <T>(work: () => Promise<T>) => work() };
  let next = 0;
  const ids = { uuid: () => `delivery-${String((next += 1))}` };
  const events = { emit: (name: string, event: unknown) => emitted.push([name, event]) };
  const hits = new Map<string, number>();
  const limiter = {
    isAllowed: (key: string, window: { limit: number }) => {
      const count = (hits.get(key) ?? 0) + 1;
      hits.set(key, count);
      return Promise.resolve(count <= window.limit);
    },
  };
  let now = NOW.getTime();
  const clock = { now: () => (now += options.clockStep ?? JIRA_WEBHOOK_LIMITS.rejectionFloorMs * 4) };
  const service = new JiraIntakeService(repository as never, vault as never, audit as never, unitOfWork as never, ids as never, events as never, limiter as never, clock);
  return { service, inserted, audits, detached, emitted, revealed, hits };
}

function request(overrides: Partial<WebhookRequest> = {}): WebhookRequest {
  return { connectionId: CONNECTION, secret: SECRET, body: payload(), ip: IP, correlationId: "corr-1", ...overrides };
}

describe("016/AC-01 webhook authentication is constant-time and tenant-scoped", () => {
  it("AC-01 compares SHA-256 digests: only the exact secret of a known connection passes", () => {
    // covers: AC-01
    expect(webhookSecretMatches(SECRET, SECRET)).toBe(true);
    for (const candidate of [undefined, "", `${SECRET}x`, SECRET.slice(1), SECRET.toUpperCase()]) expect(webhookSecretMatches(candidate, SECRET)).toBe(false);
    expect(webhookSecretMatches(SECRET, null)).toBe(false);
    expect(webhookSecretMatches("agentlab-webhook-secret-placeholder", null)).toBe(false);
    expect(webhookSecretMatches("", "")).toBe(false);
    expect(ipFingerprint(IP)).toMatch(/^[0-9a-f]{16}$/);
    expect(ipFingerprint(undefined)).toBe(ipFingerprint(""));
  });

  it.each([
    ["missing header", { secret: undefined }, {}, "missing_secret"],
    ["wrong secret", { secret: "nope" }, {}, "invalid_secret"],
    ["unknown connection", { connectionId: "44444444-4444-4444-8444-444444444444" }, {}, "unknown_connection"],
    ["malformed connection id", { connectionId: "../../etc" }, {}, "unknown_connection"],
    ["deleted connection or customer", {}, { found: null }, "unknown_connection"],
    ["revoked or foreign webhook secret", {}, { expected: null }, "secret_unavailable"],
  ] as const)("AC-01 %s: identical 401, a detached webhook_rejected row, no delivery and no event", async (...[, overrides, options, reason]) => {
    // covers: AC-01
    const run = kit(options);
    const error = await run.service.receive(request(overrides)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnauthorizedException);
    expect((error as UnauthorizedException).getResponse()).toEqual({ reason: "webhook_unauthorized" });
    expect(run.detached).toHaveLength(1);
    expect(run.detached[0]).toMatchObject({ eventKey: "jira_intake.webhook_rejected", metadata: { reason, ipFingerprint: ipFingerprint(IP) } });
    expect(JSON.stringify(run.detached)).not.toContain(SECRET);
    expect([run.inserted, run.emitted, run.audits]).toEqual([[], [], []]);
  });

  it("AC-01 only the connection's own webhook secret is read (no scan across tenants)", async () => {
    // covers: AC-01
    const run = kit();
    await run.service.receive(request());
    expect(run.revealed).toEqual([{ secretRefId: "hook", customerId: CUSTOMER, providerType: "jira_webhook_secret" }]);
  });

  it("AC-01 an authenticated but invalid payload is a 422 attributed to the connection's tenant", async () => {
    // covers: AC-01
    const run = kit();
    await expect(run.service.receive(request({ body: payload({ deliveryId: "bad id with spaces" }) }))).rejects.toThrow(ValidationProblem);
    await expect(run.service.receive(request({ body: payload({ tenant: "otro" }) }))).rejects.toThrow(ValidationProblem);
    const mismatch = payload({ issue: { key: "HR-1", fields: { project: { key: "LMS" } } } });
    await expect(run.service.receive(request({ body: mismatch }))).rejects.toThrow(ValidationProblem);
    expect(run.detached.map((row) => [row.metadata?.["reason"], row.customerId])).toEqual(Array.from({ length: 3 }, () => ["invalid_payload", CUSTOMER]));
    expect(run.inserted).toEqual([]);
  });
});

describe("016 M6 the public webhook has its own bounds before any lookup", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("AC-01 past the per-connection bound the answer is 429 before the connection, the vault or the audit are touched", async () => {
    // covers: AC-01
    const run = kit();
    run.hits.set(`jira-webhook:connection:${CONNECTION}`, JIRA_WEBHOOK_LIMITS.perConnection);
    await expect(run.service.receive(request())).rejects.toBeInstanceOf(ThrottlerException);
    expect([run.revealed, run.detached, run.inserted]).toEqual([[], [], []]);
  });

  it("AC-01 past the per-caller bound every connection id (malformed ones share one bucket) is a 429", async () => {
    // covers: AC-01
    const run = kit();
    run.hits.set(`jira-webhook:caller:${ipFingerprint(IP)}`, JIRA_WEBHOOK_LIMITS.perCaller);
    await expect(run.service.receive(request({ connectionId: "../../etc" }))).rejects.toBeInstanceOf(ThrottlerException);
    expect(run.hits.get("jira-webhook:connection:malformed")).toBe(1);
    expect(run.revealed).toEqual([]);
  });

  it("AC-01 rejection rows are sampled per caller: past the budget the 401 stays, without another audit row", async () => {
    // covers: AC-01
    const run = kit();
    run.hits.set(`jira-webhook:rejected:${ipFingerprint(IP)}`, JIRA_WEBHOOK_LIMITS.auditedRejectionsPerCaller - 1);
    for (let attempt = 0; attempt < 3; attempt += 1) await expect(run.service.receive(request({ secret: "nope" }))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(run.detached).toHaveLength(1);
  });

  it("AC-01 a 401 is held to the latency floor, so an unknown connection answers no faster than a known one", async () => {
    // covers: AC-01
    vi.useFakeTimers();
    const run = kit({ clockStep: 0 });
    let isSettled = false;
    const pending = run.service.receive(request({ connectionId: "44444444-4444-4444-8444-444444444444" })).catch((caught: unknown) => {
      isSettled = true;
      return caught;
    });
    await vi.advanceTimersByTimeAsync(JIRA_WEBHOOK_LIMITS.rejectionFloorMs - 1);
    expect(isSettled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toBeInstanceOf(UnauthorizedException);
  });
});

describe("016/AC-02 webhook intake is idempotent per (customer, issue, delivery)", () => {
  it("AC-02 first call is accepted (202) and emitted once; the same delivery again is a duplicate (200) with no row or event", async () => {
    // covers: AC-02
    const run = kit();
    const first = await run.service.receive(request());
    const again = await run.service.receive(request());
    expect(first).toEqual({ deliveryId: DELIVERY, status: "accepted" });
    expect(again).toEqual({ deliveryId: DELIVERY, status: "duplicate" });
    expect([ackHttpStatus(first), ackHttpStatus(again)]).toEqual([202, 200]);
    expect(run.inserted).toEqual([
      { id: "delivery-1", customerId: CUSTOMER, connectionId: CONNECTION, deliveryId: DELIVERY, jiraIssueKey: "LMS-42", status: "accepted", ruleId: "rule-1", correlationId: "corr-1" },
    ]);
    expect(run.emitted).toHaveLength(1);
    expect(run.emitted[0]).toEqual([JIRA_DELIVERY_ACCEPTED, { deliveryRowId: "delivery-1", ticket: expect.objectContaining({ issueKey: "LMS-42", labels: ["agentlab"] }) as unknown }]);
    expect(run.audits).toEqual([expect.objectContaining({ eventKey: "jira_intake.webhook_accepted", customerId: CUSTOMER, metadata: { jiraIssueKey: "LMS-42", deliveryId: DELIVERY, status: "accepted" } })]);
  });

  it("AC-02 a ticket without a matching rule is still a 202, stored as unmapped", async () => {
    // covers: AC-02
    const run = kit({ matched: null });
    expect(await run.service.receive(request())).toEqual({ deliveryId: DELIVERY, status: "accepted" });
    expect(run.inserted[0]).toMatchObject({ status: "unmapped", ruleId: null });
  });

  it("the controller reads the path, header, ip and request id and sets 202/200", async () => {
    const calls: WebhookRequest[] = [];
    const statuses: number[] = [];
    const answers = [{ deliveryId: "d", status: "accepted" }, { deliveryId: "d", status: "duplicate" }];
    const intake = { receive: (input: WebhookRequest) => Promise.resolve(calls.push(input) && answers[calls.length - 1]) };
    const controller = new JiraWebhookController(intake as never);
    const response = { status: (code: number) => statuses.push(code) };
    const http = { params: { connectionId: CONNECTION }, body: { a: 1 }, headers: { "x-agentlab-webhook-secret": SECRET }, ip: "198.51.100.1", id: "req-1" };
    await controller.receive(http as never, response as never);
    await controller.receive({ ...http, params: {}, headers: { "x-agentlab-webhook-secret": [SECRET, SECRET] }, id: 7 } as never, response as never);
    expect(calls[0]).toEqual({ connectionId: CONNECTION, body: { a: 1 }, secret: SECRET, ip: "198.51.100.1", correlationId: "req-1" });
    expect(calls[1]).toMatchObject({ connectionId: "", secret: undefined, correlationId: null });
    expect(statuses).toEqual([202, 200]);
  });
});

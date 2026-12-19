import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { KNOWLEDGE_COMPLIANCE_CHECKS } from "@agentlab/contracts/knowledge-mcp";
import { describe, expect, it } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { knowledgeMcpPermissions } from "./knowledge-mcp.permissions.js";
import type { KnowledgeServerRow, KnowledgeServerWrite, ProbeSnapshot } from "./knowledge-mcp.repository.js";
import { KnowledgeMcpService } from "./knowledge-mcp.service.js";
import type { KnowledgeProbeOutcome, KnowledgeProbeTarget } from "./knowledge-probe.token.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const SECRET = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const HASH = "a".repeat(64);
const TOKEN = "service-test-token-0123456789abcdef0123";
const PAGE = { page: 1, pageSize: 20, sort: "createdAt", order: "desc" } as const;
const INPUT = { customerId: A, clientId: "sgdhabitat", baseUrl: "http://knowledge-mcp-sgdhabitat:8080", bearerSecretRefId: SECRET };
const ALL_PASS = KNOWLEDGE_COMPLIANCE_CHECKS.map((check) => ({ check, isPassing: true }));
const COMPLIANT: KnowledgeProbeOutcome = { checks: ALL_PASS, toolNames: ["knowledge_manual_search"], corpus: { corpusVersionHash: HASH, documentCount: 6, quarantinedCount: 4 }, errorCode: null };

const stored: KnowledgeServerRow = {
  ...INPUT,
  id: "srv-1",
  status: "compliant",
  lastSyncStatus: "ok",
  lastErrorCode: null,
  corpusVersionHash: HASH,
  documentCount: 6,
  quarantinedCount: 4,
  toolNames: ["knowledge_manual_search"],
  checks: ALL_PASS,
  lastSyncedAt: NOW,
  createdAt: NOW,
};

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = knowledgeMcpPermissions.actions.map((action) => `servidores_mcp:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: codes });
}

interface KitOptions {
  allowed?: string;
  token?: string | null;
  outcome?: KnowledgeProbeOutcome;
  isConflict?: boolean;
  isForeign?: boolean;
  checks?: unknown;
}

function kit(options: KitOptions = {}) {
  const pages: unknown[] = [];
  const probes: KnowledgeProbeTarget[] = [];
  const updates: ProbeSnapshot[] = [];
  const created: KnowledgeServerWrite[] = [];
  const row = { ...stored, customerId: options.isForeign === true ? B : A, checks: options.checks ?? ALL_PASS };
  const repository = {
    list: (args: unknown) => Promise.resolve(pages.push(args) && { rows: [row], total: 1 }),
    find: (id: string) => Promise.resolve(id === "srv-1" ? row : null),
    create: (write: KnowledgeServerWrite) => {
      created.push(write);
      return options.isConflict === true ? Promise.reject(Object.assign(new Error("dup"), { code: "P2002" })) : Promise.resolve({ ...stored, ...write, createdAt: NOW });
    },
    update: (_id: string, snapshot: ProbeSnapshot) => Promise.resolve(updates.push(snapshot) && { ...row, ...snapshot }),
  };
  const vault = { assertBoundUsable: () => Promise.resolve(), revealBound: () => Promise.resolve(options.token === undefined ? TOKEN : options.token) };
  const config = { get: (name: string) => (name === "KNOWLEDGE_MCP_ALLOWED_HOSTS" ? options.allowed ?? "knowledge-mcp-sgdhabitat:8080" : undefined) };
  const probe = {
    probe: (target: KnowledgeProbeTarget): Promise<KnowledgeProbeOutcome> => {
      probes.push(target);
      return Promise.resolve(options.outcome ?? COMPLIANT);
    },
  };
  const service = new KnowledgeMcpService(repository as never, vault as never, { uuid: () => "srv-new" } as never, { now: () => NOW.getTime() }, config as never, probe);
  return { service, pages, probes, updates, created };
}

describe("017 knowledge MCP registry (control plane)", () => {
  it("017/AC-06 registers a compliant server with the probe summary and the vault-held bearer", async () => {
    // covers: AC-06
    const run = kit();
    const view = await run.service.register(await tenant([A]), INPUT);
    expect(view).toMatchObject({ id: "srv-new", status: "compliant", lastSyncStatus: "ok", corpusVersionHash: HASH, documentCount: 6, quarantinedCount: 4 });
    expect(run.probes).toEqual([{ baseUrl: INPUT.baseUrl, clientId: "sgdhabitat", token: TOKEN }]);
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(JSON.stringify(run.created)).not.toContain(TOKEN);
  });

  it("017/AC-06 refuses a non-compliant server, a host outside the allowlist and an unusable secret (422, nothing stored)", async () => {
    // covers: AC-06
    const failing = { ...COMPLIANT, checks: ALL_PASS.map((result) => (result.check === "bearer_required" ? { ...result, isPassing: false } : result)) };
    const scoped = await tenant([A]);
    await expect(kit({ outcome: failing }).service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
    const denied = kit({ allowed: "" });
    await expect(denied.service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
    expect(denied.probes).toEqual([]);
    await expect(kit({ token: null }).service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
    await expect(kit({ isConflict: true }).service.register(scoped, INPUT)).rejects.toThrow(ConflictException);
    await expect(kit().service.register(await tenant([B]), INPUT)).rejects.toThrow(ForbiddenException);
  });

  it("trims allowlist entries, requires exact host:port or origin, and rejects bare hostnames", async () => {
    const scoped = await tenant([A]);
    await expect(kit({ allowed: " knowledge-mcp-sgdhabitat:8080 , other:9090 " }).service.register(scoped, INPUT)).resolves.toMatchObject({ status: "compliant" });
    await expect(kit({ allowed: "http://knowledge-mcp-sgdhabitat:8080" }).service.register(scoped, INPUT)).resolves.toMatchObject({ status: "compliant" });
    await expect(kit({ allowed: "https://knowledge-mcp-sgdhabitat:8080" }).service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
    await expect(kit({ allowed: "knowledge-mcp-sgdhabitat" }).service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
    await expect(kit({ allowed: "knowledge-mcp-sgdhabitat:9090,other:8080" }).service.register(scoped, INPUT)).rejects.toThrow(ValidationProblem);
  });

  it("lists through the tenant where fragment and refuses a foreign customer filter", async () => {
    const run = kit({ checks: "corrupted" });
    const scoped = await tenant([A]);
    const page = await run.service.list(scoped, { ...PAGE, customerId: A });
    expect(page.items[0]).toMatchObject({ id: "srv-1", checks: [], lastSyncedAt: NOW.toISOString() });
    expect(JSON.stringify(run.pages)).toContain(A);
    await expect(run.service.list(scoped, { ...PAGE, customerId: B })).rejects.toThrow(ForbiddenException);
    expect((await run.service.list(scoped, PAGE)).total).toBe(1);
  });

  it("017/AC-06 sync stores a failed probe as non_compliant with its error code and keeps compliance when it passes", async () => {
    // covers: AC-06
    const scoped = await tenant([A]);
    const down = kit({ outcome: { checks: ALL_PASS.map((result) => ({ ...result, isPassing: false })), toolNames: [], corpus: null, errorCode: "timeout" } });
    expect(await down.service.sync(scoped, "srv-1")).toMatchObject({ status: "non_compliant", lastSyncStatus: "failed", lastErrorCode: "timeout", documentCount: 0 });
    const broken = kit({ outcome: { ...COMPLIANT, checks: ALL_PASS.map((result, index) => ({ ...result, isPassing: index > 0 })) } });
    expect(await broken.service.sync(scoped, "srv-1")).toMatchObject({ lastErrorCode: "contract_failed" });
    expect(await kit().service.sync(scoped, "srv-1")).toMatchObject({ status: "compliant", lastSyncStatus: "ok", lastErrorCode: null });
  });

  it("sync fails closed without calling the server when the host left the allowlist or the secret is gone", async () => {
    const scoped = await tenant([A]);
    const denied = kit({ allowed: "" });
    expect(await denied.service.sync(scoped, "srv-1")).toMatchObject({ lastSyncStatus: "failed", lastErrorCode: "host_not_allowed", corpusVersionHash: HASH });
    expect(denied.probes).toEqual([]);
    const revoked = kit({ token: null });
    expect(await revoked.service.sync(scoped, "srv-1")).toMatchObject({ lastErrorCode: "secret_unavailable" });
    expect(revoked.probes).toEqual([]);
    await expect(kit().service.sync(scoped, "missing")).rejects.toThrow(NotFoundException);
    await expect(kit({ isForeign: true }).service.sync(scoped, "srv-1")).rejects.toThrow(NotFoundException);
  });
});

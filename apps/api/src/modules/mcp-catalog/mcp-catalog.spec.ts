import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { canTransition, isValidToolName } from "@agentlab/contracts/catalog";
import { describe, expect, it } from "vitest";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { McpCatalogController } from "./mcp-catalog.controller.js";
import { mcpCatalogPermissions } from "./mcp-catalog.permissions.js";
import { McpCatalogRepository, type ToolRow, type ToolWrite } from "./mcp-catalog.repository.js";
import { McpCatalogService, toToolView } from "./mcp-catalog.service.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
const R = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-12-10T12:00:00Z");
/** Fake marker for a tool whose repository, product or customer was soft-deleted. */
const ORPHAN_REPO = "88888888-8888-4888-8888-888888888888";
const ids = { uuid: () => "77777777-7777-4777-8777-777777777777", bytes: () => Buffer.alloc(0) };

function tenant(customerIds: string[]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = mcpCatalogPermissions.actions.map((action) => `herramientas_mcp:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: "u1", scopes: codes });
}

function tool(overrides: Partial<ToolRow> = {}): ToolRow {
  return {
    id: "t1",
    customerId: A,
    productId: P,
    repositoryId: R,
    toolName: "moodle_users_list",
    category: "core",
    riskTier: "read_only",
    lifecycleStatus: "draft",
    templateVersion: null,
    sourceFilePath: "tools/core/users.ts",
    contractComplianceJson: { usesGoldenWrapper: true },
    isCompliant: false,
    prUrl: null,
    featureBranch: null,
    approvedById: null,
    createdAt: NOW,
    ...overrides,
  };
}

function service(rows: Record<string, ToolRow>, repoCustomer = A): { catalog: McpCatalogService; writes: string[] } {
  const writes: string[] = [];
  const repo = {
    page: () => Promise.resolve({ rows: Object.values(rows), total: Object.keys(rows).length }),
    findById: (id: string) => Promise.resolve(rows[id] ?? null),
    findLive: (id: string) => Promise.resolve(rows[id]?.repositoryId === ORPHAN_REPO ? null : (rows[id] ?? null)),
    listActive: () => Promise.resolve(Object.values(rows)),
    create: (write: ToolWrite) => {
      writes.push(`create:${write.toolName}`);
      return Promise.resolve(tool({ toolName: write.toolName, isCompliant: write.isCompliant }));
    },
    refresh: (id: string) => {
      writes.push(`refresh:${id}`);
      return Promise.resolve(rows[id] ?? tool());
    },
    setStatus: (_id: string, change: { lifecycleStatus: string; approvedById?: string; prUrl?: string; featureBranch?: string }) => {
      writes.push(`status:${change.lifecycleStatus}`);
      return Promise.resolve(
        tool({ lifecycleStatus: change.lifecycleStatus, approvedById: change.approvedById ?? null, prUrl: change.prUrl ?? null, featureBranch: change.featureBranch ?? null }),
      );
    },
  } as unknown as McpCatalogRepository;
  const repositories = { requireActive: () => Promise.resolve({ id: R, customerId: repoCustomer, productId: P }) };
  return { catalog: new McpCatalogService(repo, repositories as never, ids), writes };
}

describe("AC-05 MCP tool catalog", () => {
  it("AC-05 validates MAS tool names and lifecycle transitions", () => {
    expect(isValidToolName("moodle_users_list")).toBe(true);
    expect(isValidToolName("BadTool")).toBe(false);
    expect(canTransition("draft", "pr_open")).toBe(true);
    expect(canTransition("draft", "production")).toBe(false);
  });

  it("AC-05 maps compliance JSON to a complete flag set", () => {
    const view = toToolView(tool({ contractComplianceJson: null, isCompliant: true }));
    expect(view.contractCompliance).toMatchObject({ usesGoldenWrapper: false, sastClean: false, isCompliant: true });
  });

  it("AC-05 lists with filters and blocks foreign customer filters (AC-03)", async () => {
    const scoped = await tenant([A]);
    const { catalog } = service({ t1: tool() });
    const query = { page: 1, pageSize: 20, sort: "toolName" as const, order: "asc" as const };
    expect((await catalog.list(scoped, { ...query, customerId: A, lifecycleStatus: "draft", category: "core", compliant: false })).total).toBe(1);
    await expect(catalog.list(scoped, { ...query, customerId: B })).rejects.toThrow(ForbiddenException);
  });

  it("AC-05 registers a draft tool only on a matching repository", async () => {
    const scoped = await tenant([A]);
    const input = { customerId: A, productId: P, repositoryId: R, toolName: "moodle_users_list", category: "core" as const, riskTier: "read_only" as const, sourceFilePath: "tools/core/users.ts", templateVersion: null };
    expect((await service({}).catalog.register(scoped, input)).contractCompliance.isCompliant).toBe(false);
    await expect(service({}, B).catalog.register(scoped, input)).rejects.toThrow(ValidationProblem);
  });

  it("AC-05 changes status along allowed transitions and records the approver", async () => {
    const scoped = await tenant([A]);
    const { catalog } = service({ t1: tool({ lifecycleStatus: "testing" }), t2: tool({ id: "t2", customerId: B }) });
    const approved = await catalog.changeStatus(scoped, "t1", { toStatus: "approved", prUrl: "https://github.com/mas/mcp/pull/2" });
    expect(approved).toMatchObject({ fromStatus: "testing", lifecycleStatus: "approved", approvedById: "u1" });
    await expect(catalog.changeStatus(scoped, "t1", { toStatus: "draft" })).rejects.toThrow(ConflictException);
    await expect(catalog.changeStatus(scoped, "t2", { toStatus: "pr_open" })).rejects.toThrow(NotFoundException);
    await expect(catalog.changeStatus(scoped, "nope", { toStatus: "pr_open" })).rejects.toThrow(NotFoundException);
  });

  it("N4 a tool whose customer, product or repository was soft-deleted cannot change status", async () => {
    const { catalog } = service({ t3: tool({ id: "t3", lifecycleStatus: "testing", repositoryId: ORPHAN_REPO }) });
    await expect(catalog.changeStatus(await tenant([A]), "t3", { toStatus: "approved" })).rejects.toThrow(NotFoundException);
  });

  it("AC-05 upserts scanner findings: new tools are created, known tools refreshed", async () => {
    const { catalog, writes } = service({ t1: tool() });
    const found = (toolName: string) => ({ toolName, category: "core" as const, riskTier: "read_only" as const, sourceFilePath: "tools/core/x.ts", templateVersion: null, compliance: {}, isCompliant: true });
    const created = await catalog.upsertDiscovered({ id: R, customerId: A, productId: P }, [found("moodle_users_list"), found("lms_course_get")]);
    expect(created.map((item) => item.toolName)).toEqual(["lms_course_get"]);
    expect(writes).toEqual(["refresh:t1", "create:lms_course_get"]);
  });

  it("AC-05 the controller and repository delegate", async () => {
    const echo = new Proxy({}, { get: (_t, name) => () => Promise.resolve(name) });
    const controller = new McpCatalogController(echo as never);
    const scoped = await tenant([A]);
    expect(await Promise.all([
      controller.list(scoped, { page: 1, pageSize: 20, sort: "toolName", order: "asc" }),
      controller.register(scoped, {} as never),
      controller.changeStatus(scoped, { id: "t1" }, { toStatus: "pr_open" }),
    ])).toEqual(["list", "register", "changeStatus"]);
    const delegate = {
      findMany: () => Promise.resolve([tool()]),
      count: () => Promise.resolve(1),
      findUnique: () => Promise.resolve(tool()),
      findFirst: () => Promise.resolve(null),
      create: () => Promise.resolve(tool()),
      update: () => Promise.resolve(tool()),
    };
    const repo = new McpCatalogRepository({ mcpToolRecord: delegate, $transaction: (ops: Promise<unknown>[]) => Promise.all(ops) } as never);
    const write: ToolWrite = { id: "t1", customerId: A, productId: P, repositoryId: R, toolName: "a_b_c", category: "core", riskTier: "read_only", templateVersion: null, sourceFilePath: "tools/core/a.ts", compliance: {}, isCompliant: false };
    expect((await repo.page({ where: {}, skip: 0, take: 1, orderBy: { toolName: "asc" } })).total).toBe(1);
    expect(await repo.findById("t1")).toMatchObject({ id: "t1" });
    expect(await repo.findLive("t1")).toBeNull();
    expect(await repo.listActive(R)).toEqual(expect.any(Array));
    expect(await repo.create(write)).toMatchObject({ id: "t1" });
    expect(await repo.refresh("t1", write)).toMatchObject({ id: "t1" });
    expect(await repo.setStatus("t1", { lifecycleStatus: "pr_open" })).toMatchObject({ id: "t1" });
  });
});

const REFRESH_T1 = "refresh:t1";
const NEW_TOOL = "moodle_usuarios_listar";

describe("015/AC-06 catalog registration from a published proposal", () => {
  const proposed = {
    toolName: NEW_TOOL,
    category: "custom" as const,
    riskTier: "read_only" as const,
    sourceFilePath: "tools/custom/moodle_usuarios_listar.ts",
    templateVersion: "mas-secure-tool@1.0.0",
    compliance: { usesGoldenWrapper: true },
    isCompliant: true,
    repository: { id: R, customerId: A, productId: P },
    prUrl: "https://github.com/acme/mcp/pull/7",
    featureBranch: "feature/agentlab-moodle-usuarios-listar-44444444",
  };

  it("AC-06 a new tool is created and moves to pr_open with its PR URL and feature branch", async () => {
    const { catalog, writes } = service({});
    const view = await catalog.registerFromProposal(proposed);
    expect(writes).toEqual([`create:${NEW_TOOL}`, "status:pr_open"]);
    expect(view).toMatchObject({ lifecycleStatus: "pr_open", prUrl: proposed.prUrl, featureBranch: proposed.featureBranch });
  });

  it("AC-06 an existing tool is refreshed; a status that cannot go to pr_open is kept", async () => {
    const { catalog, writes } = service({ t1: tool({ toolName: NEW_TOOL, lifecycleStatus: "production" }) });
    expect(canTransition("production", "pr_open")).toBe(false);
    await catalog.registerFromProposal(proposed);
    expect(writes).toEqual([REFRESH_T1, "status:production"]);
    const draft = service({ t1: tool({ toolName: NEW_TOOL }) });
    expect((await draft.catalog.registerFromProposal(proposed)).lifecycleStatus).toBe("pr_open");
    expect(draft.writes).toEqual([REFRESH_T1, "status:pr_open"]);
  });
});

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { RepositoryView } from "@agentlab/contracts/clients";
import { GOLDEN_WRAPPER_PATH } from "@agentlab/contracts/mcp-factory";
import { describe, expect, it } from "vitest";
import { MemoryProposals, repositoryView, runnerKit, type RunnerKit, FACTORY_IDS } from "../../../test/support/factory-doubles.e2e.js";
import { appendPatch, filesAnswer, goldenTool, goldenWrapper, governedRemote, leakedToken } from "../../../test/support/factory-fixtures.e2e.js";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, TenantDeniedException, type TenantContext } from "../authz/index.js";
import { buildPrompt, parseOutput } from "./generation-prompt.service.js";
import { PROPOSAL_QUEUED } from "./generation.service.js";
import { LiteLlmClient } from "./litellm.service.js";
import { McpFactoryController } from "./mcp-factory.controller.js";
import { mcpFactoryPermissions } from "./mcp-factory.permissions.js";
import { McpFactoryService } from "./mcp-factory.service.js";

const APP_PHP = "src/app.php";
const DB_CONFIG = "Config/db.php";
const EMPTY_FILES = '{"files":[]}';
const LLM_MODEL = "mas-default";

const { A, B, P, R, ID, TOOL, URL_MCP } = FACTORY_IDS;

const READ = goldenTool("read", TOOL);

describe("015/AC-01 generation runner produces a gated proposal", () => {
  // covers: AC-01
  it("AC-01 a compliant tool reaches pending_approval with report, artifacts and audit", async () => {
    const remote = governedRemote({});
    const kit = runnerKit({ remote, scenarios: { good: () => filesAnswer({ [`tools/custom/${TOOL}.ts`]: READ }) } });
    kit.proposals.seed();
    await kit.runner.handle({ proposalId: ID });
    const row = kit.proposals.rows.get(ID);
    expect(row).toMatchObject({ status: "pending_approval", baseCommitSha: remote.head("master"), errorCode: null });
    expect(row?.diffText).toContain(`+++ b/tools/custom/${TOOL}.ts`);
    expect(kit.proposals.artifactRows).toMatchObject([{ filePath: `tools/custom/${TOOL}.ts`, changeType: "added" }]);
    expect(kit.audits).toMatchObject([{ eventKey: "mcp_factory.generation_succeeded", result: "success", actorId: "system:mcp-factory", metadata: { fileCount: "1", model: "fixture-model", proposalId: ID } }]);
    expect(kit.llm.requests[0]?.system).toContain(`Tool name MUST match plataforma_recurso_accion: "${TOOL}"`);
    expect(kit.llm.requests[0]?.user).toContain("defineSecureMasMcpTool");
    expect(kit.workspaces.opened[0]).toMatchObject({ url: URL_MCP, branch: "master", token: null });
  });

  it("AC-01 a second event for the same proposal is ignored", async () => {
    const kit = runnerKit({});
    kit.proposals.seed({ status: "pending_approval" });
    await kit.runner.handle({ proposalId: ID });
    expect(kit.llm.requests).toEqual([]);
    await kit.runner.handle({ proposalId: "55555555-5555-4555-8555-555555555555" });
  });
});

describe("015/AC-08 security gate failures block before any push", () => {
  // covers: AC-08
  it("AC-08 a tool with console.log and a leaked token ends gate_failed, diff not stored, remote untouched", async () => {
    const remote = governedRemote({});
    const refs = remote.refs();
    const bad = READ.replace("const items =", `console.log("${leakedToken()}");\n    const items =`);
    const kit = runnerKit({ remote, scenarios: { good: () => filesAnswer({ [`tools/custom/${TOOL}.ts`]: bad }) } });
    kit.proposals.seed();
    await kit.runner.handle({ proposalId: ID });
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "gate_failed", diffText: null });
    expect(kit.audits.map((entry) => [entry.eventKey, entry.result])).toEqual([["mcp_factory.security_gate_failed", "denied"]]);
    expect(remote.refs()).toBe(refs);
  });
});

describe("015/M2 a tampered client wrapper blocks the tool", () => {
  // covers: AC-02
  it("AC-02 a wrapper that differs from the golden template ends gate_failed with MCP-009", async () => {
    const remote = governedRemote({ [GOLDEN_WRAPPER_PATH]: goldenWrapper().replace("10_000", "600_000") });
    const kit = runnerKit({ remote, scenarios: { good: () => filesAnswer({ [`tools/custom/${TOOL}.ts`]: READ }) } });
    kit.proposals.seed();
    await kit.runner.handle({ proposalId: ID });
    const row = kit.proposals.rows.get(ID);
    expect(row?.status).toBe("gate_failed");
    expect(JSON.stringify(row?.contractReportJson)).toContain("MCP-009");
  });
});

describe("015/AC-02 generation failures are recorded, never retried", () => {
  // covers: AC-02
  const cases: { name: string; code: string; kit: () => RunnerKit; prompt?: string }[] = [
    { name: "LLM transport failure", code: "llm_failed", kit: () => runnerKit({ remote: governedRemote({}) }) },
    { name: "malformed JSON", code: "malformed_output", kit: () => runnerKit({ remote: governedRemote({}), scenarios: { good: () => "not json" } }) },
    { name: "wrong JSON shape", code: "malformed_output", kit: () => runnerKit({ remote: governedRemote({}), scenarios: { good: () => '{"patch":"x"}' } }) },
    { name: "unsafe output path", code: "patch_rejected", kit: () => runnerKit({ remote: governedRemote({}), scenarios: { good: () => filesAnswer({ "../escape.ts": "x" }) } }) },
    { name: "golden wrapper missing", code: "golden_wrapper_missing", kit: () => runnerKit({ remote: governedRemote({}, { isMcp: false }) }) },
    { name: "LiteLLM not configured", code: "llm_not_configured", kit: () => runnerKit({ config: { AGENTLAB_LLM_BASE_URL: "" } }) },
    { name: "LiteLLM key unavailable", code: "llm_secret_unavailable", kit: () => runnerKit({ llmKey: "unavailable" }) },
    { name: "repository gone", code: "repository_unavailable", kit: () => runnerKit({ repository: null }) },
    { name: "git secret unavailable", code: "git_secret_unavailable", kit: () => runnerKit({ repository: repositoryView({ secretRefId: B }), gitKey: "unavailable" }) },
    { name: "clone failure", code: "clone_failed", kit: () => runnerKit({}) },
    { name: "unexpected error", code: "internal_error", kit: () => runnerKit({ shouldProductFail: true }) },
  ];

  it.each(cases)("AC-02 $name -> failed/$code with generation_failed audit", async ({ code, kit: build }) => {
    const kit = build();
    kit.proposals.seed();
    await kit.runner.handle({ proposalId: ID });
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: code });
    expect(kit.audits).toMatchObject([{ eventKey: "mcp_factory.generation_failed", result: "failure", metadata: { errorCode: code } }]);
  });

  it("AC-02 the boot sweep fails interrupted work instead of resuming it", async () => {
    const kit = runnerKit({});
    kit.proposals.seed({ status: "generating" });
    kit.proposals.seed({ id: B, status: "pending_approval" });
    await kit.runner.onApplicationBootstrap();
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "interrupted" });
    expect(kit.proposals.rows.get(B)?.status).toBe("pending_approval");
    expect(kit.audits.map((entry) => entry.eventKey)).toEqual(["mcp_factory.generation_failed"]);
  });
});

describe("015/AC-05 product-repository patches", () => {
  // covers: AC-05
  const productKit = (patch: string): RunnerKit =>
    runnerKit({
      remote: governedRemote({ [APP_PHP]: "<?php\n", [DB_CONFIG]: "<?php\n" }, { isMcp: false }),
      repository: repositoryView({ repoRole: "product_app" }),
      scenarios: { good: () => JSON.stringify({ patch }) },
    });

  it("AC-05 an in-scope patch reaches pending_approval with skipped_no_toolchain evidence", async () => {
    const kit = productKit(appendPatch(APP_PHP, "<?php", "echo 'hola';"));
    kit.proposals.seed({ mode: "product_repo_change", toolName: null, riskTier: "write_reversible" });
    await kit.runner.handle({ proposalId: ID });
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "pending_approval", validationReport: { syntaxCheck: "skipped_no_toolchain", typeCheck: "not_applicable" } });
    expect(kit.llm.requests[0]?.user).toContain(APP_PHP);
  });

  it("AC-05 a patch on a forbidden path is blocked with diff_scope_blocked", async () => {
    const kit = productKit(appendPatch(DB_CONFIG, "<?php", "$pw = 1;"));
    kit.proposals.seed({ mode: "product_repo_change", toolName: null, riskTier: "write_reversible" });
    await kit.runner.handle({ proposalId: ID });
    expect(kit.proposals.rows.get(ID)?.status).toBe("gate_failed");
    expect(kit.audits).toMatchObject([{ eventKey: "mcp_factory.diff_scope_blocked", metadata: { blockedPaths: DB_CONFIG } }]);
  });

  it("AC-05 a patch that does not apply fails patch_rejected", async () => {
    const kit = productKit(appendPatch(APP_PHP, "<?php different", "x"));
    kit.proposals.seed({ mode: "product_repo_change", toolName: null, riskTier: "write_reversible" });
    await kit.runner.handle({ proposalId: ID });
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "patch_rejected" });
  });
});

function tenant(customerIds: string[], actor = "u-requester"): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve(customerIds), grant: () => Promise.resolve() };
  const codes = mcpFactoryPermissions.actions.map((action) => `mcp_factory:${action.code}`);
  return new TenantAccessService(scopes as never).contextFor({ sub: actor, scopes: codes }, "req-1");
}

function intake(repository: RepositoryView = repositoryView()): { service: McpFactoryService; proposals: MemoryProposals; emitted: unknown[] } {
  const proposals = new MemoryProposals();
  const emitted: unknown[] = [];
  const service = new McpFactoryService(
    proposals as never,
    { requireActive: () => Promise.resolve(repository) } as never,
    { uuid: () => ID } as never,
    { emit: (name: string, payload: unknown) => emitted.push([name, payload]) } as never,
  );
  return { service, proposals, emitted };
}

const CREATE = { customerId: A, productId: P, repositoryId: R, mode: "mcp_custom_tool", toolName: TOOL, riskTier: "read_only", prompt: "Lista usuarios de ana@example.cl con RUT 12.345.678-9" } as const;

describe("015/AC-06 intake: validation, scope and queueing", () => {
  // covers: AC-06
  it("AC-06 accepts, masks PII in the stored prompt and emits after insert", async () => {
    const { service, proposals, emitted } = intake();
    const accepted = await service.create(await tenant([A]), CREATE);
    expect(accepted).toEqual({ id: ID, customerId: A, status: "queued", mode: "mcp_custom_tool", repositoryId: R, riskTier: "read_only" });
    expect(proposals.rows.get(ID)?.prompt).toBe("Lista usuarios de a***@example.cl con RUT **.***.***-*");
    expect(emitted).toEqual([[PROPOSAL_QUEUED, { proposalId: ID }]]);
  });

  it("AC-06 product mode stores no tool name", async () => {
    const { service, proposals } = intake(repositoryView({ repoRole: "product_app" }));
    await service.create(await tenant([A]), { ...CREATE, mode: "product_repo_change" });
    expect(proposals.rows.get(ID)?.toolName).toBeNull();
  });

  it("AC-06 rejects foreign customers, mismatches, wrong role, credentials and duplicates", async () => {
    await expect(intake().service.create(await tenant([B]), CREATE)).rejects.toBeInstanceOf(TenantDeniedException);
    await expect(intake(repositoryView({ customerId: B })).service.create(await tenant([A]), CREATE)).rejects.toBeInstanceOf(ValidationProblem);
    await expect(intake(repositoryView({ productId: B })).service.create(await tenant([A]), CREATE)).rejects.toBeInstanceOf(ValidationProblem);
    await expect(intake(repositoryView({ repoRole: "product_app" })).service.create(await tenant([A]), CREATE)).rejects.toBeInstanceOf(ValidationProblem);
    await expect(intake().service.create(await tenant([A]), { ...CREATE, prompt: `usa ${leakedToken()}` })).rejects.toBeInstanceOf(ValidationProblem);
    const duplicate = intake();
    duplicate.proposals.hasConflict = true;
    await expect(duplicate.service.create(await tenant([A]), CREATE)).rejects.toBeInstanceOf(ConflictException);
  });

  it("AC-06 list hides prompt and diff; detail is tenant-scoped and includes the report", async () => {
    const { service, proposals } = intake();
    proposals.seed({ diffText: "diff", contractReportJson: { isPassed: true, findings: [], compliance: {} } });
    proposals.artifactRows.push({ id: "x", proposalId: ID, filePath: "a.ts", changeType: "modified", linesAdded: 1, linesRemoved: 0, sha256: "s" });
    const page = await service.list(await tenant([A]), { page: 1, pageSize: 20, sort: "createdAt", order: "desc", customerId: A, repositoryId: R, mode: "mcp_custom_tool", status: "queued" });
    expect(page.items[0]).not.toHaveProperty("prompt");
    expect(page.items[0]).not.toHaveProperty("diffText");
    const detail = await service.detail(await tenant([A]), ID);
    expect(detail).toMatchObject({ diffText: "diff", report: { isPassed: true }, artifacts: [{ filePath: "a.ts", changeType: "modified" }] });
    await expect(service.detail(await tenant([B]), ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.detail(await tenant([A]), B)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.list(await tenant([B]), { page: 1, pageSize: 20, sort: "createdAt", order: "desc", customerId: A })).rejects.toBeInstanceOf(TenantDeniedException);
    await expect(service.reload(B)).rejects.toBeInstanceOf(NotFoundException);
    expect((await service.reload(ID)).id).toBe(ID);
    expect(await service.transition(ID, ["approved"], { status: "publishing" })).toBe(false);
  });

  it("AC-06 the controller only delegates", async () => {
    const calls: string[] = [];
    const fake = { list: () => calls.push("list"), detail: () => calls.push("detail"), create: () => calls.push("create") };
    const controller = new McpFactoryController(fake as never);
    const ctx = await tenant([A]);
    await controller.list(ctx, { page: 1, pageSize: 20, sort: "createdAt", order: "desc" });
    await controller.detail(ctx, { id: ID });
    await controller.create(ctx, CREATE);
    expect(calls).toEqual(["list", "detail", "create"]);
  });
});

describe("015/AC-01 prompt and LiteLLM adapter", () => {
  // covers: AC-01
  it("AC-01 product prompts list only files under allowed paths; output parsing is strict", () => {
    const prompt = buildPrompt({ mode: "product_repo_change", customerSlug: "acme", stackType: "php", toolName: null, riskTier: "write_reversible", prompt: "x", wrapperSource: null, allowedPaths: ["src/"], repoFiles: ["src/a.php", DB_CONFIG] });
    expect(prompt.user).toContain("src/a.php");
    expect(prompt.user).not.toContain(DB_CONFIG);
    expect(parseOutput("mcp_custom_tool", '{"files":[{"path":"a","content":"b"}],"extra":1}')).toBeNull();
    expect(parseOutput("product_repo_change", '{"patch":"diff"}')).toEqual({ kind: "patch", patch: "diff" });
    expect(parseOutput("product_repo_change", EMPTY_FILES)).toBeNull();
  });

  it("AC-01 LiteLLM is called through the openai SDK with JSON output and no retries", async () => {
    const seen: { auth: string | undefined; body: string }[] = [];
    const server: Server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        seen.push({ auth: req.headers.authorization, body });
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ id: "c", object: "chat.completion", created: 1, model: LLM_MODEL, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: EMPTY_FILES } }] }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const config = { get: (key: string) => (key === "AGENTLAB_LLM_BASE_URL" ? `http://127.0.0.1:${String(port)}/v1` : LLM_MODEL) };
    const result = await new LiteLlmClient(config as never).complete({ apiKey: "fixture-key", system: "s", user: "u" });
    server.close();
    expect(result).toEqual({ text: EMPTY_FILES, model: LLM_MODEL });
    expect(seen[0]?.auth).toBe("Bearer fixture-key");
    expect(JSON.parse(seen[0]?.body ?? "{}")).toMatchObject({ model: LLM_MODEL, temperature: 0, response_format: { type: "json_object" } });
  });
});

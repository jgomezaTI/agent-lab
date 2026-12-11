/* eslint-disable sonarjs/no-duplicate-string -- fixture paths and rule codes repeat on purpose so each case reads standalone */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { BadGatewayException, ConflictException, ForbiddenException } from "@nestjs/common";
import { featureBranchName, protectedBranchViolation } from "@agentlab/contracts/pr-governance";
import { describe, expect, it } from "vitest";
import { FACTORY_IDS, repositoryView, runnerKit, type RunnerKit } from "../../../test/support/factory-doubles.e2e.js";
import { appendPatch, filesAnswer, goldenTool, governedRemote, InMemoryGitHosting, type GovernedRemote } from "../../../test/support/factory-fixtures.e2e.js";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { McpFactoryService, ProposalGates } from "../mcp-factory/index.js";
import { GitHubHosting } from "./github-hosting.service.js";
import { commitTitle, prBody } from "./pr-body.service.js";
import { PrGovernanceController } from "./pr-governance.controller.js";
import { PrGovernanceService } from "./pr-governance.service.js";
import { DefaultBranchNamer, HostingError, type FeatureBranchNamer } from "./pr-governance.token.js";

const { A, ID, TOOL } = FACTORY_IDS;
const POLICY = { productionBranch: "master", integrationBranch: "testing" };

describe("015/AC-04 protected-branch guard", () => {
  // covers: AC-04
  it.each([
    ["master", "protected"],
    ["MASTER", "protected"],
    ["testing", "protected"],
    ["refs/heads/master", "protected"],
    ["main", "protected"],
    ["production", "protected"],
    ["+feature/agentlab-x-0a1b2c3d", "refspec"],
    ["HEAD:master", "refspec"],
    ["--force", "refspec"],
    ["feature/agentlab-*", "refspec"],
    ["feature/other-0a1b2c3d", "not_feature"],
    ["feature/agentlab-moodle-usuarios-listar-0a1b2c3d", null],
  ] as const)("AC-04 %s -> %s", (branch, violation) => {
    expect(protectedBranchViolation(branch, POLICY)).toBe(violation);
  });

  it("AC-04 feature branch names are deterministic and always pass the guard", () => {
    expect(featureBranchName(ID, TOOL)).toBe("feature/agentlab-moodle-usuarios-listar-44444444");
    expect(featureBranchName(ID, null)).toBe("feature/agentlab-change-44444444");
    expect(new DefaultBranchNamer().name(ID, "--")).toBe("feature/agentlab-change-44444444");
    expect(protectedBranchViolation(featureBranchName(ID, TOOL), POLICY)).toBeNull();
  });
});

describe("015/AC-03 PR metadata", () => {
  // covers: AC-03
  it("AC-03 the PR body carries the MAS template sections and the risk summary", () => {
    const report = { isPassed: true, findings: [], compliance: { usesGoldenWrapper: true, zodSchema: true, timeoutWithinLimit: true, maxRecordsWithinLimit: true, piiMaskedAudit: true, dryRunForWrites: true, dependencyAllowlist: true, sastClean: true, secretScanClean: true } };
    const body = prBody({ proposalId: ID, mode: "mcp_custom_tool", toolName: TOOL, riskTier: "write_reversible", prompt: "p", baseBranch: "master", baseCommitSha: "abc", targetBranch: "testing", files: ["tools/custom/x.ts"], report, toolSource: 'ctx.upstreamFetch("/api/v1/users", {})', correlationId: null });
    for (const heading of ["## Qué cambia", "## Por qué", "## Cómo probar", "## Tests", "## Nivel de riesgo", "## Base commit (master)", "## Checklist contrato MCP MAS", "## Security & Risk Summary"]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("/api/v1/users");
    expect(body).toContain("- [x] usesGoldenWrapper");
    expect(body).toContain("`abc` → PR hacia `testing`");
    const product = prBody({ proposalId: ID, mode: "product_repo_change", toolName: null, riskTier: "read_only", prompt: "p", baseBranch: "master", baseCommitSha: "abc", targetBranch: "testing", files: [], report, toolSource: null, correlationId: "c" });
    expect(product).toContain("No aplica");
    expect(product).toContain("Endpoints upstream: ninguno");
    expect(commitTitle({ proposalId: ID, mode: "mcp_custom_tool", toolName: TOOL })).toBe(`feat(tools): add ${TOOL} mcp tool`);
    expect(commitTitle({ proposalId: ID, mode: "product_repo_change", toolName: null })).toBe("fix(agentlab): apply governed change 44444444");
  });
});

function tenant(actor: string, codes: readonly string[] = ["mcp_factory:ver", "mcp_factory:aprobar", "mcp_factory:publicar"]): Promise<TenantContext> {
  const scopes = { customerIdsFor: () => Promise.resolve([A]), grant: () => Promise.resolve() };
  return new TenantAccessService(scopes as never).contextFor({ sub: actor, scopes: codes }, "req-2");
}

interface GovernanceKit extends RunnerKit {
  readonly service: PrGovernanceService;
  readonly hosting: InMemoryGitHosting;
  readonly decisions: unknown[];
  readonly registered: unknown[];
  readonly remote: GovernedRemote;
}

async function governanceKit(options: { answer: string; namer?: FeatureBranchNamer; isProduct?: boolean }): Promise<GovernanceKit> {
  const remote = options.isProduct === true ? governedRemote({ "src/app.php": "<?php\n" }, { isMcp: false }) : governedRemote({});
  const repository = repositoryView(options.isProduct === true ? { repoRole: "product_app" } : {});
  const kit = runnerKit({ remote, repository, scenarios: { good: () => options.answer } });
  kit.proposals.seed(options.isProduct === true ? { mode: "product_repo_change", toolName: null, riskTier: "write_reversible" } : {});
  await kit.runner.handle({ proposalId: ID });
  const hosting = new InMemoryGitHosting();
  const decisions: unknown[] = [];
  const registered: unknown[] = [];
  const factory = new McpFactoryService(kit.proposals as never, {} as never, {} as never, {} as never);
  const service = new PrGovernanceService(
    factory,
    kit.runner,
    new ProposalGates({ verify: () => "passed" } as never),
    { record: (row: unknown) => Promise.resolve(void decisions.push(row)) } as never,
    { registerFromProposal: (tool: unknown) => Promise.resolve(void registered.push(tool)) } as never,
    kit.audit as never,
    { uuid: () => "99999999-9999-4999-8999-999999999999" } as never,
    kit.workspaces,
    hosting,
    options.namer ?? new DefaultBranchNamer(),
  );
  return { ...kit, service, hosting, decisions, registered, remote };
}

const GOOD = filesAnswer({ [`tools/custom/${TOOL}.ts`]: goldenTool("read", TOOL) });

function approve(kit: GovernanceKit, overrides: Record<string, unknown> = {}): void {
  const row = kit.proposals.rows.get(ID);
  if (row === undefined) throw new Error("missing proposal");
  kit.proposals.rows.set(ID, { ...row, status: "approved", approvedById: "u-approver", ...overrides });
}

describe("015/AC-06 four-eyes approval", () => {
  // covers: AC-06
  it("AC-06 the requester cannot approve their own proposal", async () => {
    const kit = await governanceKit({ answer: GOOD });
    await expect(kit.service.decide(await tenant("u-requester"), ID, { outcome: "approved", reason: "ok" })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("AC-06 another approver approves once; a second decision is invalid_state", async () => {
    const kit = await governanceKit({ answer: GOOD });
    const view = await kit.service.decide(await tenant("u-approver"), ID, { outcome: "approved", reason: "revisado" });
    expect(view).toMatchObject({ status: "approved", approvedById: "u-approver", reason: "revisado" });
    expect(kit.decisions).toMatchObject([{ proposalId: ID, decision: "approved", decidedById: "u-approver", reason: "revisado" }]);
    await expect(kit.service.decide(await tenant("u-other"), ID, { outcome: "rejected", reason: "no" })).rejects.toBeInstanceOf(ConflictException);
  });

  it("AC-06 a rejection records the reason and no approver", async () => {
    const kit = await governanceKit({ answer: GOOD });
    expect(await kit.service.decide(await tenant("u-approver"), ID, { outcome: "rejected", reason: "fuera de alcance" })).toMatchObject({ status: "rejected", approvedById: null });
  });

  it("AC-06 publish needs an approved proposal", async () => {
    const kit = await governanceKit({ answer: GOOD });
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toMatchObject({ response: { reason: "approval_required" } });
    approve(kit, { status: "pr_open" });
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toMatchObject({ response: { reason: "already_published" } });
    approve(kit);
    kit.proposals.transition = () => Promise.resolve(false);
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toMatchObject({ response: { reason: "invalid_state" } });
  });
});

describe("015/AC-03 publish branches from master and targets testing", () => {
  // covers: AC-03
  it("AC-03 approved tool -> feature branch on master HEAD -> draft PR to testing -> catalog pr_open", async () => {
    const kit = await governanceKit({ answer: GOOD });
    approve(kit);
    const masterHead = kit.remote.head("master");
    const view = await kit.service.publish(await tenant("u-approver"), ID);
    const branch = `feature/agentlab-moodle-usuarios-listar-44444444`;
    expect(view).toMatchObject({ prNumber: 1, featureBranch: branch, baseBranch: "master", targetBranch: "testing", baseCommitSha: masterHead });
    expect(kit.remote.head(branch)).not.toBe(masterHead);
    expect(kit.hosting.requests).toMatchObject([{ head: branch, base: "testing", title: `feat(tools): add ${TOOL} mcp tool` }]);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "pr_open", prNumber: 1, featureBranch: branch });
    expect(kit.registered).toMatchObject([{ toolName: TOOL, prUrl: view.prUrl, featureBranch: branch, templateVersion: "mas-secure-tool@1.0.0", isCompliant: true }]);
    expect(kit.remote.head("testing")).not.toBe(masterHead);
  });

  it("AC-03 product changes publish without touching the catalog", async () => {
    const kit = await governanceKit({ answer: JSON.stringify({ patch: appendPatch("src/app.php", "<?php", "echo 1;") }), isProduct: true });
    approve(kit);
    const view = await kit.service.publish(await tenant("u-approver"), ID);
    expect(view.featureBranch).toBe("feature/agentlab-change-44444444");
    expect(kit.hosting.requests[0]?.title).toBe("fix(agentlab): apply governed change 44444444");
    expect(kit.registered).toEqual([]);
  });
});

describe("015/AC-04 governance cannot push to master or testing", () => {
  // covers: AC-04
  it("AC-04 a tampered namer is blocked, audited, and the remote is unchanged", async () => {
    const kit = await governanceKit({ answer: GOOD, namer: { name: () => "testing" } });
    approve(kit);
    const refs = kit.remote.refs();
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toMatchObject({ response: { reason: "protected_branch" } });
    expect(kit.remote.refs()).toBe(refs);
    expect(kit.hosting.requests).toEqual([]);
    expect(kit.proposals.rows.get(ID)?.status).toBe("approved");
    expect(kit.audits.at(-1)).toMatchObject({ eventKey: "pr_governance.protected_branch_blocked", result: "denied", metadata: { attemptedBranch: "testing", repositoryId: FACTORY_IDS.R } });
  });

  it("AC-04 gates run again on the exact tree: a tampered diff is 422 and never pushed", async () => {
    const kit = await governanceKit({ answer: GOOD });
    const row = kit.proposals.rows.get(ID);
    approve(kit, { diffText: (row?.diffText ?? "").replace("const items =", "console.log(input);\n+    const items =") });
    const refs = kit.remote.refs();
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toBeInstanceOf(ValidationProblem);
    expect(kit.proposals.rows.get(ID)?.status).toBe("gate_failed");
    expect(kit.remote.refs()).toBe(refs);
  });

  it("AC-04 hosting and missing-diff failures end failed with 502", async () => {
    const kit = await governanceKit({ answer: GOOD });
    approve(kit);
    kit.hosting.shouldFail = true;
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toBeInstanceOf(BadGatewayException);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "hosting_failed" });
    approve(kit, { diffText: null });
    await expect(kit.service.publish(await tenant("u-approver"), ID)).rejects.toBeInstanceOf(BadGatewayException);
    expect(kit.proposals.rows.get(ID)?.errorCode).toBe("diff_unavailable");
  });

  it("AC-04 the controller only delegates", async () => {
    const calls: string[] = [];
    const controller = new PrGovernanceController({ decide: (_t: unknown, _i: unknown, d: { outcome: string }) => calls.push(d.outcome), publish: () => calls.push("publish") } as never);
    const ctx = await tenant("u-approver");
    await controller.approve(ctx, { id: ID }, { reason: "a" });
    await controller.reject(ctx, { id: ID }, { reason: "b" });
    await controller.publish(ctx, { id: ID });
    expect(calls).toEqual(["approved", "rejected", "publish"]);
  });
});

async function github(handler: (path: string, method: string) => { status: number; body: unknown }): Promise<{ hosting: GitHubHosting; close: () => void; seen: string[] }> {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    seen.push(`${req.method ?? ""} ${req.url ?? ""} ${req.headers.authorization ?? ""}`);
    const reply = handler(req.url ?? "", req.method ?? "");
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const config = { get: () => `http://127.0.0.1:${String(port)}` };
  return { hosting: new GitHubHosting(config as never), close: () => server.close(), seen };
}

const PR_REQUEST = { repositoryUrl: "https://github.com/MAS-Fixture/demo.git", token: "fixture-token", head: "feature/agentlab-x-0a1b2c3d", base: "testing", title: "t", body: "b" };

describe("015/AC-06 GitHub adapter (local fake server, no network)", () => {
  // covers: AC-06
  it("AC-06 reuses an open PR for the same head, otherwise creates a draft", async () => {
    const existing = await github(() => ({ status: 200, body: [{ number: 7, html_url: "https://github.com/MAS-Fixture/demo/pull/7" }] }));
    expect(await existing.hosting.openPullRequest(PR_REQUEST)).toEqual({ number: 7, url: "https://github.com/MAS-Fixture/demo/pull/7" });
    expect(existing.seen[0]).toBe("GET /repos/MAS-Fixture/demo/pulls?state=open&head=MAS-Fixture%3Afeature%2Fagentlab-x-0a1b2c3d Bearer fixture-token");
    existing.close();
    const fresh = await github((_path, method) => (method === "GET" ? { status: 200, body: [] } : { status: 201, body: { number: 8, html_url: "https://github.com/MAS-Fixture/demo/pull/8" } }));
    expect(await fresh.hosting.openPullRequest(PR_REQUEST)).toEqual({ number: 8, url: "https://github.com/MAS-Fixture/demo/pull/8" });
    fresh.close();
  });

  it("AC-06 maps auth, server and shape errors; refuses non-GitHub URLs and missing tokens", async () => {
    const denied = await github(() => ({ status: 401, body: {} }));
    await expect(denied.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_unauthorized"));
    denied.close();
    const broken = await github(() => ({ status: 500, body: {} }));
    await expect(broken.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    broken.close();
    const odd = await github((_path, method) => (method === "GET" ? { status: 200, body: [] } : { status: 201, body: { nope: 1 } }));
    await expect(odd.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    odd.close();
    await expect(odd.hosting.openPullRequest(PR_REQUEST)).rejects.toEqual(new HostingError("hosting_failed"));
    await expect(odd.hosting.openPullRequest({ ...PR_REQUEST, repositoryUrl: "https://gitlab.com/a/b.git" })).rejects.toEqual(new HostingError("unsupported_host"));
    await expect(odd.hosting.openPullRequest({ ...PR_REQUEST, token: null })).rejects.toEqual(new HostingError("hosting_unauthorized"));
  });
});

import { BadGatewayException, ConflictException, ForbiddenException } from "@nestjs/common";
import { featureBranchName, protectedBranchViolation } from "@agentlab/contracts/pr-governance";
import { describe, expect, it } from "vitest";
import { FACTORY_IDS, repositoryView, runnerKit, type RunnerKit } from "../../../test/support/factory-doubles.e2e.js";
import { appendPatch, filesAnswer, goldenTool, governedRemote, InMemoryGitHosting, type GovernedRemote } from "../../../test/support/factory-fixtures.e2e.js";
import { ValidationProblem } from "../../http/problem.js";
import { TenantAccessService, type TenantContext } from "../authz/index.js";
import { McpFactoryService, ProposalGates } from "../mcp-factory/index.js";
import { commitTitle, prBody } from "./pr-body.service.js";
import { PrGovernanceController } from "./pr-governance.controller.js";
import { PrGovernanceService } from "./pr-governance.service.js";
import { DefaultBranchNamer, type FeatureBranchNamer } from "./pr-governance.token.js";

const CHANGE_BRANCH = "feature/agentlab-change-44444444";
const APPROVER = "u-approver";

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
    expect(featureBranchName(ID, null)).toBe(CHANGE_BRANCH);
    expect(new DefaultBranchNamer().name(ID, "--")).toBe(CHANGE_BRANCH);
    expect(protectedBranchViolation(featureBranchName(ID, TOOL), POLICY)).toBeNull();
  });
});

describe("015/AC-03 PR metadata", () => {
  // covers: AC-03
  it("AC-03 the PR body carries the MAS template sections and the risk summary", () => {
    const report = { isPassed: true, findings: [], compliance: { usesGoldenWrapper: true, zodSchema: true, timeoutWithinLimit: true, maxRecordsWithinLimit: true, piiMaskedAudit: true, dryRunForWrites: true, dependencyAllowlist: true, sastClean: true, secretScanClean: true } };
    const body = prBody({ proposalId: ID, mode: "mcp_custom_tool", toolName: TOOL, riskTier: "write_reversible", prompt: "p", baseBranch: "master", baseCommitSha: "abc", targetBranch: "testing", files: ["tools/custom/x.ts"], report, toolSource: 'ctx.upstreamFetch("/api/v1/users", {})', correlationId: null, typeCheck: "passed" });
    for (const heading of ["## Qué cambia", "## Por qué", "## Cómo probar", "## Tests", "## Nivel de riesgo", "## Base commit (master)", "## Checklist contrato MCP MAS", "## Security & Risk Summary"]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("/api/v1/users");
    expect(body).toContain("- [x] usesGoldenWrapper");
    expect(body).toContain("`abc` → PR hacia `testing`");
    const product = prBody({ proposalId: ID, mode: "product_repo_change", toolName: null, riskTier: "read_only", prompt: "p", baseBranch: "master", baseCommitSha: "abc", targetBranch: "testing", files: [], report, toolSource: null, correlationId: "c", typeCheck: null });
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
    new ProposalGates({ verify: () => Promise.resolve("passed") } as never),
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
  kit.proposals.rows.set(ID, { ...row, status: "approved", approvedById: APPROVER, ...overrides });
}

describe("015/AC-06 four-eyes approval", () => {
  // covers: AC-06
  it("AC-06 the requester cannot approve their own proposal", async () => {
    const kit = await governanceKit({ answer: GOOD });
    await expect(kit.service.decide(await tenant("u-requester"), ID, { outcome: "approved", reason: "ok" })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("AC-06 another approver approves once; a second decision is invalid_state", async () => {
    const kit = await governanceKit({ answer: GOOD });
    const view = await kit.service.decide(await tenant(APPROVER), ID, { outcome: "approved", reason: "revisado" });
    expect(view).toMatchObject({ status: "approved", approvedById: APPROVER, reason: "revisado" });
    expect(kit.decisions).toMatchObject([{ proposalId: ID, decision: "approved", decidedById: APPROVER, reason: "revisado" }]);
    await expect(kit.service.decide(await tenant("u-other"), ID, { outcome: "rejected", reason: "no" })).rejects.toBeInstanceOf(ConflictException);
  });

  it("AC-06 a rejection records the reason and no approver", async () => {
    const kit = await governanceKit({ answer: GOOD });
    expect(await kit.service.decide(await tenant(APPROVER), ID, { outcome: "rejected", reason: "fuera de alcance" })).toMatchObject({ status: "rejected", approvedById: null });
  });

  it("AC-06 publish needs an approved proposal", async () => {
    const kit = await governanceKit({ answer: GOOD });
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "approval_required" } });
    approve(kit, { status: "pr_open" });
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "already_published" } });
    approve(kit);
    kit.proposals.transition = () => Promise.resolve(false);
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "invalid_state" } });
  });
});

describe("015/AC-03 publish branches from master and targets testing", () => {
  // covers: AC-03
  it("AC-03 approved tool -> feature branch on master HEAD -> draft PR to testing -> catalog pr_open", async () => {
    const kit = await governanceKit({ answer: GOOD });
    approve(kit);
    const masterHead = kit.remote.head("master");
    const view = await kit.service.publish(await tenant(APPROVER), ID);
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
    const view = await kit.service.publish(await tenant(APPROVER), ID);
    expect(view.featureBranch).toBe(CHANGE_BRANCH);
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
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "protected_branch" } });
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
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toBeInstanceOf(ValidationProblem);
    expect(kit.proposals.rows.get(ID)?.status).toBe("gate_failed");
    expect(kit.remote.refs()).toBe(refs);
  });

  it("015/M6 a hosting failure after the push stays approved; the retry reuses the branch and opens the PR", async () => {
    const kit = await governanceKit({ answer: GOOD });
    approve(kit);
    kit.hosting.shouldFail = true;
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "publish_retryable" } });
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "approved", errorCode: "hosting_failed" });
    const branch = featureBranchName(ID, TOOL);
    const pushed = kit.remote.head(branch);
    kit.hosting.shouldFail = false;
    const view = await kit.service.publish(await tenant(APPROVER), ID);
    expect(view.featureBranch).toBe(branch);
    expect(kit.remote.head(branch)).toBe(pushed);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "pr_open", errorCode: null });
  });

  it("015/M6 an unsupported host fails before any push; a missing diff fails for good", async () => {
    const kit = await governanceKit({ answer: GOOD });
    approve(kit);
    kit.hosting.isUnsupported = true;
    const refs = kit.remote.refs();
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toMatchObject({ response: { reason: "hosting_failed" } });
    expect(kit.remote.refs()).toBe(refs);
    expect(kit.workspaces.opened).toHaveLength(1);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "unsupported_host" });
    kit.hosting.isUnsupported = false;
    approve(kit, { diffText: null });
    await expect(kit.service.publish(await tenant(APPROVER), ID)).rejects.toBeInstanceOf(BadGatewayException);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "diff_unavailable" });
  });

  it("AC-04 the controller only delegates", async () => {
    const calls: string[] = [];
    const controller = new PrGovernanceController({ decide: (_t: unknown, _i: unknown, d: { outcome: string }) => calls.push(d.outcome), publish: () => calls.push("publish") } as never);
    const ctx = await tenant(APPROVER);
    await controller.approve(ctx, { id: ID }, { reason: "a" });
    await controller.reject(ctx, { id: ID }, { reason: "b" });
    await controller.publish(ctx, { id: ID });
    expect(calls).toEqual(["approved", "rejected", "publish"]);
  });
});

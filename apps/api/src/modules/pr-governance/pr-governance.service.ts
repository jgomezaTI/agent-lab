import { BadGatewayException, ConflictException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { ProposalView } from "@agentlab/contracts/mcp-factory";
import { GOLDEN_TEMPLATE_VERSION, type GateReport } from "@agentlab/contracts/mcp-factory";
import { assertPushAllowed, ProtectedBranchError, type BranchPolicy, type PublishView } from "@agentlab/contracts/pr-governance";
import { ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import type { TenantContext } from "../authz/index.js";
import { McpCatalogService } from "../mcp-catalog/index.js";
import {
  FactoryBusyError,
  GenerationFailure,
  GenerationRunner,
  GIT_WORKSPACE_PORT,
  McpFactoryService,
  ProposalGates,
  WorkspaceError,
  gateAuditEvents,
  gateSpec,
  hasCredential,
  toProposalView,
  type Evaluation,
  type GitWorkspacePort,
  type JobTarget,
  type ProposalRow,
  type Workspace,
} from "../mcp-factory/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { commitTitle, prBody } from "./pr-body.service.js";
import { PrGovernanceRepository } from "./pr-governance.repository.js";
import { BRANCH_NAMER, GIT_HOSTING_PORT, HostingError, type FeatureBranchNamer, type GitHostingPort } from "./pr-governance.token.js";

/** Decision result: the proposal plus the reason, for the audit metadata. */
export type DecisionView = ProposalView & { readonly reason: string };

/** The tree re-built from the approved diff no longer passes the gates. */
class GateBlocked extends Error {
  constructor(readonly evaluation: Evaluation) {
    super("gate_blocked");
    this.name = "GateBlocked";
  }
}

interface Published {
  readonly target: JobTarget;
  readonly branch: string;
  readonly baseCommitSha: string;
  readonly evaluation: Evaluation;
  readonly prNumber: number;
  readonly prUrl: string;
}

function gateProblem(report: GateReport): ValidationProblem {
  return new ValidationProblem(report.findings.map((item) => ({ path: item.path, code: item.rule, message: `factory.rules.${item.category}` })));
}

/** Transient publish failures: the proposal goes back to `approved` (with the code) and may be retried. */
const RETRYABLE_CODES: readonly string[] = ["clone_failed", "push_failed", "repository_unavailable", "git_secret_unavailable", "hosting_failed", "hosting_unauthorized", "factory_busy"];

function policyOf(target: JobTarget): BranchPolicy {
  return { productionBranch: target.repository.productionBranch, integrationBranch: target.repository.integrationBranch };
}

@Injectable()
export class PrGovernanceService {
  constructor(
    private readonly factory: McpFactoryService,
    private readonly runner: GenerationRunner,
    private readonly gates: ProposalGates,
    private readonly decisions: PrGovernanceRepository,
    private readonly catalog: McpCatalogService,
    private readonly audit: AuditService,
    private readonly ids: SystemIdGenerator,
    @Inject(GIT_WORKSPACE_PORT) private readonly git: GitWorkspacePort,
    @Inject(GIT_HOSTING_PORT) private readonly hosting: GitHostingPort,
    @Inject(BRANCH_NAMER) private readonly namer: FeatureBranchNamer,
  ) {}

  /** Four-eyes decision on a generated proposal; the decision row is append-only. */
  async decide(tenant: TenantContext, id: string, decision: { readonly outcome: "approved" | "rejected"; readonly reason: string }): Promise<DecisionView> {
    const proposal = await this.factory.require(tenant, "mcp_factory:aprobar", id);
    if (proposal.requestedById === tenant.actorId) throw new ForbiddenException({ reason: "four_eyes" });
    const approvedById = decision.outcome === "approved" ? tenant.actorId : null;
    if (!(await this.factory.transition(id, ["pending_approval"], { status: decision.outcome, approvedById }))) {
      throw new ConflictException({ reason: "invalid_state" });
    }
    await this.decisions.record({ id: this.ids.uuid(), proposalId: id, customerId: proposal.customerId, decision: decision.outcome, decidedById: tenant.actorId, reason: decision.reason });
    return { ...toProposalView(await this.factory.reload(id)), reason: decision.reason };
  }

  /** Approved proposal -> fresh clone of master -> gates again -> feature branch -> PR to testing. */
  async publish(tenant: TenantContext, id: string): Promise<PublishView> {
    const proposal = await this.factory.require(tenant, "mcp_factory:publicar", id);
    if (proposal.status === "pr_open") throw new ConflictException({ reason: "already_published" });
    if (proposal.status !== "approved") throw new ConflictException({ reason: "approval_required" });
    if (!(await this.factory.transition(id, ["approved"], { status: "publishing" }))) throw new ConflictException({ reason: "invalid_state" });
    try {
      const published = await this.runner.exclusive(proposal.id, () => this.push(proposal));
      await this.complete(proposal, published);
      return {
        id,
        customerId: proposal.customerId,
        prNumber: published.prNumber,
        prUrl: published.prUrl,
        baseBranch: published.target.repository.productionBranch,
        featureBranch: published.branch,
        targetBranch: published.target.repository.integrationBranch,
        baseCommitSha: published.baseCommitSha,
      };
    } catch (error) {
      throw await this.publishFailed(tenant, proposal, error);
    }
  }

  private async push(proposal: ProposalRow): Promise<Published> {
    const target = await this.runner.target(proposal);
    this.hosting.assertSupported(target.url);
    const workspace = await this.git.open({ url: target.url, branch: target.repository.productionBranch, token: target.gitToken });
    try {
      if (proposal.diffText === null) throw new GenerationFailure("diff_unavailable");
      await workspace.applyPatch(proposal.diffText);
      const evaluation = await this.gates.evaluate(workspace, gateSpec(proposal, target.repository));
      if (!evaluation.report.isPassed) throw new GateBlocked(evaluation);
      const branch = this.namer.name(proposal.id, proposal.toolName);
      assertPushAllowed(branch, policyOf(target));
      const body = await this.body(proposal, { workspace, evaluation, target });
      const title = commitTitle({ proposalId: proposal.id, mode: gateSpec(proposal, target.repository).mode, toolName: proposal.toolName });
      await workspace.publish({ branch, message: title, policy: policyOf(target), committedAt: proposal.createdAt });
      const base = target.repository.integrationBranch;
      const pr = await this.hosting.openPullRequest({ repositoryUrl: target.url, token: target.gitToken, head: branch, base, title, body });
      return { target, branch, baseCommitSha: workspace.baseCommitSha, evaluation, prNumber: pr.number, prUrl: pr.url };
    } finally {
      await workspace.dispose();
    }
  }

  private async body(proposal: ProposalRow, context: { workspace: Workspace; evaluation: Evaluation; target: JobTarget }): Promise<string> {
    const spec = gateSpec(proposal, context.target.repository);
    const main = `tools/custom/${proposal.toolName ?? ""}.ts`;
    const toolSource = spec.mode === "mcp_custom_tool" ? await context.workspace.readFile(main) : null;
    const body = prBody({
      proposalId: proposal.id,
      mode: spec.mode,
      toolName: proposal.toolName,
      riskTier: proposal.riskTier,
      prompt: proposal.prompt,
      baseBranch: context.target.repository.productionBranch,
      baseCommitSha: context.workspace.baseCommitSha,
      targetBranch: context.target.repository.integrationBranch,
      files: context.evaluation.staged.files.map((file) => file.path),
      report: context.evaluation.report,
      toolSource,
      correlationId: proposal.correlationId,
      typeCheck: context.evaluation.verification,
    });
    if (hasCredential(body)) throw new GenerationFailure("pr_body_rejected");
    return body;
  }

  private async complete(proposal: ProposalRow, published: Published): Promise<void> {
    const { report } = published.evaluation;
    await this.factory.transition(proposal.id, ["publishing"], {
      status: "pr_open",
      errorCode: null,
      prNumber: published.prNumber,
      prUrl: published.prUrl,
      featureBranch: published.branch,
      baseCommitSha: published.baseCommitSha,
      contractReport: report,
    });
    if (proposal.mode !== "mcp_custom_tool" || proposal.toolName === null) return;
    await this.catalog.registerFromProposal({
      repository: published.target.repository,
      toolName: proposal.toolName,
      category: "custom",
      riskTier: gateSpec(proposal, published.target.repository).riskTier,
      sourceFilePath: `tools/custom/${proposal.toolName}.ts`,
      templateVersion: GOLDEN_TEMPLATE_VERSION,
      compliance: { ...report.compliance },
      isCompliant: report.isPassed && Object.values(report.compliance).every(Boolean),
      prUrl: published.prUrl,
      featureBranch: published.branch,
    });
  }

  /** Records the outcome of a failed publish and returns the HTTP error to throw. */
  private async publishFailed(tenant: TenantContext, proposal: ProposalRow, error: unknown): Promise<Error> {
    if (error instanceof ProtectedBranchError) {
      await this.factory.transition(proposal.id, ["publishing"], { status: "approved" });
      await this.audit.record({
        eventKey: "pr_governance.protected_branch_blocked",
        result: "denied",
        actorId: tenant.actorId,
        subjectId: proposal.repositoryId,
        customerId: proposal.customerId,
        entityType: "Repository",
        correlationId: tenant.correlationId,
        metadata: { customerId: proposal.customerId, repositoryId: proposal.repositoryId, attemptedBranch: error.attemptedBranch },
      });
      return new ConflictException({ reason: "protected_branch" });
    }
    if (error instanceof GateBlocked) {
      await this.factory.transition(proposal.id, ["publishing"], { status: "gate_failed", contractReport: error.evaluation.report });
      for (const event of gateAuditEvents(error.evaluation.report)) await this.runner.record(proposal, { ...event, result: "denied" });
      return gateProblem(error.evaluation.report);
    }
    const isCoded = error instanceof GenerationFailure || error instanceof WorkspaceError || error instanceof HostingError || error instanceof FactoryBusyError;
    const errorCode = isCoded ? error.code : "hosting_failed";
    const isRetryable = RETRYABLE_CODES.includes(errorCode);
    await this.factory.transition(proposal.id, ["publishing"], { status: isRetryable ? "approved" : "failed", errorCode });
    return new BadGatewayException({ reason: isRetryable ? "publish_retryable" : "hosting_failed" });
  }
}

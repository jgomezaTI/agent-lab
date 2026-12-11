import { createHash } from "node:crypto";
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OnEvent } from "@nestjs/event-emitter";
import type { RiskTier } from "@agentlab/contracts/catalog";
import { normalizedGitUrl, type RepositoryView } from "@agentlab/contracts/clients";
import { GOLDEN_WRAPPER_PATH, MAX_DIFF_LENGTH, type ProposalMode } from "@agentlab/contracts/mcp-factory";
import { AuditService } from "../audit/index.js";
import { ProductsService, RepositoriesService } from "../clients/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { UnitOfWork } from "../prisma/index.js";
import { VaultService } from "../vault/index.js";
import { FactorySlots } from "./factory-slots.service.js";
import { FactoryBusyError, STALE_JOB_MS, STALE_SWEEP_INTERVAL_MS } from "./factory-slots.token.js";
import { gateAuditEvents, ProposalGates, type Evaluation } from "./gate-pipeline.service.js";
import { buildPrompt, parseOutput } from "./generation-prompt.service.js";
import { WorkspaceError, GIT_WORKSPACE_PORT, type GitWorkspacePort, type Workspace } from "./git-workspace.token.js";
import { LLM_PORT, type LlmPort } from "./llm.token.js";
import { McpFactoryRepository, type ProposalRow } from "./mcp-factory.repository.js";

/** Event emitted after the intake transaction commits. */
export const PROPOSAL_QUEUED = "mcp_factory.proposal_queued";
const SYSTEM_ACTOR = "system:mcp-factory";

export class GenerationFailure extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "GenerationFailure";
  }
}

/** Repository + credentials for one job. The tokens stay in memory for the job only. */
export interface JobTarget {
  readonly repository: RepositoryView;
  readonly url: string;
  readonly gitToken: string | null;
}

interface Generated {
  readonly evaluation: Evaluation;
  readonly baseCommitSha: string;
  readonly model: string;
}

function failureCode(error: unknown): string {
  if (error instanceof GenerationFailure || error instanceof WorkspaceError || error instanceof FactoryBusyError) return error.code;
  return "internal_error";
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

/** Artifact metadata for added/modified text files (never the content itself). */
export function artifactsOf(evaluation: Evaluation, newId: () => string): { id: string; filePath: string; changeType: string; linesAdded: number; linesRemoved: number; sha256: string }[] {
  return evaluation.staged.files
    .filter((file) => file.content !== null && (file.changeType === "added" || file.changeType === "modified"))
    .map((file) => ({ id: newId(), filePath: file.path, changeType: file.changeType, linesAdded: file.linesAdded, linesRemoved: file.linesRemoved, sha256: sha256(file.content ?? "") }));
}

/** Evidence of what was (and was not) verified on the API host. */
export function validationReport(evaluation: Evaluation): Record<string, string> {
  return {
    typeCheck: evaluation.verification ?? "not_applicable",
    syntaxCheck: "skipped_no_toolchain",
    generatedTests: "not_executed_client_ci",
  };
}

/** Diff stored for review; dropped when it carries a credential or exceeds the cap. */
export function storableDiff(evaluation: Evaluation): string | null {
  const hasSecret = evaluation.report.findings.some((item) => item.category === "secret");
  return hasSecret || evaluation.staged.diffText.length > MAX_DIFF_LENGTH ? null : evaluation.staged.diffText;
}

/** Background generation: clone master, ask LiteLLM, run the gates, persist the report. Never pushes. */
@Injectable()
export class GenerationRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private sweepTimer: NodeJS.Timeout | null = null;
  /** Proposals this instance is working on (queued for a slot or running): never swept as stale. */
  private readonly live = new Set<string>();

  constructor(
    private readonly proposals: McpFactoryRepository,
    private readonly repositories: RepositoriesService,
    private readonly products: ProductsService,
    private readonly vault: VaultService,
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    @Inject(GIT_WORKSPACE_PORT) private readonly git: GitWorkspacePort,
    private readonly gates: ProposalGates,
    private readonly audit: AuditService,
    private readonly unitOfWork: UnitOfWork,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
    private readonly config: ConfigService,
    private readonly slots: FactorySlots,
  ) {}

  /**
   * Recovery sweep: work interrupted by a restart is failed, never resumed or retried. Only rows
   * untouched for STALE_JOB_MS count, so live jobs of another instance are left alone. The sweep runs
   * at boot and then every STALE_SWEEP_INTERVAL_MS, so rows a fast restart left behind stop blocking
   * their tool once they are stale, without waiting for another boot.
   */
  async onApplicationBootstrap(): Promise<void> {
    await this.sweepStale();
    this.sweepTimer = setInterval(() => {
      this.sweepStale().catch((error: unknown) => {
        Logger.error({ event: "mcp_factory.sweep_failed", error: error instanceof Error ? error.name : "unknown" }, "GenerationRunner");
      });
    }, STALE_SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  private async sweepStale(): Promise<void> {
    for (const proposal of await this.proposals.findInFlight(new Date(this.clock.now() - STALE_JOB_MS))) {
      if (this.live.has(proposal.id)) continue;
      if (await this.proposals.transition(proposal.id, ["queued", "generating", "publishing"], { status: "failed", errorCode: "interrupted" })) {
        await this.record(proposal, { eventKey: "mcp_factory.generation_failed", result: "failure", metadata: { errorCode: "interrupted", durationMs: "0" } });
      }
    }
  }

  @OnEvent(PROPOSAL_QUEUED, { async: true, promisify: true })
  async handle(event: { readonly proposalId: string }): Promise<void> {
    if (!(await this.proposals.transition(event.proposalId, ["queued"], { status: "generating" }))) return;
    const proposal = await this.proposals.findLive(event.proposalId);
    if (proposal === null) return;
    const started = this.clock.now();
    this.live.add(proposal.id);
    try {
      const generated = await this.slots.run(() => this.generate(proposal));
      await this.complete(proposal, generated, String(this.clock.now() - started));
    } catch (error) {
      const errorCode = failureCode(error);
      if (errorCode === "internal_error") Logger.error({ event: "mcp_factory.generation_crashed", proposalId: proposal.id, error: error instanceof Error ? error.name : "unknown" }, "GenerationRunner");
      await this.proposals.update(proposal.id, { status: "failed", errorCode });
      await this.record(proposal, { eventKey: "mcp_factory.generation_failed", result: "failure", metadata: { errorCode, durationMs: String(this.clock.now() - started) } });
    } finally {
      this.live.delete(proposal.id);
    }
  }

  /** Runs a publish under the same concurrency cap as generation; the proposal is not swept while it waits or runs. */
  async exclusive<T>(proposalId: string, work: () => Promise<T>): Promise<T> {
    this.live.add(proposalId);
    try {
      return await this.slots.run(work);
    } finally {
      this.live.delete(proposalId);
    }
  }

  /** Repository and git credential for a background job (generation or publish). */
  async target(proposal: ProposalRow): Promise<JobTarget> {
    const repository = await this.repositories.findActiveForJob(proposal.repositoryId);
    const url = repository === null ? null : normalizedGitUrl(repository.gitUrl);
    if (repository === null || url === null) throw new GenerationFailure("repository_unavailable");
    if (repository.secretRefId === null) return { repository, url, gitToken: null };
    const credential = await this.vault.revealForGit(repository.secretRefId, repository.customerId, repository.gitUrl);
    if (credential.kind !== "token") throw new GenerationFailure("git_secret_unavailable");
    return { repository, url, gitToken: credential.token };
  }

  private async llmKey(customerId: string): Promise<string> {
    const baseUrl = this.config.get<string>("AGENTLAB_LLM_BASE_URL") ?? "";
    const model = this.config.get<string>("AGENTLAB_LLM_MODEL") ?? "";
    if (baseUrl === "" || model === "") throw new GenerationFailure("llm_not_configured");
    const credential = await this.vault.revealProviderSecret(customerId, "litellm_api_key", baseUrl);
    if (credential.kind !== "token") throw new GenerationFailure("llm_secret_unavailable");
    return credential.token;
  }

  private async generate(proposal: ProposalRow): Promise<Generated> {
    const apiKey = await this.llmKey(proposal.customerId);
    const target = await this.target(proposal);
    const product = await this.products.requireOwned(proposal.productId, proposal.customerId);
    const workspace = await this.git.open({ url: target.url, branch: target.repository.productionBranch, token: target.gitToken });
    try {
      const tracked = await workspace.trackedFiles();
      const mode = proposal.mode as ProposalMode;
      if (mode === "mcp_custom_tool" && !tracked.has(GOLDEN_WRAPPER_PATH)) throw new GenerationFailure("golden_wrapper_missing");
      const wrapperSource = mode === "mcp_custom_tool" ? await workspace.readFile(GOLDEN_WRAPPER_PATH) : null;
      const prompt = buildPrompt({
        mode,
        customerSlug: product.slug,
        stackType: product.stackType,
        toolName: proposal.toolName,
        riskTier: proposal.riskTier,
        prompt: proposal.prompt,
        wrapperSource,
        allowedPaths: target.repository.allowedPaths,
        repoFiles: [...tracked],
      });
      const completion = await this.llm.complete({ apiKey, ...prompt }).catch(() => {
        throw new GenerationFailure("llm_failed");
      });
      await this.applyOutput(workspace, mode, completion.text);
      const evaluation = await this.gates.evaluate(workspace, gateSpec(proposal, target.repository));
      return { evaluation, baseCommitSha: workspace.baseCommitSha, model: completion.model };
    } finally {
      await workspace.dispose();
    }
  }

  private async applyOutput(workspace: Workspace, mode: ProposalMode, text: string): Promise<void> {
    const output = parseOutput(mode, text);
    if (output === null) throw new GenerationFailure("malformed_output");
    if (output.kind === "files") await workspace.writeFiles(output.files).catch(() => Promise.reject(new GenerationFailure("patch_rejected")));
    else await workspace.applyPatch(output.patch);
  }

  private async complete(proposal: ProposalRow, generated: Generated, durationMs: string): Promise<void> {
    const { evaluation } = generated;
    const status = evaluation.report.isPassed ? "pending_approval" : "gate_failed";
    await this.unitOfWork.run(async () => {
      await this.proposals.update(proposal.id, {
        status,
        baseCommitSha: generated.baseCommitSha,
        diffText: storableDiff(evaluation),
        contractReport: evaluation.report,
        validationReport: validationReport(evaluation),
      });
      await this.proposals.addArtifacts(proposal.id, artifactsOf(evaluation, () => this.ids.uuid()));
      if (evaluation.report.isPassed) {
        const fileCount = String(evaluation.staged.files.length);
        await this.record(proposal, { eventKey: "mcp_factory.generation_succeeded", result: "success", metadata: { mode: proposal.mode, fileCount, model: generated.model, durationMs } });
      }
      for (const event of gateAuditEvents(evaluation.report)) await this.record(proposal, { ...event, result: "denied" });
    });
  }

  /** Worker-written audit row (actor `system:mcp-factory`, the request's correlation id). */
  async record(proposal: ProposalRow, event: { eventKey: string; result: "success" | "failure" | "denied"; metadata: Readonly<Record<string, string>> }): Promise<void> {
    await this.audit.record({
      eventKey: event.eventKey,
      result: event.result,
      actorId: SYSTEM_ACTOR,
      subjectId: proposal.id,
      customerId: proposal.customerId,
      entityType: "ChangeProposal",
      correlationId: proposal.correlationId,
      metadata: { customerId: proposal.customerId, proposalId: proposal.id, ...event.metadata },
    });
  }
}

export function gateSpec(proposal: ProposalRow, repository: RepositoryView): { mode: ProposalMode; toolName: string | null; riskTier: RiskTier; allowedPaths: readonly string[]; forbiddenPaths: readonly string[] } {
  return {
    mode: proposal.mode as ProposalMode,
    toolName: proposal.toolName,
    riskTier: proposal.riskTier as RiskTier,
    allowedPaths: repository.allowedPaths,
    forbiddenPaths: repository.forbiddenPaths,
  };
}

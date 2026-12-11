import { Injectable, NotFoundException } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { RiskTier } from "@agentlab/contracts/catalog";
import {
  FACTORY_MESSAGES,
  type ArtifactView,
  type GateReport,
  type ProposalAccepted,
  type ProposalCreate,
  type ProposalDetailView,
  type ProposalListQuery,
  type ProposalMode,
  type ProposalStatus,
  type ProposalView,
} from "@agentlab/contracts/mcp-factory";
import type { Page } from "@agentlab/contracts/pagination";
import { pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { maskPiiText } from "../audit/index.js";
import { ensureCustomer, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { RepositoriesService } from "../clients/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { hasCredential } from "./content-scan.guard.js";
import { PROPOSAL_QUEUED } from "./generation.service.js";
import { McpFactoryRepository, type ArtifactRow, type ProposalRow, type ProposalUpdate } from "./mcp-factory.repository.js";

const VIEW = "mcp_factory:ver";
const REPO_ROLE_FOR_MODE: Readonly<Record<ProposalMode, string>> = { mcp_custom_tool: "mcp_server", product_repo_change: "product_app" };

export type { ProposalRow };

export function toProposalView(row: ProposalRow): ProposalView {
  return {
    id: row.id,
    customerId: row.customerId,
    productId: row.productId,
    repositoryId: row.repositoryId,
    mode: row.mode as ProposalMode,
    toolName: row.toolName,
    riskTier: row.riskTier as RiskTier,
    status: row.status as ProposalStatus,
    baseBranch: row.baseBranch,
    targetBranch: row.targetBranch,
    baseCommitSha: row.baseCommitSha,
    featureBranch: row.featureBranch,
    errorCode: row.errorCode,
    prNumber: row.prNumber,
    prUrl: row.prUrl,
    requestedById: row.requestedById,
    approvedById: row.approvedById,
    createdAt: row.createdAt.toISOString(),
  };
}

function toArtifactView(row: ArtifactRow): ArtifactView {
  return { ...row, changeType: row.changeType === "added" ? "added" : "modified" };
}

function problem(path: string, message: string): ValidationProblem {
  return new ValidationProblem([{ path, code: "custom", message }]);
}

function listFilters(tenant: TenantContext, query: ProposalListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, VIEW, "ChangeProposal")];
  if (query.customerId !== undefined) {
    ensureCustomer(tenant, VIEW, query.customerId);
    filters.push({ customerId: query.customerId });
  }
  if (query.repositoryId !== undefined) filters.push({ repositoryId: query.repositoryId });
  if (query.mode !== undefined) filters.push({ mode: query.mode });
  if (query.status !== undefined) filters.push({ status: query.status });
  return filters;
}

@Injectable()
export class McpFactoryService {
  constructor(
    private readonly proposals: McpFactoryRepository,
    private readonly repositories: RepositoriesService,
    private readonly ids: SystemIdGenerator,
    private readonly events: EventEmitter2,
  ) {}

  /** Intake only: validates, stores `queued`, and hands the work to the background runner. */
  async create(tenant: TenantContext, input: ProposalCreate): Promise<ProposalAccepted> {
    ensureCustomer(tenant, "mcp_factory:crear", input.customerId);
    const repository = await this.repositories.requireActive(tenant, "mcp_factory:crear", input.repositoryId);
    if (repository.customerId !== input.customerId) throw problem("repositoryId", "mcpCatalog.validation.repositoryMismatch");
    if (repository.productId !== input.productId) throw problem("productId", "repos.validation.productMismatch");
    if (repository.repoRole !== REPO_ROLE_FOR_MODE[input.mode]) throw problem("repositoryId", FACTORY_MESSAGES.repositoryRole.i18nKey);
    if (hasCredential(input.prompt)) throw problem("prompt", FACTORY_MESSAGES.promptCredential.i18nKey);
    const row = await this.proposals
      .create({
        id: this.ids.uuid(),
        customerId: input.customerId,
        productId: input.productId,
        repositoryId: input.repositoryId,
        mode: input.mode,
        prompt: maskPiiText(input.prompt),
        toolName: input.mode === "mcp_custom_tool" ? (input.toolName ?? null) : null,
        riskTier: input.riskTier,
        baseBranch: repository.productionBranch,
        targetBranch: repository.integrationBranch,
        correlationId: tenant.correlationId,
        requestedById: tenant.actorId,
      })
      .catch((error: unknown) => rethrowConflict(error, "proposal_exists"));
    this.events.emit(PROPOSAL_QUEUED, { proposalId: row.id });
    return { id: row.id, customerId: row.customerId, status: "queued", mode: input.mode, repositoryId: row.repositoryId, riskTier: input.riskTier };
  }

  async list(tenant: TenantContext, query: ProposalListQuery): Promise<Page<ProposalView>> {
    const { rows, total } = await this.proposals.page({ where: { AND: listFilters(tenant, query) }, ...pageWindow(query) });
    return toPage(rows.map(toProposalView), total, query);
  }

  async detail(tenant: TenantContext, id: string): Promise<ProposalDetailView> {
    const row = await this.require(tenant, VIEW, id);
    const artifacts = await this.proposals.artifacts(id);
    return {
      ...toProposalView(row),
      prompt: row.prompt,
      diffText: row.diffText,
      report: (row.contractReportJson ?? null) as GateReport | null,
      artifacts: artifacts.map(toArtifactView),
    };
  }

  /** Live proposal in the tenant scope for `permission`; 404 when missing or foreign. */
  async require(tenant: TenantContext, permission: string, id: string): Promise<ProposalRow> {
    const row = await this.proposals.findLive(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, permission, row.customerId);
    return row;
  }

  /** Compare-and-set status change used by governance (approve, reject, publish). */
  transition(id: string, from: readonly ProposalStatus[], change: ProposalUpdate & { status: ProposalStatus }): Promise<boolean> {
    return this.proposals.transition(id, from, change);
  }

  async reload(id: string): Promise<ProposalRow> {
    const row = await this.proposals.findLive(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    return row;
  }
}

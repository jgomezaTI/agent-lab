import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { CONTRACT_CHECK_KEYS, canTransition } from "@agentlab/contracts/catalog";
import type { ContractCompliance, LifecycleStatus, McpToolView, RiskTier, ToolCategory, ToolListQuery, ToolRegister, ToolStatusChange } from "@agentlab/contracts/catalog";
import type { Page } from "@agentlab/contracts/pagination";
import { pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensureRecord, scopeWhere } from "../authz/index.js";
import type { TenantContext } from "../authz/index.js";
import { RepositoriesService } from "../clients/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { LIVE_OWNERS, McpCatalogRepository } from "./mcp-catalog.repository.js";
import type { ToolRow } from "./mcp-catalog.repository.js";

/** A tool found by the static scanner, before persistence. */
export interface DiscoveredTool {
  readonly toolName: string;
  readonly category: ToolCategory;
  readonly riskTier: RiskTier;
  readonly sourceFilePath: string;
  readonly templateVersion: string | null;
  readonly compliance: Record<string, boolean>;
  readonly isCompliant: boolean;
}

/** Status change result with the previous status for the audit metadata. */
export type ToolStatusView = McpToolView & { readonly fromStatus: LifecycleStatus };

/** A tool introduced by a governed PR (015): the catalog row follows the PR. */
export interface ProposedTool extends DiscoveredTool {
  readonly repository: { readonly id: string; readonly customerId: string; readonly productId: string };
  readonly prUrl: string;
  readonly featureBranch: string;
}

function compliance(raw: unknown, isCompliant: boolean): ContractCompliance {
  const source = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  const checks = Object.fromEntries(CONTRACT_CHECK_KEYS.map((key) => [key, source[key] === true]));
  return { ...(checks as Record<(typeof CONTRACT_CHECK_KEYS)[number], boolean>), isCompliant };
}

export function toToolView(row: ToolRow): McpToolView {
  return {
    id: row.id,
    customerId: row.customerId,
    productId: row.productId,
    repositoryId: row.repositoryId,
    toolName: row.toolName,
    category: row.category as ToolCategory,
    riskTier: row.riskTier as RiskTier,
    lifecycleStatus: row.lifecycleStatus as LifecycleStatus,
    templateVersion: row.templateVersion,
    sourceFilePath: row.sourceFilePath,
    contractCompliance: compliance(row.contractComplianceJson, row.isCompliant),
    prUrl: row.prUrl,
    featureBranch: row.featureBranch,
    approvedById: row.approvedById,
    createdAt: row.createdAt.toISOString(),
  };
}

function listFilters(tenant: TenantContext, query: ToolListQuery): unknown[] {
  const filters: unknown[] = [scopeWhere(tenant, "herramientas_mcp:ver", "McpToolRecord"), { deletedAt: null }, LIVE_OWNERS];
  if (query.customerId !== undefined) {
    ensureCustomer(tenant, "herramientas_mcp:ver", query.customerId);
    filters.push({ customerId: query.customerId });
  }
  if (query.lifecycleStatus !== undefined) filters.push({ lifecycleStatus: query.lifecycleStatus });
  if (query.category !== undefined) filters.push({ category: query.category });
  if (query.compliant !== undefined) filters.push({ isCompliant: query.compliant });
  return filters;
}

@Injectable()
export class McpCatalogService {
  constructor(
    private readonly tools: McpCatalogRepository,
    private readonly repositories: RepositoriesService,
    private readonly ids: SystemIdGenerator,
  ) {}

  async list(tenant: TenantContext, query: ToolListQuery): Promise<Page<McpToolView>> {
    const { rows, total } = await this.tools.page({ where: { AND: listFilters(tenant, query) }, ...pageWindow(query) });
    return toPage(rows.map(toToolView), total, query);
  }

  async register(tenant: TenantContext, input: ToolRegister): Promise<McpToolView> {
    ensureCustomer(tenant, "herramientas_mcp:crear", input.customerId);
    const repository = await this.repositories.requireActive(tenant, "herramientas_mcp:crear", input.repositoryId);
    if (repository.customerId !== input.customerId || repository.productId !== input.productId) {
      throw new ValidationProblem([{ path: "repositoryId", code: "custom", message: "mcpCatalog.validation.repositoryMismatch" }]);
    }
    const unchecked = Object.fromEntries(CONTRACT_CHECK_KEYS.map((key) => [key, false]));
    const row = await this.tools
      .create({ ...input, id: this.ids.uuid(), compliance: unchecked, isCompliant: false })
      .catch((error: unknown) => rethrowConflict(error, "tool_name_taken"));
    return toToolView(row);
  }

  async changeStatus(tenant: TenantContext, id: string, change: ToolStatusChange): Promise<ToolStatusView> {
    const found = await this.tools.findById(id);
    if (found === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, "herramientas_mcp:cambiar_estado", found.customerId);
    const row = await this.tools.findLive(id);
    if (row === null) throw new NotFoundException({ reason: "not_found" });
    const fromStatus = row.lifecycleStatus as LifecycleStatus;
    if (!canTransition(fromStatus, change.toStatus)) throw new ConflictException({ reason: "invalid_transition" });
    const update: { lifecycleStatus: string; prUrl?: string; approvedById?: string } = { lifecycleStatus: change.toStatus };
    if (change.prUrl !== undefined) update.prUrl = change.prUrl;
    if (change.toStatus === "approved") update.approvedById = tenant.actorId;
    return { ...toToolView(await this.tools.setStatus(id, update)), fromStatus };
  }

  /**
   * Upserts the tool of a published proposal and moves it to `pr_open` when the lifecycle allows it
   * (a tool already in testing or later keeps its status; only PR metadata and compliance change).
   */
  async registerFromProposal(tool: ProposedTool): Promise<McpToolView> {
    const { repository, prUrl, featureBranch, ...found } = tool;
    const write = { ...found, id: this.ids.uuid(), customerId: repository.customerId, productId: repository.productId, repositoryId: repository.id };
    const existing = (await this.tools.listActive(repository.id)).find((row) => row.toolName === tool.toolName);
    const row = existing === undefined ? await this.tools.create(write) : await this.tools.refresh(existing.id, write);
    const from = row.lifecycleStatus as LifecycleStatus;
    const lifecycleStatus = canTransition(from, "pr_open") ? "pr_open" : from;
    return toToolView(await this.tools.setStatus(row.id, { lifecycleStatus, prUrl, featureBranch }));
  }

  /** Upserts scanner findings for one repository. Returns the tools that did not exist before. */
  async upsertDiscovered(
    repository: { id: string; customerId: string; productId: string },
    found: readonly DiscoveredTool[],
  ): Promise<McpToolView[]> {
    const created: McpToolView[] = [];
    if (found.length === 0) return created;
    const live = new Map((await this.tools.listActive(repository.id)).map((row) => [row.toolName, row]));
    for (const tool of found) {
      const write = { ...tool, id: this.ids.uuid(), customerId: repository.customerId, productId: repository.productId, repositoryId: repository.id };
      const existing = live.get(tool.toolName);
      if (existing === undefined) created.push(toToolView(await this.tools.create(write)));
      else await this.tools.refresh(existing.id, write);
    }
    return created;
  }
}

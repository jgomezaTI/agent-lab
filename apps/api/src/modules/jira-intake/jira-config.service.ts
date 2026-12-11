import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { INTEGRATION_MESSAGES, webhookPath } from "@agentlab/contracts/integrations";
import type {
  ConnectionCreate,
  ConnectionListQuery,
  DeliveryListQuery,
  DeliveryStatus,
  DeliveryView,
  JiraConnectionView,
  RoutingRuleCreate,
  RoutingRuleListQuery,
  RoutingRuleView,
  VaultBackend,
  VaultStatusView,
} from "@agentlab/contracts/integrations";
import type { ProposalMode } from "@agentlab/contracts/mcp-factory";
import type { Page } from "@agentlab/contracts/pagination";
import { pageWindow, rethrowConflict, toPage } from "../../http/page.js";
import { ValidationProblem } from "../../http/problem.js";
import { ensureCustomer, ensureRecord, scopeWhere, type TenantContext } from "../authz/index.js";
import { RepositoriesService } from "../clients/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { VaultService } from "../vault/index.js";
import { JiraIntakeRepository, type ConnectionRow, type DeliveryRow, type RuleRow } from "./jira-intake.repository.js";

const VIEW = "integraciones:ver";
const CONFIGURE = "integraciones:configurar";
const SUBJECT = "JiraRoutingRule";
const REPO_ROLE_FOR_MODE: Readonly<Record<ProposalMode, string>> = { mcp_custom_tool: "mcp_server", product_repo_change: "product_app" };

function toConnectionView(row: ConnectionRow): JiraConnectionView {
  return {
    id: row.id,
    customerId: row.customerId,
    siteUrl: row.siteUrl,
    apiCredentialRefId: row.apiCredentialRefId,
    webhookSecretRefId: row.webhookSecretRefId,
    webhookPath: webhookPath(row.id),
    createdAt: row.createdAt.toISOString(),
  };
}

function toRuleView(row: RuleRow): RoutingRuleView {
  return { ...row, defaultMode: row.defaultMode as ProposalMode, createdAt: row.createdAt.toISOString() };
}

function toDeliveryView(row: DeliveryRow): DeliveryView {
  return {
    id: row.id,
    customerId: row.customerId,
    deliveryId: row.deliveryId,
    jiraIssueKey: row.jiraIssueKey,
    status: row.status as DeliveryStatus,
    proposalId: row.proposalId,
    jiraCommentId: row.jiraCommentId,
    errorCode: row.errorCode,
    correlationId: row.correlationId,
    createdAt: row.createdAt.toISOString(),
  };
}

function problem(path: string, message: string): ValidationProblem {
  return new ValidationProblem([{ path, code: "custom", message }]);
}

/** Tenant `where` (customers in scope for `permission`) plus an optional customer filter (403 outside the scope). */
function scoped(tenant: TenantContext, permission: string, filters: { customerId?: string | undefined }): unknown[] {
  const where: unknown[] = [scopeWhere(tenant, permission, SUBJECT)];
  if (filters.customerId !== undefined) {
    ensureCustomer(tenant, permission, filters.customerId);
    where.push({ customerId: filters.customerId });
  }
  return where;
}

/** Connections, routing rules, delivery history and the active secret store, per tenant. */
@Injectable()
export class JiraConfigService {
  constructor(
    private readonly repository: JiraIntakeRepository,
    private readonly repositories: RepositoriesService,
    private readonly vault: VaultService,
    private readonly ids: SystemIdGenerator,
    private readonly clock: SystemClock,
    private readonly config: ConfigService,
  ) {}

  async connections(tenant: TenantContext, query: ConnectionListQuery): Promise<Page<JiraConnectionView>> {
    const { rows, total } = await this.repository.connections({ where: { AND: scoped(tenant, VIEW, query) }, ...pageWindow(query) });
    return toPage(rows.map(toConnectionView), total, query);
  }

  /** Both secrets must be live secrets of the same customer: the API credential bound to the site host, the webhook secret inbound-only. */
  async createConnection(tenant: TenantContext, input: ConnectionCreate): Promise<JiraConnectionView> {
    ensureCustomer(tenant, CONFIGURE, input.customerId);
    await this.vault.assertBoundUsable({ secretRefId: input.apiCredentialRefId, customerId: input.customerId, providerType: "jira_api_token", url: input.siteUrl }, "apiCredentialRefId");
    await this.vault.assertBoundUsable({ secretRefId: input.webhookSecretRefId, customerId: input.customerId, providerType: "jira_webhook_secret" }, "webhookSecretRefId");
    const row = await this.repository
      .createConnection({ ...input, id: this.ids.uuid(), createdById: tenant.actorId })
      .catch((error: unknown) => rethrowConflict(error, "connection_exists"));
    return toConnectionView(row);
  }

  /** Soft delete; refused (409) while the customer still has live routing rules. */
  async deleteConnection(tenant: TenantContext, id: string): Promise<JiraConnectionView> {
    const current = await this.repository.findConnection(id);
    if (current === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, CONFIGURE, current.customerId);
    if ((await this.repository.liveRuleCount(current.customerId)) > 0) throw new ConflictException({ reason: "connection_in_use", message: INTEGRATION_MESSAGES.connectionInUse.i18nKey });
    return toConnectionView(await this.repository.deleteConnection(id, { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId }));
  }

  async rules(tenant: TenantContext, query: RoutingRuleListQuery): Promise<Page<RoutingRuleView>> {
    const where = scoped(tenant, VIEW, query);
    if (query.jiraProjectKey !== undefined) where.push({ jiraProjectKey: query.jiraProjectKey });
    const { rows, total } = await this.repository.rules({ where: { AND: where }, ...pageWindow(query) });
    return toPage(rows.map(toRuleView), total, query);
  }

  /** The repository must be live, belong to the customer and product, and have the role the mode needs. */
  async createRule(tenant: TenantContext, input: RoutingRuleCreate): Promise<RoutingRuleView> {
    ensureCustomer(tenant, CONFIGURE, input.customerId);
    const repository = await this.repositories.requireActive(tenant, CONFIGURE, input.repositoryId);
    if (repository.customerId !== input.customerId || repository.productId !== input.productId) throw problem("repositoryId", INTEGRATION_MESSAGES.repositoryMismatch.i18nKey);
    if (repository.repoRole !== REPO_ROLE_FOR_MODE[input.defaultMode]) throw problem("repositoryId", INTEGRATION_MESSAGES.repositoryRole.i18nKey);
    const row = await this.repository.createRule({ ...input, id: this.ids.uuid() }).catch((error: unknown) => rethrowConflict(error, "rule_exists"));
    return toRuleView(row);
  }

  async deleteRule(tenant: TenantContext, id: string): Promise<RoutingRuleView> {
    const current = await this.repository.findRule(id);
    if (current === null) throw new NotFoundException({ reason: "not_found" });
    ensureRecord(tenant, CONFIGURE, current.customerId);
    return toRuleView(await this.repository.deleteRule(id, { deletedAt: new Date(this.clock.now()), deletedBy: tenant.actorId }));
  }

  async deliveries(tenant: TenantContext, query: DeliveryListQuery): Promise<Page<DeliveryView>> {
    const where = scoped(tenant, VIEW, query);
    if (query.status !== undefined) where.push({ status: query.status });
    const { rows, total } = await this.repository.deliveries({ where: { AND: where }, ...pageWindow(query) });
    return toPage(rows.map(toDeliveryView), total, query);
  }

  /** Backend and environment only: never a path, a value or a credential. */
  vaultStatus(): VaultStatusView {
    return {
      backend: this.config.get<VaultBackend>("VAULT_BACKEND") ?? "local_dev_encrypted",
      environment: this.config.get<string>("AGENTLAB_ENV") ?? "",
      isProduction: this.config.get<string>("NODE_ENV") === "production",
    };
  }
}

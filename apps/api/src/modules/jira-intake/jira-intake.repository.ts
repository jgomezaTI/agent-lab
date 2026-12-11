import { Injectable } from "@nestjs/common";
import type { Prisma } from "../../generated/prisma/client.js";
import { PrismaService } from "../prisma/index.js";

export interface ConnectionRow {
  id: string;
  customerId: string;
  siteUrl: string;
  apiCredentialRefId: string;
  webhookSecretRefId: string;
  createdAt: Date;
}

export interface RuleRow {
  id: string;
  customerId: string;
  jiraProjectKey: string;
  triggerLabel: string;
  productId: string;
  repositoryId: string;
  defaultMode: string;
  shouldAutoOpenDraftPr: boolean;
  createdAt: Date;
}

export interface DeliveryRow {
  id: string;
  customerId: string;
  connectionId: string;
  deliveryId: string;
  jiraIssueKey: string;
  status: string;
  ruleId: string | null;
  proposalId: string | null;
  jiraCommentId: string | null;
  errorCode: string | null;
  correlationId: string | null;
  createdAt: Date;
}

export type ConnectionWrite = Omit<ConnectionRow, "createdAt"> & { createdById: string };
export type RuleWrite = Omit<RuleRow, "createdAt">;
export type DeliveryWrite = Pick<DeliveryRow, "id" | "customerId" | "connectionId" | "deliveryId" | "jiraIssueKey" | "status" | "ruleId" | "correlationId">;
export type DeliveryUpdate = Partial<Pick<DeliveryRow, "status" | "proposalId" | "jiraCommentId" | "errorCode">>;
export interface PageArgs {
  where: unknown;
  skip: number;
  take: number;
  orderBy: Record<string, "asc" | "desc">;
}
export interface SoftDelete {
  deletedAt: Date;
  deletedBy: string;
}

const CONNECTION_SELECT = { id: true, customerId: true, siteUrl: true, apiCredentialRefId: true, webhookSecretRefId: true, createdAt: true } as const;
const RULE_SELECT = {
  id: true,
  customerId: true,
  jiraProjectKey: true,
  triggerLabel: true,
  productId: true,
  repositoryId: true,
  defaultMode: true,
  shouldAutoOpenDraftPr: true,
  createdAt: true,
} as const;
const DELIVERY_SELECT = {
  id: true,
  customerId: true,
  connectionId: true,
  deliveryId: true,
  jiraIssueKey: true,
  status: true,
  ruleId: true,
  proposalId: true,
  jiraCommentId: true,
  errorCode: true,
  correlationId: true,
  createdAt: true,
} as const;

/** Rows of a soft-deleted customer are hidden everywhere (connections, rules and deliveries stop with it). */
const LIVE = { deletedAt: null, customer: { deletedAt: null } } as const;
const LIVE_CUSTOMER = { customer: { deletedAt: null } } as const;

/** Persistence of the Jira intake. Only this module touches the three `jira_*` tables. */
@Injectable()
export class JiraIntakeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async connections(args: PageArgs): Promise<{ rows: ConnectionRow[]; total: number }> {
    const where = { AND: [args.where as Prisma.JiraConnectionWhereInput, LIVE] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.jiraConnection.findMany({ where, select: CONNECTION_SELECT, skip: args.skip, take: args.take, orderBy: args.orderBy }),
      this.prisma.jiraConnection.count({ where }),
    ]);
    return { rows, total };
  }

  /** Live connection of a live customer; `null` for unknown, deleted or orphaned ids. */
  findConnection(id: string): Promise<ConnectionRow | null> {
    return this.prisma.jiraConnection.findFirst({ where: { id, ...LIVE }, select: CONNECTION_SELECT });
  }

  createConnection(row: ConnectionWrite): Promise<ConnectionRow> {
    return this.prisma.jiraConnection.create({ data: row, select: CONNECTION_SELECT });
  }

  deleteConnection(id: string, change: SoftDelete): Promise<ConnectionRow> {
    return this.prisma.jiraConnection.update({ where: { id }, data: change, select: CONNECTION_SELECT });
  }

  /** Live connections whose API credential or webhook secret is `secretRefId` (runs in the revoke transaction). */
  liveConnectionsUsing(secretRefId: string): Promise<number> {
    return this.prisma.jiraConnection.count({ where: { deletedAt: null, OR: [{ apiCredentialRefId: secretRefId }, { webhookSecretRefId: secretRefId }] } });
  }

  liveRuleCount(customerId: string): Promise<number> {
    return this.prisma.jiraRoutingRule.count({ where: { customerId, deletedAt: null } });
  }

  async rules(args: PageArgs): Promise<{ rows: RuleRow[]; total: number }> {
    const where = { AND: [args.where as Prisma.JiraRoutingRuleWhereInput, LIVE] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.jiraRoutingRule.findMany({ where, select: RULE_SELECT, skip: args.skip, take: args.take, orderBy: args.orderBy }),
      this.prisma.jiraRoutingRule.count({ where }),
    ]);
    return { rows, total };
  }

  findRule(id: string): Promise<RuleRow | null> {
    return this.prisma.jiraRoutingRule.findFirst({ where: { id, ...LIVE }, select: RULE_SELECT });
  }

  /** Oldest live rule of the customer for the project whose label is one of the issue's labels. */
  matchRule(customerId: string, ticket: { projectKey: string; labels: readonly string[] }): Promise<RuleRow | null> {
    if (ticket.labels.length === 0) return Promise.resolve(null);
    return this.prisma.jiraRoutingRule.findFirst({
      where: { customerId, jiraProjectKey: ticket.projectKey, triggerLabel: { in: [...ticket.labels] }, ...LIVE },
      select: RULE_SELECT,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }

  createRule(row: RuleWrite): Promise<RuleRow> {
    return this.prisma.jiraRoutingRule.create({ data: row, select: RULE_SELECT });
  }

  deleteRule(id: string, change: SoftDelete): Promise<RuleRow> {
    return this.prisma.jiraRoutingRule.update({ where: { id }, data: change, select: RULE_SELECT });
  }

  async deliveries(args: PageArgs): Promise<{ rows: DeliveryRow[]; total: number }> {
    const where = { AND: [args.where as Prisma.JiraWebhookDeliveryWhereInput, LIVE_CUSTOMER] };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.jiraWebhookDelivery.findMany({ where, select: DELIVERY_SELECT, skip: args.skip, take: args.take, orderBy: args.orderBy }),
      this.prisma.jiraWebhookDelivery.count({ where }),
    ]);
    return { rows, total };
  }

  /** `INSERT … ON CONFLICT DO NOTHING` on (customer, issue, delivery): false when the delivery already exists. */
  async insertDelivery(row: DeliveryWrite): Promise<boolean> {
    const { count } = await this.prisma.jiraWebhookDelivery.createMany({ data: [row], skipDuplicates: true });
    return count === 1;
  }

  findDelivery(id: string): Promise<DeliveryRow | null> {
    return this.prisma.jiraWebhookDelivery.findUnique({ where: { id }, select: DELIVERY_SELECT });
  }

  updateDelivery(id: string, change: DeliveryUpdate): Promise<DeliveryRow> {
    return this.prisma.jiraWebhookDelivery.update({ where: { id }, data: change, select: DELIVERY_SELECT });
  }

  /**
   * Deliveries whose dispatch never finished (crash after the 202): `accepted` ones become `failed`,
   * `unmapped` ones keep their status; both get `errorCode`. Only rows untouched since `before`.
   */
  async failStale(before: Date, errorCode: string, exclude: readonly string[]): Promise<number> {
    const pending = { id: { notIn: [...exclude] }, jiraCommentId: null, errorCode: null, updatedAt: { lt: before } };
    const [accepted, unmapped] = await this.prisma.$transaction([
      this.prisma.jiraWebhookDelivery.updateMany({ where: { status: "accepted", ...pending }, data: { status: "failed", errorCode } }),
      this.prisma.jiraWebhookDelivery.updateMany({ where: { status: "unmapped", ...pending }, data: { errorCode } }),
    ]);
    return accepted.count + unmapped.count;
  }
}

import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { OnEvent } from "@nestjs/event-emitter";
import { proposalCreateSchema } from "@agentlab/contracts/mcp-factory";
import { ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import { systemTenantContext } from "../authz/index.js";
import { FactoryBusyError, FactorySlots, McpFactoryService } from "../mcp-factory/index.js";
import { SystemClock } from "../platform/index.js";
import { VaultService } from "../vault/index.js";
import { JIRA_CLIENT, JiraClientError, type JiraClient } from "./jira-client.token.js";
import { commentDocument, type CommentKind } from "./jira-comment.token.js";
import { JIRA_ACTOR, JIRA_DELIVERY_ACCEPTED, type DeliveryAccepted } from "./jira-intake.service.js";
import { JiraIntakeRepository, type ConnectionRow, type DeliveryRow } from "./jira-intake.repository.js";
import { defaultToolName, type ParsedTicket } from "./jira-ticket.service.js";

/** Bounded dispatch: at most 4 deliveries in flight, 100 waiting; beyond that the delivery fails (`queue_full`). */
export const JIRA_DISPATCH_SLOTS = Symbol("JIRA_DISPATCH_SLOTS");
export const JIRA_DISPATCH_CONCURRENCY = 4;
export const JIRA_DISPATCH_MAX_QUEUED = 100;
/** A delivery untouched this long without a comment was interrupted (crash after the 202). */
export const STALE_DELIVERY_MS = 900_000;
export const DELIVERY_SWEEP_INTERVAL_MS = 300_000;

type AuditEntry = { eventKey: string; result: "success" | "failure"; subjectId: string | null; metadata: Record<string, string> };

/** Stable error code for a proposal that could not be created (never the exception text). */
export function proposalErrorCode(error: unknown): string {
  if (error instanceof ConflictException) return "proposal_exists";
  if (error instanceof ValidationProblem) return "proposal_rejected";
  if (error instanceof NotFoundException) return "repository_unavailable";
  if (error instanceof ForbiddenException) return "forbidden";
  return "internal_error";
}

function commentErrorCode(credential: string | null, error: unknown): string {
  if (credential === null) return "credential_unavailable";
  return error instanceof JiraClientError ? error.code : "jira_unreachable";
}

/** After the 202: create the proposal as `system:jira-intake` (mapped) and post exactly one Jira comment. */
@Injectable()
export class JiraDispatchService implements OnApplicationBootstrap, OnModuleDestroy {
  private sweepTimer: NodeJS.Timeout | null = null;
  /** Deliveries this instance is handling: never swept as stale. */
  private readonly live = new Set<string>();

  constructor(
    private readonly repository: JiraIntakeRepository,
    private readonly factory: McpFactoryService,
    private readonly vault: VaultService,
    private readonly audit: AuditService,
    @Inject(JIRA_CLIENT) private readonly jira: JiraClient,
    @Inject(JIRA_DISPATCH_SLOTS) private readonly slots: FactorySlots,
    private readonly config: ConfigService,
    private readonly clock: SystemClock,
  ) {}

  /** A failed sweep (database not ready, missing table) is logged and never blocks the boot. */
  onApplicationBootstrap(): void {
    void this.guardedSweep();
    this.sweepTimer = setInterval(() => {
      void this.guardedSweep();
    }, DELIVERY_SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  private guardedSweep(): Promise<void> {
    return this.sweep().then(
      () => undefined,
      (error: unknown) => {
        Logger.error({ event: "jira_intake.sweep_failed", error: error instanceof Error ? error.name : "unknown" }, "JiraDispatchService");
      },
    );
  }

  onModuleDestroy(): void {
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  /** Interrupted deliveries are failed, never retried (a retry could open a second proposal). */
  sweep(): Promise<number> {
    return this.repository.failStale(new Date(this.clock.now() - STALE_DELIVERY_MS), "interrupted", [...this.live]);
  }

  @OnEvent(JIRA_DELIVERY_ACCEPTED, { async: true, promisify: true })
  async handle(event: DeliveryAccepted): Promise<void> {
    this.live.add(event.deliveryRowId);
    try {
      await this.slots.run(() => this.dispatch(event));
    } catch (error) {
      const errorCode = error instanceof FactoryBusyError ? "queue_full" : "internal_error";
      Logger.error({ event: "jira_intake.dispatch_crashed", deliveryId: event.deliveryRowId, errorCode }, "JiraDispatchService");
      await this.failWithComment(event.deliveryRowId, errorCode);
    } finally {
      this.live.delete(event.deliveryRowId);
    }
  }

  /** Queue full or crash: the delivery fails and, when its connection is still live, Jira hears why (Q16-06). */
  private async failWithComment(deliveryRowId: string, errorCode: string): Promise<void> {
    const delivery = await this.repository.findDelivery(deliveryRowId);
    if (delivery === null || delivery.jiraCommentId !== null) return;
    const comment = await this.fail(delivery, errorCode);
    const connection = await this.repository.findConnection(delivery.connectionId);
    if (connection?.customerId === delivery.customerId) await this.postComment(delivery, connection, comment);
  }

  private async dispatch(event: DeliveryAccepted): Promise<void> {
    const delivery = await this.repository.findDelivery(event.deliveryRowId);
    if (delivery === null || delivery.jiraCommentId !== null || delivery.errorCode !== null) return;
    const connection = await this.repository.findConnection(delivery.connectionId);
    if (connection?.customerId !== delivery.customerId) {
      await this.fail(delivery, "connection_unavailable");
      return;
    }
    const comment = delivery.status === "unmapped" ? ({ kind: "unmapped" } as const) : await this.propose(delivery, event.ticket);
    await this.postComment(delivery, connection, comment);
  }

  /** The rule decides product, repository and mode; Jira proposals are always `read_only` (Q16-04). */
  private async propose(delivery: DeliveryRow, ticket: ParsedTicket): Promise<CommentKind> {
    const rule = delivery.ruleId === null ? null : await this.repository.findRule(delivery.ruleId);
    if (rule?.customerId !== delivery.customerId) return this.fail(delivery, "rule_unavailable");
    const isTool = rule.defaultMode === "mcp_custom_tool";
    const input = proposalCreateSchema.safeParse({
      customerId: rule.customerId,
      productId: rule.productId,
      repositoryId: rule.repositoryId,
      mode: rule.defaultMode,
      riskTier: "read_only",
      prompt: ticket.prompt,
      ...(isTool ? { toolName: ticket.toolName ?? defaultToolName(ticket.issueKey) } : {}),
    });
    if (!input.success) return this.fail(delivery, "invalid_ticket");
    const tenant = systemTenantContext({ actorId: JIRA_ACTOR, customerId: rule.customerId, permissions: ["mcp_factory:crear"], correlationId: delivery.correlationId });
    try {
      const proposal = await this.factory.create(tenant, input.data);
      await this.repository.updateDelivery(delivery.id, { status: "completed", proposalId: proposal.id });
      await this.record(delivery, {
        eventKey: "mcp_factory.proposal_created",
        result: "success",
        subjectId: proposal.id,
        metadata: { proposalId: proposal.id, mode: proposal.mode, repositoryId: proposal.repositoryId, riskTier: proposal.riskTier, source: "jira" },
      });
      return { kind: "proposal", proposalId: proposal.id, status: proposal.status, mode: proposal.mode, riskTier: proposal.riskTier, repositoryId: proposal.repositoryId };
    } catch (error) {
      const errorCode = proposalErrorCode(error);
      Logger.warn({ event: "jira_intake.proposal_refused", deliveryId: delivery.id, errorCode }, "JiraDispatchService");
      return this.fail(delivery, errorCode);
    }
  }

  private async fail(delivery: DeliveryRow, errorCode: string): Promise<CommentKind> {
    await this.repository.updateDelivery(delivery.id, { status: delivery.status === "unmapped" ? "unmapped" : "failed", errorCode });
    await this.record(delivery, { eventKey: "jira_intake.dispatch_failed", result: "failure", subjectId: delivery.id, metadata: { jiraIssueKey: delivery.jiraIssueKey, errorCode } });
    return { kind: "failed", errorCode };
  }

  /** One comment per delivery. The API credential only travels to the connection's own Jira site. */
  private async postComment(delivery: DeliveryRow, connection: ConnectionRow, comment: CommentKind): Promise<void> {
    const proposalId = comment.kind === "proposal" ? comment.proposalId : "";
    const credential = await this.vault.revealBound({ secretRefId: connection.apiCredentialRefId, customerId: connection.customerId, providerType: "jira_api_token", url: connection.siteUrl });
    try {
      if (credential === null) throw new JiraClientError("jira_invalid_target");
      const body = commentDocument(comment, { correlationId: delivery.correlationId, webBaseUrl: this.config.get<string>("AGENTLAB_WEB_BASE_URL") ?? "" });
      const commentId = await this.jira.addComment({ siteUrl: connection.siteUrl, credential, issueKey: delivery.jiraIssueKey, body });
      await this.repository.updateDelivery(delivery.id, { jiraCommentId: commentId });
      await this.record(delivery, { eventKey: "jira_intake.comment_posted", result: "success", subjectId: delivery.id, metadata: { jiraIssueKey: delivery.jiraIssueKey, proposalId, kind: comment.kind } });
    } catch (error) {
      const errorCode = commentErrorCode(credential, error);
      Logger.warn({ event: "jira_intake.comment_failed", deliveryId: delivery.id, errorCode }, "JiraDispatchService");
      if (comment.kind !== "failed") await this.repository.updateDelivery(delivery.id, { errorCode });
      await this.record(delivery, { eventKey: "jira_intake.comment_posted", result: "failure", subjectId: delivery.id, metadata: { jiraIssueKey: delivery.jiraIssueKey, proposalId, kind: comment.kind, errorCode } });
    }
  }

  private async record(delivery: DeliveryRow, entry: AuditEntry): Promise<void> {
    await this.audit.record({
      ...entry,
      actorId: JIRA_ACTOR,
      customerId: delivery.customerId,
      entityType: entry.eventKey.startsWith("mcp_factory.") ? "ChangeProposal" : "JiraWebhookDelivery",
      correlationId: delivery.correlationId,
    });
  }
}

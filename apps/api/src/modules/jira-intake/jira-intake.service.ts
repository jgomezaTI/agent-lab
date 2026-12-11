import { HttpStatus, Injectable, UnauthorizedException } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { jiraWebhookPayloadSchema, type WebhookAck } from "@agentlab/contracts/integrations";
import { fieldErrorsFrom, ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import { SystemIdGenerator } from "../platform/index.js";
import { UnitOfWork } from "../prisma/index.js";
import { VaultService } from "../vault/index.js";
import { JiraIntakeRepository, type ConnectionRow } from "./jira-intake.repository.js";
import { parseTicket, type ParsedTicket } from "./jira-ticket.service.js";
import { ipFingerprint, webhookSecretMatches } from "./webhook-secret.guard.js";

export const JIRA_DELIVERY_ACCEPTED = "jira_intake.delivery_accepted";
export const JIRA_ACTOR = "system:jira-intake";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** In-memory hand-off to the dispatcher. The ticket text is never stored (no raw payload at rest). */
export interface DeliveryAccepted {
  readonly deliveryRowId: string;
  readonly ticket: ParsedTicket;
}

export interface WebhookRequest {
  readonly connectionId: string;
  readonly secret: string | undefined;
  readonly body: unknown;
  readonly ip: string | undefined;
  readonly correlationId: string | null;
}

/** 202 for a new delivery (mapped or unmapped), 200 for a duplicate no-op. */
export function ackHttpStatus(ack: WebhookAck): HttpStatus {
  return ack.status === "duplicate" ? HttpStatus.OK : HttpStatus.ACCEPTED;
}

/** Every authentication failure looks the same to the caller (which case happened is only in the audit). */
function unauthorized(): UnauthorizedException {
  return new UnauthorizedException({ reason: "webhook_unauthorized" });
}

/**
 * Webhook intake: authenticate against the connection's own secret (no cross-tenant scan), validate,
 * record the delivery idempotently, answer, and hand the work to the dispatcher.
 */
@Injectable()
export class JiraIntakeService {
  constructor(
    private readonly repository: JiraIntakeRepository,
    private readonly vault: VaultService,
    private readonly audit: AuditService,
    private readonly unitOfWork: UnitOfWork,
    private readonly ids: SystemIdGenerator,
    private readonly events: EventEmitter2,
  ) {}

  async receive(request: WebhookRequest): Promise<WebhookAck> {
    const connection = await this.authenticate(request);
    const parsed = jiraWebhookPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      await this.reject(request, { reason: "invalid_payload", customerId: connection.customerId });
      throw new ValidationProblem(fieldErrorsFrom(parsed.error));
    }
    const ticket = parseTicket(parsed.data);
    const rule = await this.repository.matchRule(connection.customerId, ticket);
    const deliveryRowId = this.ids.uuid();
    const status = rule === null ? "unmapped" : "accepted";
    const isNew = await this.unitOfWork.run(async () => {
      const isInserted = await this.repository.insertDelivery({
        id: deliveryRowId,
        customerId: connection.customerId,
        connectionId: connection.id,
        deliveryId: parsed.data.deliveryId,
        jiraIssueKey: ticket.issueKey,
        status,
        ruleId: rule?.id ?? null,
        correlationId: request.correlationId,
      });
      if (isInserted) await this.accepted(request, { customerId: connection.customerId, deliveryRowId, ticket, deliveryId: parsed.data.deliveryId, status });
      return isInserted;
    });
    if (!isNew) return { deliveryId: parsed.data.deliveryId, status: "duplicate" };
    const event: DeliveryAccepted = { deliveryRowId, ticket };
    this.events.emit(JIRA_DELIVERY_ACCEPTED, event);
    return { deliveryId: parsed.data.deliveryId, status: "accepted" };
  }

  /**
   * The tenant comes only from the connection in the URL and its own `jira_webhook_secret`. Unknown or
   * malformed ids, deleted customers and revoked secrets still run one constant-time comparison.
   */
  private async authenticate(request: WebhookRequest): Promise<ConnectionRow> {
    const connection = UUID.test(request.connectionId) ? await this.repository.findConnection(request.connectionId) : null;
    const expected = connection === null
      ? null
      : await this.vault.revealBound({ secretRefId: connection.webhookSecretRefId, customerId: connection.customerId, providerType: "jira_webhook_secret" });
    if (connection === null || !webhookSecretMatches(request.secret, expected)) {
      await this.reject(request, { reason: rejectionReason(request.secret, connection, expected), customerId: connection?.customerId ?? null });
      throw unauthorized();
    }
    return connection;
  }

  /** Detached: the row survives whatever happens to the request afterwards. Never the secret or the body. */
  private async reject(request: WebhookRequest, outcome: { reason: string; customerId: string | null }): Promise<void> {
    await this.audit.recordDetached({
      eventKey: "jira_intake.webhook_rejected",
      result: "denied",
      actorId: "anonymous",
      subjectId: null,
      customerId: outcome.customerId,
      entityType: "JiraConnection",
      correlationId: request.correlationId,
      metadata: { reason: outcome.reason, ipFingerprint: ipFingerprint(request.ip) },
    });
  }

  private async accepted(
    request: WebhookRequest,
    delivery: { customerId: string; deliveryRowId: string; ticket: ParsedTicket; deliveryId: string; status: string },
  ): Promise<void> {
    await this.audit.record({
      eventKey: "jira_intake.webhook_accepted",
      result: "success",
      actorId: JIRA_ACTOR,
      subjectId: delivery.deliveryRowId,
      customerId: delivery.customerId,
      entityType: "JiraWebhookDelivery",
      correlationId: request.correlationId,
      metadata: { jiraIssueKey: delivery.ticket.issueKey, deliveryId: delivery.deliveryId, status: delivery.status },
    });
  }
}

/** Audit-only detail; the HTTP answer is the same 401 for all of them. */
function rejectionReason(secret: string | undefined, connection: ConnectionRow | null, expected: string | null): string {
  if (connection === null) return "unknown_connection";
  if (expected === null) return "secret_unavailable";
  return secret === undefined || secret.length === 0 ? "missing_secret" : "invalid_secret";
}

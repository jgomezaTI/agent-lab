import { HttpStatus, Injectable, UnauthorizedException } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { ThrottlerException } from "@nestjs/throttler";
import { jiraWebhookPayloadSchema, type WebhookAck } from "@agentlab/contracts/integrations";
import { fieldErrorsFrom, ValidationProblem } from "../../http/problem.js";
import { AuditService } from "../audit/index.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { UnitOfWork } from "../prisma/index.js";
import { RateLimiter } from "../throttle/index.js";
import { VaultService } from "../vault/index.js";
import { JiraIntakeRepository, type ConnectionRow } from "./jira-intake.repository.js";
import { parseTicket, type ParsedTicket } from "./jira-ticket.service.js";
import { ipFingerprint, webhookSecretMatches } from "./webhook-secret.guard.js";

export const JIRA_DELIVERY_ACCEPTED = "jira_intake.delivery_accepted";
export const JIRA_ACTOR = "system:jira-intake";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Dedicated bounds for the public webhook (M6), on top of the global throttle:
 * - every request costs one hit per caller (IP fingerprint) and one per connection id, before any
 *   connection lookup, vault read or AWS call; beyond either bound the answer is 429;
 * - rejection audit rows are sampled per caller, so a 401 flood cannot flood `audit_logs`;
 * - every 401 takes at least `rejectionFloorMs`, so its latency does not reveal whether the
 *   connection exists (the secret read only happens for a known connection).
 */
export const JIRA_WEBHOOK_LIMITS = {
  windowMs: 60_000,
  perConnection: 120,
  perCaller: 600,
  auditedRejectionsPerCaller: 20,
  rejectionFloorMs: 250,
} as const;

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
    private readonly limiter: RateLimiter,
    private readonly clock: SystemClock,
  ) {}

  async receive(request: WebhookRequest): Promise<WebhookAck> {
    const startedAt = this.clock.now();
    await this.enforceLimits(request);
    const connection = await this.authenticate(request, startedAt);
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
  private async enforceLimits(request: WebhookRequest): Promise<void> {
    const window = { ttlMs: JIRA_WEBHOOK_LIMITS.windowMs };
    const connectionKey = UUID.test(request.connectionId) ? request.connectionId.toLowerCase() : "malformed";
    const isCallerAllowed = await this.limiter.isAllowed(`jira-webhook:caller:${ipFingerprint(request.ip)}`, { ...window, limit: JIRA_WEBHOOK_LIMITS.perCaller });
    const isConnectionAllowed = await this.limiter.isAllowed(`jira-webhook:connection:${connectionKey}`, { ...window, limit: JIRA_WEBHOOK_LIMITS.perConnection });
    if (!isCallerAllowed || !isConnectionAllowed) throw new ThrottlerException();
  }

  private async authenticate(request: WebhookRequest, startedAt: number): Promise<ConnectionRow> {
    const connection = UUID.test(request.connectionId) ? await this.repository.findConnection(request.connectionId) : null;
    const expected = connection === null
      ? null
      : await this.vault.revealBound({ secretRefId: connection.webhookSecretRefId, customerId: connection.customerId, providerType: "jira_webhook_secret" });
    if (connection === null || !webhookSecretMatches(request.secret, expected)) {
      await this.reject(request, { reason: rejectionReason(request.secret, connection, expected), customerId: connection?.customerId ?? null });
      await this.holdUntil(startedAt + JIRA_WEBHOOK_LIMITS.rejectionFloorMs);
      throw unauthorized();
    }
    return connection;
  }

  /** Same 401 latency whether or not the connection exists (no existence oracle through timing). */
  private async holdUntil(deadline: number): Promise<void> {
    const remaining = deadline - this.clock.now();
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
  }

  /**
   * Detached: the row survives whatever happens to the request afterwards. Never the secret or the body.
   * Sampled per caller: past the window's budget the rejection is still a 401, without another row.
   */
  private async reject(request: WebhookRequest, outcome: { reason: string; customerId: string | null }): Promise<void> {
    const caller = ipFingerprint(request.ip);
    const isAudited = await this.limiter.isAllowed(`jira-webhook:rejected:${caller}`, { ttlMs: JIRA_WEBHOOK_LIMITS.windowMs, limit: JIRA_WEBHOOK_LIMITS.auditedRejectionsPerCaller });
    if (!isAudited) return;
    await this.audit.recordDetached({
      eventKey: "jira_intake.webhook_rejected",
      result: "denied",
      actorId: "anonymous",
      subjectId: null,
      customerId: outcome.customerId,
      entityType: "JiraConnection",
      correlationId: request.correlationId,
      metadata: { reason: outcome.reason, ipFingerprint: caller },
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

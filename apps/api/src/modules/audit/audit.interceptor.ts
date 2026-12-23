import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Observable } from "rxjs";
import { firstValueFrom, of } from "rxjs";
import { UnitOfWork } from "../prisma/index.js";
import { AUDIT_EVENT, AUDIT_OPTIONS, NO_AUDIT, type AuditOptions } from "./audit.decorators.js";
import { AuditDetailsResolver, type AuditRequestShape } from "./audit-details.service.js";
import { AuditService, type AuditResult } from "./audit.service.js";

interface AuditedRequest extends AuditRequestShape {
  readonly id?: unknown;
  readonly user?: { sub?: string };
}

interface PendingAudit {
  readonly eventKey: string;
  readonly options: AuditOptions;
  readonly request: AuditedRequest;
}

function stripAuditFields(value: unknown, stripFields: readonly string[] | undefined): unknown {
  if (stripFields === undefined || stripFields.length === 0) return value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const cleaned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (!stripFields.includes(key)) cleaned[key] = entry;
  }
  return cleaned;
}

interface WriteAuditInput {
  readonly pending: PendingAudit;
  readonly value: unknown;
  readonly hasThrown: boolean;
  readonly error?: unknown;
}

/**
 * The audited handler and its success row share one transaction (ISO 27001: no mutation without
 * its audit row). Handlers are short CRUD; scans opt out (`isTransactional: false`).
 */
const REQUEST_TRANSACTION = { maxWait: 5000, timeout: 15_000 } as const;

function actorOf(request: AuditedRequest): string {
  const subject = request.user?.sub;
  return subject !== undefined && subject.length > 0 ? subject : "anonymous";
}

function correlationOf(request: AuditedRequest): string | null {
  return typeof request.id === "string" ? request.id : null;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
    private readonly details: AuditDetailsResolver,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const skipped = this.reflector.get<string | undefined>(NO_AUDIT, context.getHandler());
    const eventKey = this.reflector.get<string | undefined>(AUDIT_EVENT, context.getHandler());
    if (skipped !== undefined || eventKey === undefined || eventKey.length === 0) return next.handle();
    const options = this.reflector.get<AuditOptions | undefined>(AUDIT_OPTIONS, context.getHandler()) ?? {};
    const request = context.switchToHttp().getRequest<AuditedRequest>();
    return this.finish(next, { eventKey, options, request });
  }

  /** Success: handler + audit row commit together. Failure: the transaction rolls back, then the failure row is written on its own. */
  private async finish(next: CallHandler, pending: PendingAudit): Promise<Observable<unknown>> {
    try {
      const value = pending.options.isTransactional === false ? await this.handleDirect(next, pending) : await this.handleInTransaction(next, pending);
      return of(stripAuditFields(value, pending.options.stripFields));
    } catch (error) {
      await this.write({ pending, value: undefined, hasThrown: true, error });
      throw error;
    }
  }

  private handleInTransaction(next: CallHandler, pending: PendingAudit): Promise<unknown> {
    return this.unitOfWork.run(async () => {
      const result: unknown = await firstValueFrom(next.handle());
      await this.write({ pending, value: result, hasThrown: false });
      return result;
    }, REQUEST_TRANSACTION);
  }

  private async handleDirect(next: CallHandler, pending: PendingAudit): Promise<unknown> {
    const result: unknown = await firstValueFrom(next.handle());
    await this.write({ pending, value: result, hasThrown: false });
    return result;
  }

  private async write(input: WriteAuditInput): Promise<void> {
    const { pending, value, hasThrown, error } = input;
    const resolved = this.details.resolveWithError({ options: pending.options, request: pending.request, result: value, error });
    const isFailed = hasThrown || resolved.isFailed;
    const eventKey = isFailed && pending.options.onFailure !== undefined ? pending.options.onFailure : pending.eventKey;
    await this.audit.record({
      eventKey,
      result: this.resultOf(isFailed, pending.options),
      actorId: actorOf(pending.request),
      subjectId: resolved.recordId,
      customerId: resolved.customerId,
      entityType: resolved.entityType,
      correlationId: correlationOf(pending.request),
      metadata: resolved.metadata,
    });
  }

  private resultOf(isFailed: boolean, options: AuditOptions): AuditResult {
    if (!isFailed) return "success";
    return options.onFailure === undefined ? "failure" : "denied";
  }
}

import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Observable } from "rxjs";
import { firstValueFrom, of } from "rxjs";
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
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const skipped = this.reflector.get<string | undefined>(NO_AUDIT, context.getHandler());
    const eventKey = this.reflector.get<string | undefined>(AUDIT_EVENT, context.getHandler());
    if (skipped !== undefined || eventKey === undefined || eventKey.length === 0) return next.handle();
    const options = this.reflector.get<AuditOptions | undefined>(AUDIT_OPTIONS, context.getHandler()) ?? {};
    const request = context.switchToHttp().getRequest<AuditedRequest>();
    return this.finish(next, { eventKey, options, request });
  }

  private async finish(next: CallHandler, pending: PendingAudit): Promise<Observable<unknown>> {
    try {
      const value: unknown = await firstValueFrom(next.handle());
      await this.write(pending, value, false);
      return of(value);
    } catch (error) {
      await this.write(pending, undefined, true);
      throw error;
    }
  }

  private async write(pending: PendingAudit, value: unknown, hasThrown: boolean): Promise<void> {
    const resolved = this.details.resolve(pending.options, pending.request, value);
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

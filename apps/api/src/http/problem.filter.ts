import { type ArgumentsHost, Catch, type ExceptionFilter, Logger } from "@nestjs/common";
import { PROBLEM_CONTENT_TYPE } from "@agentlab/contracts/problem";
import type { Request, Response } from "express";
import { AuditService } from "../modules/audit/index.js";
import { denialOf, fieldErrorsOf, metaOf, problemBody, problemCodeOf, statusOf } from "./problem.js";

type ProblemRequest = Request & { id?: unknown; user?: { sub?: string } };

/** Routes that audit their own 401 (login failure, refresh rejection). */
const SELF_AUDITED: readonly string[] = ["/api/v1/auth/login", "/api/v1/auth/refresh"];
const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const NOT_FOUND = 404;
const SERVER_ERROR = 500;

function pathOf(request: Request): string {
  return (request.originalUrl.split("?")[0] ?? "").split("#")[0] ?? "";
}

function isDenial(status: number, reason: string): boolean {
  if (status === UNAUTHORIZED || status === FORBIDDEN) return true;
  return status === NOT_FOUND && reason === "tenant";
}

/** RFC 9457 problem details for every error, plus `authz.access_denied` rows for 401/403/tenant 404. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger("ProblemFilter");

  constructor(private readonly audit: AuditService) {}

  async catch(error: unknown, host: ArgumentsHost): Promise<void> {
    const http = host.switchToHttp();
    const request = http.getRequest<ProblemRequest>();
    const response = http.getResponse<Response>();
    const status = statusOf(error);
    const correlationId = typeof request.id === "string" ? request.id : "unavailable";
    if (status >= SERVER_ERROR) {
      this.logger.error({ correlationId, error: error instanceof Error ? error.name : "unknown" });
    }
    const denial = denialOf(error);
    await this.recordDenial(denial, request, { status, correlationId });
    const errors = fieldErrorsOf(error);
    const code = problemCodeOf(status, denial.reason);
    const meta = metaOf(error);
    const body = problemBody({ status, instance: pathOf(request), correlationId, code, errors, meta });
    response.status(status).type(PROBLEM_CONTENT_TYPE).json(body);
  }

  private async recordDenial(
    denial: { reason: string; requiredPermission: string; customerId: string },
    request: ProblemRequest,
    outcome: { status: number; correlationId: string },
  ): Promise<void> {
    const path = pathOf(request);
    if (!isDenial(outcome.status, denial.reason) || SELF_AUDITED.includes(path)) return;
    const actorId = request.user?.sub ?? "anonymous";
    await this.audit.record({
      eventKey: "authz.access_denied",
      result: "denied",
      actorId,
      subjectId: null,
      customerId: denial.customerId.length > 0 ? denial.customerId : null,
      entityType: "Route",
      correlationId: outcome.correlationId,
      metadata: {
        requiredPermission: denial.requiredPermission,
        route: `${request.method} ${path}`,
        reason: denial.reason.length > 0 ? denial.reason : String(outcome.status),
        status: String(outcome.status),
      },
    });
  }
}

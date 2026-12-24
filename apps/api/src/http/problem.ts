import { ConflictException, HttpException, HttpStatus, UnprocessableEntityException } from "@nestjs/common";
import { PROBLEM_TITLES, problemType } from "@agentlab/contracts/problem";
import type { Problem, ProblemCode, ProblemFieldError } from "@agentlab/contracts/problem";
import { ZodError } from "zod";

/** 422 carrying field errors and optional safe metadata. Thrown by ZodPipe and services. */
export class ValidationProblem extends UnprocessableEntityException {
  constructor(
    readonly fieldErrors: readonly ProblemFieldError[],
    readonly meta?: Readonly<Record<string, string>>,
  ) {
    super({ reason: "validation" });
  }
}

export interface ConflictProblemInput {
  readonly reason: string;
  readonly path: string;
  readonly message: string;
  readonly customerId?: string | undefined;
  readonly meta?: Readonly<Record<string, string>> | undefined;
}

/** 409 carrying machine-readable RFC 9457 error details, safe metadata, and audit context. */
export class ConflictProblem extends ConflictException {
  readonly fieldErrors: readonly ProblemFieldError[];
  readonly reason: string;
  readonly customerId: string;
  readonly meta?: Readonly<Record<string, string>> | undefined;

  constructor(input: ConflictProblemInput) {
    super({ reason: input.reason, ...(input.customerId === undefined ? {} : { customerId: input.customerId }) });
    this.reason = input.reason;
    this.customerId = input.customerId ?? "";
    this.meta = input.meta;
    this.fieldErrors = [{ path: input.path, code: input.reason, message: input.message }];
  }
}

export interface RemoteProblemInput {
  readonly status: HttpStatus.INTERNAL_SERVER_ERROR | HttpStatus.BAD_GATEWAY | HttpStatus.GATEWAY_TIMEOUT;
  readonly code: string;
  readonly message: string;
  readonly meta?: Readonly<Record<string, string>> | undefined;
}

/** 500 / 502 / 504 carrying a closed safe error code and optional safe string metadata. */
export class RemoteProblem extends HttpException {
  readonly fieldErrors: readonly ProblemFieldError[];
  readonly meta?: Readonly<Record<string, string>> | undefined;

  constructor(input: RemoteProblemInput) {
    super({ reason: input.code }, input.status);
    this.meta = input.meta;
    this.fieldErrors = [{ path: "", code: input.code, message: input.message }];
  }
}

export function fieldErrorsFrom(error: ZodError): ProblemFieldError[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((part) => String(part)).join("."),
    code: issue.code,
    message: issue.message,
  }));
}

export interface ProblemInput {
  readonly status: number;
  readonly instance: string;
  readonly correlationId: string;
  readonly detail?: string | undefined;
  readonly code?: ProblemCode | undefined;
  readonly errors?: readonly ProblemFieldError[] | undefined;
  readonly meta?: Readonly<Record<string, string>> | undefined;
}

export function problemBody(input: ProblemInput): Problem {
  const body: Problem = {
    type: problemType(input.status),
    title: PROBLEM_TITLES[input.status] ?? "Error",
    status: input.status,
    instance: input.instance,
    correlationId: input.correlationId,
  };
  if (input.detail !== undefined) body.detail = input.detail;
  if (input.code !== undefined) body.code = input.code;
  if (input.errors !== undefined && input.errors.length > 0) body.errors = [...input.errors];
  if (input.meta !== undefined && Object.keys(input.meta).length > 0) body.meta = { ...input.meta };
  return body;
}

/** Maps CsrfGuard 403 denial reasons to stable machine-readable problem codes (never includes Origin/Host). */
export function problemCodeOf(status: number, reason: string): ProblemCode | undefined {
  if (status !== (HttpStatus.FORBIDDEN as number)) return undefined;
  if (reason === "origin") return "origin_rejected";
  if (reason === "csrf") return "csrf_rejected";
  return undefined;
}

export function statusOf(error: unknown): number {
  if (error instanceof ZodError) return HttpStatus.UNPROCESSABLE_ENTITY;
  return error instanceof HttpException ? error.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
}

export function fieldErrorsOf(error: unknown): readonly ProblemFieldError[] | undefined {
  if (error instanceof ValidationProblem || error instanceof ConflictProblem || error instanceof RemoteProblem) {
    return error.fieldErrors;
  }
  if (error instanceof ZodError) return fieldErrorsFrom(error);
  return undefined;
}

export function metaOf(error: unknown): Readonly<Record<string, string>> | undefined {
  if (error instanceof ValidationProblem || error instanceof ConflictProblem || error instanceof RemoteProblem) {
    return error.meta;
  }
  return undefined;
}

/** Safe `reason`/`requiredPermission` fields placed in an HttpException response object. */
export function denialOf(error: unknown): { reason: string; requiredPermission: string; customerId: string } {
  const response: unknown = error instanceof HttpException ? error.getResponse() : null;
  const fields = typeof response === "object" && response !== null ? (response as Record<string, unknown>) : {};
  const pick = (key: string): string => (typeof fields[key] === "string" ? fields[key] : "");
  return { reason: pick("reason"), requiredPermission: pick("requiredPermission"), customerId: pick("customerId") };
}

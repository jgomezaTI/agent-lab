import { HttpException, HttpStatus, UnprocessableEntityException } from "@nestjs/common";
import { PROBLEM_TITLES, problemType } from "@agentlab/contracts/problem";
import type { Problem, ProblemCode, ProblemFieldError } from "@agentlab/contracts/problem";
import { ZodError } from "zod";

/** 422 carrying field errors. Thrown by ZodPipe and services. */
export class ValidationProblem extends UnprocessableEntityException {
  constructor(readonly fieldErrors: readonly ProblemFieldError[]) {
    super({ reason: "validation" });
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
  if (error instanceof ValidationProblem) return error.fieldErrors;
  if (error instanceof ZodError) return fieldErrorsFrom(error);
  return undefined;
}

/** Safe `reason`/`requiredPermission` fields placed in an HttpException response object. */
export function denialOf(error: unknown): { reason: string; requiredPermission: string; customerId: string } {
  const response: unknown = error instanceof HttpException ? error.getResponse() : null;
  const fields = typeof response === "object" && response !== null ? (response as Record<string, unknown>) : {};
  const pick = (key: string): string => (typeof fields[key] === "string" ? fields[key] : "");
  return { reason: pick("reason"), requiredPermission: pick("requiredPermission"), customerId: pick("customerId") };
}

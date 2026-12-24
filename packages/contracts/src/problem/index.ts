import { z } from "zod";

/** RFC 9457 problem details returned by every API error. */
export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export const PROBLEM_CODES = ["origin_rejected", "csrf_rejected"] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export const problemFieldErrorResponseSchema = z.object({
  path: z.string(),
  code: z.string(),
  message: z.string(),
});

export const problemResponseSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string(),
  correlationId: z.string(),
  code: z.enum(PROBLEM_CODES).optional(),
  errors: z.array(problemFieldErrorResponseSchema).optional(),
  meta: z.record(z.string(), z.string()).optional(),
});

export type Problem = z.infer<typeof problemResponseSchema>;
export type ProblemFieldError = z.infer<typeof problemFieldErrorResponseSchema>;

export const PROBLEM_TITLES: Readonly<Record<number, string>> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  504: "Gateway Timeout",
};

export function problemType(status: number): string {
  return `https://agentlab.grupomasconsultores.cl/problems/${String(status)}`;
}

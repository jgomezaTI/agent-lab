import { problemResponseSchema, type Problem } from "@agentlab/contracts/problem";
import type { z } from "zod";

/** `__Host-` name in secure deployments (HTTPS), plain name in local development. */
const CSRF_COOKIES = ["__Host-csrf_token", "csrf_token"] as const;
const HTTP_NO_CONTENT = 204;

type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

/** A non-2xx answer. `problem` is the RFC 9457 body when the API sent one. */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem | null;

  constructor(status: number, problem: Problem | null) {
    super(problem?.title ?? `HTTP ${String(status)}`);
    this.name = "ApiError";
    this.status = status;
    this.problem = problem;
  }
}

/** Double-submit CSRF: the token lives in a readable cookie, never in web storage. */
export function readCsrfToken(cookieHeader: string): string {
  const parts = cookieHeader.split(";").map((part) => part.trim());
  for (const name of CSRF_COOKIES) {
    const prefix = `${name}=`;
    const entry = parts.find((part) => part.startsWith(prefix));
    if (entry !== undefined) return decodeURIComponent(entry.slice(prefix.length));
  }
  return "";
}

export interface ApiRequest<T> {
  readonly path: string;
  readonly schema: z.ZodType<T>;
  readonly method?: HttpMethod;
  readonly body?: unknown;
}

async function readJson(response: Response): Promise<unknown> {
  if (response.status === HTTP_NO_CONTENT) return null;
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("json")) return null;
  const payload: unknown = await response.json();
  return payload;
}

function headersFor(method: HttpMethod, hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (method !== "GET") headers["x-csrf-token"] = readCsrfToken(document.cookie);
  if (hasBody) headers["content-type"] = "application/json";
  return headers;
}

/** Session cookies travel same-origin through the Vite `/api` proxy; every body is parsed with its contract schema. */
export async function apiRequest<T>(request: ApiRequest<T>): Promise<T> {
  const method = request.method ?? "GET";
  const hasBody = request.body !== undefined;
  const response = await fetch(request.path, {
    method,
    credentials: "same-origin",
    headers: headersFor(method, hasBody),
    body: hasBody ? JSON.stringify(request.body) : null,
  });
  const payload = await readJson(response);
  if (!response.ok) {
    const problem = problemResponseSchema.safeParse(payload);
    throw new ApiError(response.status, problem.success ? problem.data : null);
  }
  return request.schema.parse(payload);
}

/** Query string from defined, non-empty values only. */
export function toQuery(params: Readonly<Record<string, string | number | undefined>>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text === "" ? "" : `?${text}`;
}

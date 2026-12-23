import { problemResponseSchema, type Problem } from "@agentlab/contracts/problem";
import type { z } from "zod";

/** `__Host-` name in secure deployments (HTTPS), plain name in local development. */
const CSRF_COOKIES = ["__Host-csrf_token", "csrf_token"] as const;
const HTTP_NO_CONTENT = 204;
const HTTP_UNAUTHORIZED = 401;
const REFRESH_PATH = "/api/v1/auth/refresh";
/** Auth endpoints whose 401 is an answer of its own (bad credentials, dead refresh token, already logged out). */
const NO_REFRESH_PATHS: readonly string[] = ["/api/v1/auth/login", REFRESH_PATH, "/api/v1/auth/logout"];

type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE";

/**
 * Single-flight holder: concurrent 401s share ONE refresh call, because the API revokes the whole
 * refresh-token family when a rotated refresh token is reused. A `const` object, not a `let` (no mutable module bindings).
 */
const refreshFlight: { current: Promise<boolean> | null } = { current: null };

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

interface SentRequest {
  readonly method: HttpMethod;
  readonly hasBody: boolean;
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

function send(request: ApiRequest<unknown>, sent: SentRequest): Promise<Response> {
  return fetch(request.path, {
    method: sent.method,
    credentials: "same-origin",
    headers: headersFor(sent.method, sent.hasBody),
    body: sent.hasBody ? JSON.stringify(request.body) : null,
  });
}

/** Rotates the session cookies; resolves false on a non-2xx answer or a network error. */
async function requestRefresh(): Promise<boolean> {
  const response = await fetch(REFRESH_PATH, {
    method: "POST",
    credentials: "same-origin",
    headers: headersFor("POST", false),
    body: null,
  }).catch(() => null);
  return response?.ok ?? false;
}

function refreshSession(): Promise<boolean> {
  refreshFlight.current ??= requestRefresh().finally(() => {
    refreshFlight.current = null;
  });
  return refreshFlight.current;
}

function isRefreshable(path: string): boolean {
  const [pathname = ""] = path.split("?");
  return !NO_REFRESH_PATHS.includes(pathname);
}

async function toApiError(response: Response): Promise<ApiError> {
  const payload = await readJson(response);
  const problem = problemResponseSchema.safeParse(payload);
  return new ApiError(response.status, problem.success ? problem.data : null);
}

async function parseOk<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  const payload = await readJson(response);
  if (!response.ok) {
    const problem = problemResponseSchema.safeParse(payload);
    throw new ApiError(response.status, problem.success ? problem.data : null);
  }
  return schema.parse(payload);
}

/**
 * Session cookies travel same-origin through the Vite `/api` proxy; every body is parsed with its contract schema.
 * A 401 (expired access token) triggers one shared session refresh and one retry with the rotated CSRF cookie.
 */
export async function apiRequest<T>(request: ApiRequest<T>): Promise<T> {
  const sent: SentRequest = { method: request.method ?? "GET", hasBody: request.body !== undefined };
  const response = await send(request, sent);
  if (response.status !== HTTP_UNAUTHORIZED || !isRefreshable(request.path)) return parseOk(response, request.schema);
  const isRefreshed = await refreshSession();
  if (!isRefreshed) throw await toApiError(response);
  // The retry is parsed as-is: a second 401 (e.g. a wrong TOTP code) is thrown, never refreshed again.
  return parseOk(await send(request, sent), request.schema);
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

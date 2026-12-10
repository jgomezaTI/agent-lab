import { ForbiddenException, UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { AUTHENTICATED, CAN_KEY, IS_PUBLIC, SKIP_CSRF } from "./auth.decorators.js";
import { CsrfGuard } from "./csrf.guard.js";
import { PermissionsGuard } from "./permissions.guard.js";

const TOKEN = "csrf-123";
const API_PATH = "/api/v1/clients";
const POST = "POST";
const VIEW = "clients:ver";

interface FakeRequest {
  readonly method: string;
  readonly originalUrl: string;
  readonly cookies: Record<string, string>;
  readonly headers: Record<string, string>;
  readonly user?: { readonly csrf?: string; readonly scopes?: readonly string[] };
}

function request(overrides: Partial<FakeRequest> = {}): FakeRequest & { header: (name: string) => string | undefined } {
  const base: FakeRequest = { method: POST, originalUrl: API_PATH, cookies: { csrf_token: TOKEN }, headers: { "x-csrf-token": TOKEN }, user: { csrf: TOKEN, scopes: [] }, ...overrides };
  return { ...base, header: (name: string) => base.headers[name] };
}

function context(req: object, type = "http"): ExecutionContext {
  const stub = {
    getType: () => type,
    getHandler: () => function handler() {},
    getClass: () => Object,
    switchToHttp: () => ({ getRequest: () => req }),
  };
  return stub as unknown as ExecutionContext;
}

function reflector(metadata: Record<string, unknown> = {}): Reflector {
  const read = (key: string): unknown => metadata[key];
  return { getAllAndOverride: read, get: read } as unknown as Reflector;
}

describe("AC-01 CsrfGuard (double submit)", () => {
  const guard = (metadata?: Record<string, unknown>): CsrfGuard => new CsrfGuard(reflector(metadata));

  it("AC-01 lets matching cookie, header and session token through", () => {
    expect(guard().canActivate(context(request()))).toBe(true);
  });

  it("AC-01 rejects a missing or mismatched token with 403", () => {
    expect(() => guard().canActivate(context(request({ headers: {} })))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(request({ cookies: {} })))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(request({ user: { csrf: "other" } })))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(request({ user: {} })))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(request({ cookies: { csrf_token: "" }, headers: { "x-csrf-token": "" } })))).toThrow(ForbiddenException);
  });

  it("AC-01 safe methods, public/skip routes, MCP transport and non-http contexts are exempt", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      expect(guard().canActivate(context(request({ method, headers: {} })))).toBe(true);
    }
    expect(guard({ [IS_PUBLIC]: true }).canActivate(context(request({ headers: {} })))).toBe(true);
    expect(guard({ [SKIP_CSRF]: true }).canActivate(context(request({ headers: {} })))).toBe(true);
    expect(guard().canActivate(context(request({ originalUrl: "/api/v1/mcp", headers: {} })))).toBe(true);
    expect(guard().canActivate(context(request({ headers: {} }), "rpc"))).toBe(true);
  });
});

describe("AC-01 PermissionsGuard", () => {
  const guard = (metadata?: Record<string, unknown>): PermissionsGuard => new PermissionsGuard(reflector(metadata));

  it("AC-01 requires the @Can permission in the session scopes", () => {
    const allowed = request({ user: { scopes: [VIEW] } });
    expect(guard({ [CAN_KEY]: VIEW }).canActivate(context(allowed))).toBe(true);
    expect(() => guard({ [CAN_KEY]: "clients:crear" }).canActivate(context(allowed))).toThrow(ForbiddenException);
    expect(() => guard({ [CAN_KEY]: VIEW }).canActivate(context(request({ user: {} })))).toThrow(ForbiddenException);
  });

  it("AC-01 @Authenticated without a user is 401; routes without @Can pass", () => {
    const anonymous = { method: POST, originalUrl: API_PATH };
    expect(() => guard({ [AUTHENTICATED]: true }).canActivate(context(anonymous))).toThrow(UnauthorizedException);
    expect(guard({ [AUTHENTICATED]: true }).canActivate(context(request()))).toBe(true);
    expect(guard({ [CAN_KEY]: "" }).canActivate(context(request()))).toBe(true);
    expect(guard().canActivate(context(anonymous))).toBe(true);
  });

  it("AC-01 public routes, MCP transport and non-http contexts skip the check", () => {
    const anonymous = { method: POST, originalUrl: API_PATH };
    expect(guard({ [IS_PUBLIC]: true, [CAN_KEY]: "x:y" }).canActivate(context(anonymous))).toBe(true);
    expect(guard({ [CAN_KEY]: "x:y" }).canActivate(context({ originalUrl: "/api/v1/mcp" }))).toBe(true);
    expect(guard({ [CAN_KEY]: "x:y" }).canActivate(context(anonymous, "rpc"))).toBe(true);
  });
});

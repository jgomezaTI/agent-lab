import { ForbiddenException, UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { AUTHENTICATED, CAN_KEY, IS_PUBLIC, SKIP_CSRF } from "./auth.decorators.js";
import { ConfigService } from "@nestjs/config";
import { CsrfGuard, originAllowed, sameToken } from "./csrf.guard.js";
import { cookieNamesFor, SessionCookies } from "./session-cookies.service.js";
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
  const config = new ConfigService({ NODE_ENV: "test", CORS_ORIGIN: "https://app.mas.cl, " });
  const guard = (metadata?: Record<string, unknown>): CsrfGuard => new CsrfGuard(reflector(metadata), new SessionCookies(config), config);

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

  it("AC-01 browser writes from another origin are rejected before the token check, login included", () => {
    const cross = { "x-csrf-token": TOKEN, origin: "https://evil.test", host: "api.mas.cl" };
    expect(() => guard().canActivate(context(request({ headers: cross })))).toThrow(ForbiddenException);
    expect(() => guard({ [IS_PUBLIC]: true }).canActivate(context(request({ headers: cross })))).toThrow(ForbiddenException);
    const fetchSite = { "x-csrf-token": TOKEN, "sec-fetch-site": "cross-site" };
    expect(() => guard({ [IS_PUBLIC]: true }).canActivate(context(request({ headers: fetchSite })))).toThrow(ForbiddenException);
    const same = { "x-csrf-token": TOKEN, origin: "http://api.mas.cl", host: "api.mas.cl", "sec-fetch-site": "same-origin" };
    expect(guard().canActivate(context(request({ headers: same })))).toBe(true);
    expect(guard().canActivate(context(request({ headers: { "x-csrf-token": TOKEN, origin: "https://app.mas.cl", host: "api" } })))).toBe(true);
    expect(() => guard().canActivate(context(request({ headers: { "x-csrf-token": TOKEN, origin: "null", host: "api" } })))).toThrow(ForbiddenException);
    expect(originAllowed(request({ headers: {} }) as never, [])).toBe(true);
  });

  it("AC-01 tokens compare in constant time and secure deployments use prefixed cookies", () => {
    expect(sameToken("abc", "abc")).toBe(true);
    expect(sameToken("abc", "abd")).toBe(false);
    expect(sameToken("abc", "abcd")).toBe(false);
    expect(cookieNamesFor(true)).toEqual({ access: "__Host-access_token", refresh: "__Secure-refresh_token", csrf: "__Host-csrf_token" });
    const secure = new ConfigService({ NODE_ENV: "production", CORS_ORIGIN: "" });
    const prod = new CsrfGuard(reflector(), new SessionCookies(secure), secure);
    expect(() => prod.canActivate(context(request()))).toThrow(ForbiddenException);
    expect(prod.canActivate(context(request({ cookies: { "__Host-csrf_token": TOKEN } })))).toBe(true);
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

  it("AC-01 @Authenticated without a user is 401; routes without a policy are denied", () => {
    const anonymous = { method: POST, originalUrl: API_PATH };
    expect(() => guard({ [AUTHENTICATED]: true }).canActivate(context(anonymous))).toThrow(UnauthorizedException);
    expect(guard({ [AUTHENTICATED]: true }).canActivate(context(request()))).toBe(true);
    expect(() => guard({ [CAN_KEY]: "" }).canActivate(context(request()))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(anonymous))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(context(request({ user: { scopes: [VIEW] } })))).toThrow(ForbiddenException);
  });

  it("AC-01 public routes, MCP transport and non-http contexts skip the check", () => {
    const anonymous = { method: POST, originalUrl: API_PATH };
    expect(guard({ [IS_PUBLIC]: true, [CAN_KEY]: "x:y" }).canActivate(context(anonymous))).toBe(true);
    expect(guard({ [CAN_KEY]: "x:y" }).canActivate(context({ originalUrl: "/api/v1/mcp" }))).toBe(true);
    expect(() => guard({ [CAN_KEY]: "x:y" }).canActivate(context({ originalUrl: "/api/v1/clients/mcp" }))).toThrow(ForbiddenException);
    expect(guard({ [CAN_KEY]: "x:y" }).canActivate(context(anonymous, "rpc"))).toBe(true);
  });
});

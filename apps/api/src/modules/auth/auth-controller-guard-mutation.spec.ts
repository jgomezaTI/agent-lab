import { ForbiddenException, UnauthorizedException, type ExecutionContext } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import type { Response } from "express";
import { describe, expect, it } from "vitest";
import type { TenantContext } from "../authz/index.js";
import { AuthController } from "./auth.controller.js";
import { AuthModule } from "./auth.module.js";
import { IS_PUBLIC } from "./auth.decorators.js";
import type { AuthService } from "./auth.service.js";
import { JwtAuthGuard } from "./jwt-auth.guard.js";
import { SessionCookies } from "./session-cookies.service.js";
import type { SessionLookup } from "./session.service.js";
import {
  accessTokenStillValid,
  hasAdminPermissions,
  refreshIssuedAfterPasswordChange,
  restrictedSessionAllows,
  type SessionStamp,
} from "./session.token.js";

const jwt = new JwtService({ secret: "test-access-secret-test-access" });
const NOW = 1_766_000_000_000;
const EMAIL = "known@infra.test";
const PASSWORD = "correct-password";
const CLIENTS_VIEW = "clientes:ver";

function recordingResponse(): Response {
  return {} as Response;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

function exceptionBody(error: unknown): unknown {
  return (error as { getResponse: () => unknown }).getResponse();
}

describe("auth controller and module wiring", () => {
  type LoginRequest = Parameters<AuthController["login"]>[1];

  function controllerWith(calls: unknown[], cookies?: Partial<SessionCookies>): AuthController {
    const auth = {
      login: (...args: unknown[]) => {
        calls.push(["login", args[0], args[2]]);
        return Promise.resolve({ csrfToken: "c" });
      },
      refresh: (...args: unknown[]) => {
        calls.push(["refresh", args[0]]);
        return Promise.resolve({ csrfToken: "c" });
      },
      logout: (...args: unknown[]) => {
        calls.push(["logout", args[0]]);
        return Promise.resolve({ csrfToken: "c" });
      },
      describe: (tenant: unknown) => {
        calls.push(["describe", tenant]);
        return Promise.resolve({ sub: "user-1" });
      },
    } as unknown as AuthService;
    return new AuthController(auth, (cookies ?? {}) as SessionCookies);
  }

  it("forwards the request id, or 'unavailable' when the request has no string id", async () => {
    const calls: unknown[] = [];
    const controller = controllerWith(calls);
    const body = { email: EMAIL, password: PASSWORD };
    await controller.login(body, { id: "req-7" } as unknown as LoginRequest, recordingResponse());
    await controller.login(body, {} as unknown as LoginRequest, recordingResponse());
    await controller.login(body, { id: 42 } as unknown as LoginRequest, recordingResponse());
    expect(calls).toEqual([
      ["login", body, "req-7"],
      ["login", body, "unavailable"],
      ["login", body, "unavailable"],
    ]);
  });

  it("reads the refresh cookie and logs out the authenticated subject (empty when absent)", async () => {
    const calls: unknown[] = [];
    const reads: unknown[] = [];
    const request = { marker: "request" };
    const cookies = {
      read: (req: unknown, kind: string) => {
        reads.push([req, kind]);
        return "refresh-cookie";
      },
    };
    const controller = controllerWith(calls, cookies);
    type Req = Parameters<AuthController["refresh"]>[0];
    await controller.refresh(request as unknown as Req, recordingResponse());
    type LogoutReq = Parameters<AuthController["logout"]>[0];
    await controller.logout({ user: { sub: "user-9" } } as unknown as LogoutReq, recordingResponse());
    await controller.logout({} as unknown as LogoutReq, recordingResponse());
    await controller.logout({ user: {} } as unknown as LogoutReq, recordingResponse());
    expect(reads).toEqual([[request, "refresh"]]);
    expect(calls).toEqual([
      ["refresh", "refresh-cookie"],
      ["logout", "user-9"],
      ["logout", ""],
      ["logout", ""],
    ]);
  });

  it("describes the session of the current tenant", async () => {
    const calls: unknown[] = [];
    const tenant = { actorId: "user-1", isGlobal: false, customerIds: [], permissions: [] } as unknown as TenantContext;
    await expect(controllerWith(calls).me(tenant)).resolves.toEqual({ sub: "user-1" });
    expect(calls).toEqual([["describe", tenant]]);
  });

  it("labels the auth module", () => {
    expect(new AuthModule().label).toBe("auth");
  });
});

describe("JwtAuthGuard decisions", () => {
  const open: SessionStamp = { tokenVersion: 0, passwordChangedAt: null, shouldChangePassword: false };

  function context(token: string | undefined, url = "/api/v1/clients"): { ctx: ExecutionContext; request: { user?: unknown } } {
    const handler = function handler() {};
    const klass = function Handler() {};
    const request = { originalUrl: url, cookies: token === undefined ? {} : { access_token: token } };
    const ctx = {
      getType: () => "http",
      getHandler: () => handler,
      getClass: () => klass,
      switchToHttp: () => ({ getRequest: () => request }),
      handler,
      klass,
    };
    return { ctx: ctx as unknown as ExecutionContext, request: request as { user?: unknown } };
  }

  function guard(stamp: SessionStamp | null, reflector: Reflector = new Reflector()): JwtAuthGuard {
    const sessions = { findStamp: () => Promise.resolve(stamp) } as unknown as SessionLookup;
    return new JwtAuthGuard(reflector, jwt, sessions, new SessionCookies(new ConfigService({ NODE_ENV: "test" })));
  }

  const token = jwt.sign({ sub: "user-1", scopes: [], csrf: "c", ver: 0 });

  it("lets public handlers through without a cookie, checking handler and class metadata", () => {
    const seen: unknown[] = [];
    const reflector = {
      getAllAndOverride: (key: string, targets: unknown[]) => {
        seen.push([key, targets.length]);
        return true;
      },
    } as unknown as Reflector;
    const { ctx } = context(undefined);
    expect(guard(open, reflector).canActivate(ctx)).toBe(true);
    expect(seen).toEqual([[IS_PUBLIC, 2]]);
    const real = context(undefined, "/api/v1/clients");
    expect(() => guard(open).canActivate(real.ctx)).toThrow(UnauthorizedException);
  });

  it("rejects a missing or empty access cookie as unauthenticated", async () => {
    for (const value of [undefined, ""]) {
      const error = await rejection(Promise.resolve().then(() => guard(open).canActivate(context(value).ctx)));
      expect(error).toBeInstanceOf(UnauthorizedException);
      expect(exceptionBody(error)).toMatchObject({ reason: "unauthenticated" });
    }
  });

  it("rejects an invalid token, an unknown user and a stale session as unauthenticated", async () => {
    const invalid = await rejection(Promise.resolve().then(() => guard(open).canActivate(context("not-a-jwt").ctx)));
    expect(invalid).toBeInstanceOf(UnauthorizedException);
    expect(exceptionBody(invalid)).toMatchObject({ reason: "unauthenticated" });
    const unknown = await rejection(Promise.resolve(guard(null).canActivate(context(token).ctx)));
    expect(unknown).toBeInstanceOf(UnauthorizedException);
    expect(exceptionBody(unknown)).toMatchObject({ reason: "unauthenticated" });
    const stale = await rejection(Promise.resolve(guard({ ...open, tokenVersion: 4 }).canActivate(context(token).ctx)));
    expect(exceptionBody(stale)).toMatchObject({ reason: "unauthenticated" });
  });

  it("reports the restriction reason and attaches the payload to allowed requests", async () => {
    const change = await rejection(Promise.resolve(guard({ ...open, shouldChangePassword: true }).canActivate(context(token).ctx)));
    expect(change).toBeInstanceOf(ForbiddenException);
    expect(exceptionBody(change)).toMatchObject({ reason: "password_change_required" });
    const enroll = await rejection(Promise.resolve(guard({ ...open, shouldEnrollTotp: true }).canActivate(context(token).ctx)));
    expect(enroll).toBeInstanceOf(ForbiddenException);
    expect(exceptionBody(enroll)).toMatchObject({ reason: "mfa_enrollment_required" });
    const enrolled = context(token);
    await expect(guard({ ...open, shouldEnrollTotp: false }).canActivate(enrolled.ctx)).resolves.toBe(true);
    expect(enrolled.request.user).toMatchObject({ sub: "user-1" });
  });
});

describe("session token edge cases", () => {
  const changed = new Date(NOW);

  it("treats mixed permission lists as administrative when any permission is administrative", () => {
    expect(hasAdminPermissions([{ permission: { code: "usuarios:ver" } }, { permission: { code: CLIENTS_VIEW } }])).toBe(true);
    expect(hasAdminPermissions([{ permission: { code: CLIENTS_VIEW } }, { permission: { code: "permisos:ver" } }])).toBe(true);
    expect(hasAdminPermissions([{ permission: { code: CLIENTS_VIEW } }])).toBe(false);
    expect(hasAdminPermissions([])).toBe(false);
  });

  it("rejects tokens issued in the same second as the password change", () => {
    const sameSecond = Math.floor(NOW / 1000);
    const stamp: SessionStamp = { tokenVersion: 0, passwordChangedAt: changed, shouldChangePassword: false };
    const payload = { sub: "u", scopes: [], csrf: "c", ver: 0, iat: sameSecond };
    expect(accessTokenStillValid(stamp, payload)).toBe(false);
    expect(refreshIssuedAfterPasswordChange(stamp, sameSecond)).toBe(false);
    expect(accessTokenStillValid(stamp, { ...payload, iat: sameSecond + 1 })).toBe(true);
    expect(refreshIssuedAfterPasswordChange(stamp, sameSecond + 1)).toBe(true);
  });

  it("only allows restricted sessions on the exact auth endpoints", () => {
    expect(restrictedSessionAllows("/api/v1/auth/logout")).toBe(true);
    expect(restrictedSessionAllows("/api/v1/auth/password/")).toBe(true);
    expect(restrictedSessionAllows("/api/v1/auth/mfa/enroll?next=1")).toBe(true);
    expect(restrictedSessionAllows("/api/v1/auth/me/extra")).toBe(false);
    expect(restrictedSessionAllows("/api/v1/auth/mfa/confirm/extra")).toBe(false);
    expect(restrictedSessionAllows("/api/v1/auth/roles")).toBe(false);
  });
});

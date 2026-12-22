import { createHash } from "node:crypto";
import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import argon2 from "argon2";
import type { Response } from "express";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { setAuditSink, type AuditEvent } from "../../logging/audit-log.js";
import type { RateLimiter } from "../throttle/index.js";
import type { AuthRepository } from "./auth.repository.js";
import type { AuthUserRecord } from "./auth.repository.js";
import { AuthService } from "./auth.service.js";
import type { TotpCipherService } from "./totp-cipher.service.js";

const REFRESH_PATH = "/api/v1/auth";
const LAX = "lax";
const USER_ID = "user-1";
const ACCESS_COOKIE = "access_token";
const ACCESS_SECRET = "test-access-secret-test-access";
const REFRESH_SECRET = "test-refresh-secret-test-refresh";
const VAULT_KEY = "b2".repeat(32);
const PASSWORD = "correct-password";
const EMAIL = "known@infra.test";
const NOW = 1_766_000_000_000;
const DAY_MS = 86_400_000;
const REFRESH_TTL_MS = 604_800_000;
const FAMILY_TTL_MS = 2_592_000_000;

const jwt = new JwtService({ secret: ACCESS_SECRET });
const config = new ConfigService({ JWT_REFRESH_SECRET: REFRESH_SECRET, VAULT_MASTER_KEY: VAULT_KEY });
const clock = { now: (): number => NOW };
const ids = {
  uuid: (): string => "00000000-0000-4000-8000-000000000001",
  bytes: (size: number): Buffer => Buffer.alloc(size, 1),
};

const fixture = { passwordHash: "" };
beforeAll(async () => {
  fixture.passwordHash = await argon2.hash(PASSWORD, { type: argon2.argon2id });
});

afterEach(() => {
  setAuditSink(() => undefined);
});

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(() => null, (error: unknown) => error);
}

interface CookieCall {
  readonly kind: "set" | "clear";
  readonly name: string;
  readonly value: string;
  readonly options: Record<string, unknown>;
}

function recordingResponse(header?: unknown): Response & { calls: CookieCall[] } {
  const calls: CookieCall[] = [];
  const jar = new Map<string, string>();
  const res = {
    calls,
    cookie(name: string, value: string, options: Record<string, unknown>) {
      calls.push({ kind: "set", name, value, options });
      jar.set(name, value);
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      calls.push({ kind: "clear", name, value: "", options });
      jar.delete(name);
    },
    getHeader(name: string) {
      if (name !== "set-cookie") return undefined;
      if (header !== undefined) return header;
      return [...jar].map(([key, value]) => key + "=" + value + "; Path=/");
    },
  };
  return res as unknown as Response & { calls: CookieCall[] };
}

function user(partial: Partial<AuthUserRecord> = {}): AuthUserRecord {
  return {
    id: USER_ID,
    email: EMAIL,
    passwordHash: fixture.passwordHash,
    tokenVersion: 0,
    shouldChangePassword: false,
    passwordChangedAt: null,
    permissions: [],
    ...partial,
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}



describe("AuthService session behaviour", () => {
  interface RepoCalls {
    created: Record<string, unknown>[];
    lookups: string[];
  }

  function repoFor(record: AuthUserRecord | null, calls: RepoCalls, refreshRow?: Record<string, unknown> | null): AuthRepository {
    return {
      findUserByEmail: () => Promise.resolve(record),
      findUserById: () => Promise.resolve(record),
      findStamp: () => Promise.resolve(null),
      savePendingTotpSecret: () => Promise.resolve(undefined),
      enableTotp: () => Promise.resolve(undefined),
      createRefresh: (input: Record<string, unknown>) => {
        calls.created.push(input);
        return Promise.resolve(undefined);
      },
      findRefreshByHash: (hash: string) => {
        calls.lookups.push(hash);
        return Promise.resolve(refreshRow ?? null);
      },
      revokeById: () => Promise.resolve(true),
      revokeFamily: () => Promise.resolve(undefined),
      revokeSessions: () => Promise.resolve(undefined),
    } as unknown as AuthRepository;
  }

  function service(repo: AuthRepository, extra: { limiter?: RateLimiter; cipher?: TotpCipherService; config?: ConfigService } = {}): AuthService {
    return new AuthService(repo, jwt, extra.config ?? config, clock, ids, extra.limiter, extra.cipher);
  }

  function freshCalls(): RepoCalls {
    return { created: [], lookups: [] };
  }

  it("issues httpOnly session cookies scoped to their paths and returns the csrf cookie value", async () => {
    const calls = freshCalls();
    const res = recordingResponse();
    const result = await service(repoFor(user(), calls)).login({ email: EMAIL, password: PASSWORD }, res);
    const csrf = "01".repeat(16);
    expect(result).toEqual({ csrfToken: csrf });
    expect(res.calls.map((call) => [call.kind, call.name, call.options])).toEqual([
      ["set", ACCESS_COOKIE, { httpOnly: true, sameSite: LAX, path: "/", secure: false }],
      ["set", "refresh_token", { httpOnly: true, sameSite: LAX, path: REFRESH_PATH, secure: false }],
      ["set", "csrf_token", { httpOnly: false, sameSite: LAX, path: "/", secure: false }],
    ]);
    expect(res.calls[2]?.value).toBe(csrf);
    const access = jwt.decode<{ exp: number; iat: number; sub: string }>(res.calls[0]?.value ?? "");
    expect(access.sub).toBe(USER_ID);
    expect(access.exp - access.iat).toBe(900);
    const refresh = jwt.decode<{ exp: number; iat: number; family: string }>(res.calls[1]?.value ?? "");
    expect(refresh.exp - refresh.iat).toBe(604_800);
    expect(calls.created).toEqual([
      {
        userId: USER_ID,
        familyId: "00000000-0000-4000-8000-000000000001",
        tokenHash: sha256(res.calls[1]?.value ?? ""),
        expiresAt: new Date(NOW + REFRESH_TTL_MS),
        familyExpiresAt: new Date(NOW + FAMILY_TTL_MS),
      },
    ]);
  });

  it("uses __Host-/__Secure- cookies marked Secure in production", async () => {
    const prod = new ConfigService({ JWT_REFRESH_SECRET: REFRESH_SECRET, NODE_ENV: "production" });
    const res = recordingResponse();
    await service(repoFor(user(), freshCalls()), { config: prod }).login({ email: EMAIL, password: PASSWORD }, res);
    expect(res.calls.map((call) => [call.name, call.options.secure])).toEqual([
      ["__Host-access_token", true],
      ["__Secure-refresh_token", true],
      ["__Host-csrf_token", true],
    ]);
  });

  it("caps the refresh expiry at the family expiry and keeps the family on refresh", async () => {
    const refresh = jwt.sign({ sub: USER_ID, family: "fam-1", jti: "j" }, { secret: REFRESH_SECRET });
    const familyExpiresAt = new Date(NOW + DAY_MS);
    const calls = freshCalls();
    const row = { id: "row-1", revokedAt: null, expiresAt: new Date(NOW + 60_000), familyExpiresAt, familyId: "fam-1" };
    const res = recordingResponse();
    await expect(service(repoFor(user(), calls, row)).refresh(refresh, res)).resolves.toEqual({ csrfToken: "01".repeat(16) });
    expect(calls.lookups).toEqual([sha256(refresh)]);
    expect(calls.created[0]).toMatchObject({ familyId: "fam-1", expiresAt: familyExpiresAt, familyExpiresAt });
    expect(res.calls[1]?.options).toEqual({ httpOnly: true, sameSite: LAX, path: REFRESH_PATH, secure: false });
  });

  it("accepts a refresh token expiring exactly now but not a family expiring exactly now", async () => {
    const refresh = jwt.sign({ sub: USER_ID, family: "fam-1", jti: "j" }, { secret: REFRESH_SECRET });
    const base = { id: "row-1", revokedAt: null, familyId: "fam-1" };
    const atExpiry = { ...base, expiresAt: new Date(NOW), familyExpiresAt: new Date(NOW + DAY_MS) };
    await expect(service(repoFor(user(), freshCalls(), atExpiry)).refresh(refresh, recordingResponse())).resolves.toBeDefined();
    const familyAtNow = { ...base, expiresAt: new Date(NOW + 60_000), familyExpiresAt: new Date(NOW) };
    await expect(service(repoFor(user(), freshCalls(), familyAtNow)).refresh(refresh, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const expired = { ...base, expiresAt: new Date(NOW - 1), familyExpiresAt: new Date(NOW + DAY_MS) };
    await expect(service(repoFor(user(), freshCalls(), expired)).refresh(refresh, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("rejects missing, empty, unknown or unverifiable refresh tokens", async () => {
    const svc = service(repoFor(user(), freshCalls(), null));
    await expect(svc.refresh(undefined, recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.refresh("", recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.refresh("not-a-jwt", recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    const unknown = jwt.sign({ sub: USER_ID }, { secret: REFRESH_SECRET });
    await expect(svc.refresh(unknown, recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    const revoked = { id: "row-1", revokedAt: new Date(NOW), expiresAt: new Date(NOW + 1000), familyExpiresAt: new Date(NOW + DAY_MS), familyId: "f" };
    await expect(service(repoFor(user(), freshCalls(), revoked)).refresh(unknown, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const valid = { ...revoked, revokedAt: null };
    await expect(service(repoFor(null, freshCalls(), valid)).refresh(unknown, recordingResponse())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("clears session cookies on logout and rotates the csrf cookie", async () => {
    const res = recordingResponse();
    const csrf = "01".repeat(16);
    await expect(service(repoFor(user(), freshCalls())).logout(USER_ID, res)).resolves.toEqual({ csrfToken: csrf });
    expect(res.calls).toEqual([
      { kind: "clear", name: ACCESS_COOKIE, value: "", options: { path: "/", secure: false } },
      { kind: "clear", name: "refresh_token", value: "", options: { path: REFRESH_PATH, secure: false } },
      { kind: "set", name: "csrf_token", value: csrf, options: { httpOnly: false, sameSite: LAX, path: "/", secure: false } },
    ]);
  });

  it("returns the csrf value from array or string set-cookie headers and ignores other cookies", async () => {
    const login = async (header: unknown): Promise<string> =>
      (await service(repoFor(user(), freshCalls())).login({ email: EMAIL, password: PASSWORD }, recordingResponse(header))).csrfToken;
    expect(await login(["other=1; Path=/", "csrf_token=abc; Path=/; SameSite=Lax"])).toBe("abc");
    expect(await login("csrf_token=xyz; Path=/")).toBe("xyz");
    expect(await login(["other=1; Path=/", "xcsrf_token=nope"])).toBe("");
    expect(await login(undefined as unknown)).toBe("01".repeat(16));
    expect(await login(42)).toBe("");
    expect(await login({ cookie: "csrf_token=obj" })).toBe("");
  });

  it("audits successful and failed logins with the request id", async () => {
    const events: AuditEvent[] = [];
    setAuditSink((event) => events.push(event));
    const svc = service(repoFor(user(), freshCalls()));
    await svc.login({ email: EMAIL, password: PASSWORD }, recordingResponse(), "req-ok");
    await rejection(svc.login({ email: EMAIL, password: "wrong-password" }, recordingResponse(), "req-bad"));
    await rejection(svc.login({ email: EMAIL, password: PASSWORD }, recordingResponse()));
    expect(events).toEqual([
      { actor: USER_ID, action: "login", resource: "session", result: "ok", requestId: "req-ok" },
      { actor: "anonymous", action: "login_failed", resource: "session", result: "denied", requestId: "req-bad" },
      { actor: USER_ID, action: "login", resource: "session", result: "ok", requestId: "unavailable" },
    ]);
  });

  it("counts lockout per account regardless of email case and surrounding spaces", async () => {
    const blocked: { key: string; limit: number }[] = [];
    const allowed: { key: string; window: unknown }[] = [];
    const limiter = {
      isBlocked: (key: string, limit: number) => {
        blocked.push({ key, limit });
        return Promise.resolve(false);
      },
      isAllowed: (key: string, window: unknown) => {
        allowed.push({ key, window });
        return Promise.resolve(true);
      },
    } as unknown as RateLimiter;
    const svc = service(repoFor(user(), freshCalls()), { limiter });
    await svc.login({ email: "Known@Infra.TEST", password: PASSWORD }, recordingResponse());
    await rejection(svc.login({ email: EMAIL, password: "wrong-password" }, recordingResponse()));
    const key = "login-account:" + sha256(EMAIL);
    expect(blocked).toEqual([
      { key, limit: 5 },
      { key, limit: 5 },
    ]);
    expect(allowed).toEqual([{ key, window: { ttlMs: 900_000, limit: 5 } }]);
  });

  it("rejects users whose stored hash is not an argon2 hash", async () => {
    const svc = service(repoFor(user({ passwordHash: PASSWORD }), freshCalls()));
    await expect(svc.login({ email: EMAIL, password: PASSWORD }, recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
    const notString = service(repoFor(user({ passwordHash: 12 as unknown as string }), freshCalls()));
    await expect(notString.login({ email: EMAIL, password: PASSWORD }, recordingResponse())).rejects.toBeInstanceOf(UnauthorizedException);
  });

});

import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import argon2 from "argon2";
import type { Response } from "express";
import { describe, expect, it } from "vitest";
import { SystemIdGenerator } from "../platform/index.js";
import type { RateLimiter } from "../throttle/index.js";
import type { AuthRepository, AuthUserRecord } from "./auth.repository.js";
import { AuthController } from "./auth.controller.js";
import { SessionCookies } from "./session-cookies.service.js";
import { AuthService } from "./auth.service.js";
import { TotpCipherService } from "./totp-cipher.service.js";
import { generateTotpCode, generateTotpSecret } from "./totp.token.js";

const accessSecret = "test-access-secret-test-access";
const refreshSecret = "test-refresh-secret-test-refresh";
const vaultKey = "b2".repeat(32);
const knownPassword = "correct-password";
const wrongPassword = "wrong-password";
const knownEmail = "known@infra.test";
const jwt = new JwtService({ secret: accessSecret });
const config = new ConfigService({ JWT_REFRESH_SECRET: refreshSecret, VAULT_MASTER_KEY: vaultKey });
const clock = { now: (): number => Date.now() };
const ids = { uuid: (): string => "00000000-0000-4000-8000-000000000001", bytes: (size: number): Buffer => Buffer.alloc(size, 1) };
const cipher = new TotpCipherService(config, new SystemIdGenerator());

function response(): Response & { jar: Record<string, string> } {
  const jar: Record<string, string> = {};
  return {
    jar,
    cookie(name: string, value: string) {
      jar[name] = value;
    },
    clearCookie(name: string) {
      jar[name] = "";
    },
    getHeader(name: string) {
      return name === "set-cookie" ? Object.entries(jar).map(([key, value]) => `${key}=${value}`) : undefined;
    },
  } as unknown as Response & { jar: Record<string, string> };
}

function user(partial: Partial<AuthUserRecord> & Pick<AuthUserRecord, "passwordHash">): AuthUserRecord {
  return { id: "user-1", email: knownEmail, tokenVersion: 0, shouldChangePassword: false, passwordChangedAt: null, permissions: [], ...partial };
}

describe("auth hardening: atomic refresh, family timeout, per-account lockout and TOTP", () => {
  it("revokes the whole family when a concurrent refresh loses atomic revocation", async () => {
    const passwordHash = await argon2.hash(knownPassword, { type: argon2.argon2id });
    const refresh = jwt.sign({ sub: "user-1", family: "fam-1", jti: "jti-race" }, { secret: refreshSecret });
    const created: string[] = [];
    const revokedFamilies: string[] = [];
    const repo = {
      findRefreshByHash: () => Promise.resolve({ id: "row-1", revokedAt: null, expiresAt: new Date(Date.now() + 60_000), familyExpiresAt: new Date(Date.now() + 86_400_000), familyId: "fam-1" }),
      revokeById: () => Promise.resolve(false),
      revokeFamily: (familyId: string) => Promise.resolve(revokedFamilies.push(familyId)),
      findUserById: () => Promise.resolve(user({ passwordHash })),
      createRefresh: () => Promise.resolve(created.push("issued")),
    } as unknown as AuthRepository;
    const service = new AuthService(repo, jwt, config, clock, ids);
    await expect(service.refresh(refresh, response())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(revokedFamilies).toEqual(["fam-1"]);
    expect(created).toEqual([]);
  });

  it("rejects refresh once the absolute family expiry has elapsed", async () => {
    const passwordHash = await argon2.hash(knownPassword, { type: argon2.argon2id });
    const refresh = jwt.sign({ sub: "user-1", family: "fam-1", jti: "jti-exp" }, { secret: refreshSecret });
    const created: string[] = [];
    const repo = {
      findRefreshByHash: () => Promise.resolve({ id: "row-1", revokedAt: null, expiresAt: new Date(Date.now() + 60_000), familyExpiresAt: new Date(Date.now() - 1000), familyId: "fam-1" }),
      revokeById: () => Promise.resolve(true),
      findUserById: () => Promise.resolve(user({ passwordHash })),
      createRefresh: () => Promise.resolve(created.push("issued")),
    } as unknown as AuthRepository;
    const service = new AuthService(repo, jwt, config, clock, ids);
    await expect(service.refresh(refresh, response())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(created).toEqual([]);
  });

  it("locks an account after 5 failed attempts even when the right password is presented", async () => {
    const passwordHash = await argon2.hash(knownPassword, { type: argon2.argon2id });
    const counts = new Map<string, number>();
    const limiter = {
      isBlocked: (key: string, limit: number) => Promise.resolve((counts.get(key) ?? 0) >= limit),
      isAllowed: (key: string, window: { limit: number }) => {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return Promise.resolve(next <= window.limit);
      },
    } as unknown as RateLimiter;
    const service = new AuthService(
      { findUserByEmail: () => Promise.resolve(user({ passwordHash })), createRefresh: () => Promise.resolve(undefined) } as unknown as AuthRepository,
      jwt,
      config,
      clock,
      ids,
      limiter,
    );
    for (let i = 0; i < 5; i += 1) {
      await expect(service.login({ email: knownEmail, password: wrongPassword }, response())).rejects.toBeInstanceOf(UnauthorizedException);
    }
    await expect(service.login({ email: knownEmail, password: knownPassword }, response())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("enforces encrypted TOTP code on login and supports enroll/confirm for admin accounts", async () => {
    const passwordHash = await argon2.hash(knownPassword, { type: argon2.argon2id });
    const fixedNow = 1_766_000_000_000;
    let storedCiphertext: string | null = null;
    let isEnabled = false;
    const adminPermissions = [{ permission: { code: "auditoria:ver" } }];
    const currentUser = (): AuthUserRecord =>
      user({
        passwordHash,
        permissions: adminPermissions,
        hasTotpEnabled: isEnabled,
        shouldEnrollTotp: !isEnabled,
        totpSecret: storedCiphertext,
      });
    const repo = {
      findUserByEmail: () => Promise.resolve(currentUser()),
      findUserById: () => Promise.resolve(currentUser()),
      savePendingTotpSecret: (_id: string, encrypted: string) => {
        storedCiphertext = encrypted;
        isEnabled = false;
        return Promise.resolve(undefined);
      },
      enableTotp: () => {
        isEnabled = true;
        return Promise.resolve(undefined);
      },
      createRefresh: () => Promise.resolve(undefined),
    } as unknown as AuthRepository;
    const service = new AuthService(repo, jwt, config, { now: () => fixedNow }, ids, undefined, cipher);

    // 1. Admin without TOTP gets restricted session (no business scopes)
    const restrictedRes = response();
    await service.login({ email: knownEmail, password: knownPassword }, restrictedRes);
    const restrictedPayload = jwt.verify<{ scopes: string[] }>(restrictedRes.jar["access_token"] ?? "");
    expect(restrictedPayload.scopes).toEqual([]);

    // 2. Enroll stores AES-256-GCM ciphertext (never plaintext)
    const enrolled = await service.enrollTotp("user-1");
    expect(storedCiphertext).not.toBeNull();
    expect(storedCiphertext).not.toContain(enrolled.secret);
    expect(enrolled.otpauthUri).toContain("otpauth://totp/");

    // 3. Confirm rejects bad code, then activates TOTP and issues full scopes
    await expect(service.confirmTotp("user-1", { totpCode: "000000" }, response())).rejects.toBeInstanceOf(UnauthorizedException);
    const validCode = generateTotpCode(enrolled.secret, fixedNow) ?? "";
    const confirmedRes = response();
    await service.confirmTotp("user-1", { totpCode: validCode }, confirmedRes);
    const fullPayload = jwt.verify<{ scopes: string[] }>(confirmedRes.jar["access_token"] ?? "");
    expect(fullPayload.scopes).toEqual(["auditoria:ver"]);

    // 4. Subsequent login requires valid TOTP code
    await expect(service.login({ email: knownEmail, password: knownPassword }, response())).rejects.toBeInstanceOf(UnauthorizedException);
    const okRes = response();
    await service.login({ email: knownEmail, password: knownPassword, totpCode: validCode }, okRes);
    expect(okRes.jar["access_token"]).toBeDefined();
    expect(generateTotpSecret().length).toBeGreaterThan(16);

    const missingService = new AuthService({ findUserById: () => Promise.resolve(null) } as unknown as AuthRepository, jwt, config, clock, ids, undefined, cipher);
    await expect(missingService.enrollTotp("missing")).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(missingService.confirmTotp("missing", { totpCode: "123456" }, response())).rejects.toBeInstanceOf(UnauthorizedException);

    const noCipherService = new AuthService(
      { findUserById: () => Promise.resolve({ id: "u1", email: null, name: "A", passwordHash: "", tokenVersion: 1, passwordChangedAt: null, shouldChangePassword: false, hasTotpEnabled: false, totpSecret: null, shouldEnrollTotp: true, permissions: [] }) } as unknown as AuthRepository,
      jwt,
      config,
      clock,
      ids,
    );
    await expect(noCipherService.enrollTotp("u1")).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(noCipherService.confirmTotp("u1", { totpCode: "123456" }, response())).rejects.toBeInstanceOf(UnauthorizedException);

    const emptySecretService = new AuthService(
      { findUserById: () => Promise.resolve({ id: "u1", email: null, name: "A", passwordHash: "", tokenVersion: 1, passwordChangedAt: null, shouldChangePassword: false, hasTotpEnabled: false, totpSecret: null, shouldEnrollTotp: true, permissions: [] }) } as unknown as AuthRepository,
      jwt,
      config,
      clock,
      ids,
      undefined,
      cipher,
    );
    await expect(emptySecretService.confirmTotp("u1", { totpCode: "123456" }, response())).rejects.toBeInstanceOf(UnauthorizedException);

    const calls: string[] = [];
    const controller = new AuthController({
      enrollTotp: (sub: string) => {
        calls.push(`enroll:${sub}`);
        return Promise.resolve({ secret: "ABC", otpauthUri: "otpauth://totp/x" });
      },
      confirmTotp: (sub: string) => {
        calls.push(`confirm:${sub}`);
        return Promise.resolve({ csrfToken: "tok" });
      },
    } as unknown as AuthService, new SessionCookies(config));
    type AuthReq = Parameters<AuthController["enrollMfa"]>[0];
    await controller.enrollMfa({ user: { sub: "u1" } } as unknown as AuthReq);
    await controller.enrollMfa({} as unknown as AuthReq);
    await controller.confirmMfa({ user: { sub: "u1" } } as unknown as AuthReq, { totpCode: "123456" }, response());
    await controller.confirmMfa({} as unknown as AuthReq, { totpCode: "123456" }, response());
    expect(calls).toEqual(["enroll:u1", "enroll:", "confirm:u1", "confirm:"]);
  });
});

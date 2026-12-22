import { createHash } from "node:crypto";
import { Injectable, Optional, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { loginSchema, mfaConfirmSchema, type MfaEnrollResponse, type SessionView } from "@agentlab/contracts/auth";
import argon2 from "argon2";
import type { Response } from "express";
import { configString } from "../../config/read.js";
import { emitAudit } from "../../logging/audit-log.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";
import { RateLimiter } from "../throttle/index.js";
import { AuthRepository, type AuthUserRecord } from "./auth.repository.js";
import { cookieNamesFor, isSecureDeployment, type SessionCookieNames } from "./session-cookies.service.js";
import { businessScopes, refreshIssuedAfterPasswordChange } from "./session.token.js";
import { TotpCipherService } from "./totp-cipher.service.js";
import { generateTotpSecret, totpOtpAuthUri, verifyTotpCode } from "./totp.token.js";

const REFRESH_TTL_MS = 604_800_000;
const REFRESH_FAMILY_TTL_MS = 2_592_000_000;
const ACCOUNT_LOCKOUT_WINDOW_MS = 900_000;
const ACCOUNT_LOCKOUT_LIMIT = 5;
const CSRF_BYTES = 16;
const REFRESH_PATH = "/api/v1/auth";
const TOTP_ISSUER = "AgentLab";

/** Argon2id (m=65536, t=3, p=4), the same parameters as real password hashes. */
export const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$i+7v1Y65Et9pQzNYgwqHlw$5tzWjRR6z6jn37Vtr+n0w5HuSE4sjifWd8r4yqclQ4Y";

function storedPasswordHash(user: AuthUserRecord | null): string | null {
  const hash = user?.passwordHash;
  if (typeof hash !== "string" || !hash.startsWith("$argon2")) {
    return null;
  }
  return hash;
}

function isAccountDisabled(user: AuthUserRecord): boolean {
  return user.isActive === false || user.isLocked === true || user.isBlocked === true || user.isEmailVerified === false;
}

function resolveTotpSecret(user: AuthUserRecord, cipher: TotpCipherService | undefined): string {
  const stored = user.totpSecret ?? "";
  if (stored === "") return "";
  if (cipher !== undefined) {
    return cipher.open(stored, user.id) ?? "";
  }
  return stored;
}

function isTotpRejected(input: {
  readonly user: AuthUserRecord;
  readonly totpCode: string | undefined;
  readonly nowMs: number;
  readonly cipher: TotpCipherService | undefined;
}): boolean {
  if (input.user.hasTotpEnabled !== true) return false;
  const secret = resolveTotpSecret(input.user, input.cipher);
  return input.totpCode === undefined || secret === "" || !verifyTotpCode(secret, input.totpCode, input.nowMs);
}

interface LoginCheck {
  readonly user: AuthUserRecord | null;
  readonly isPasswordValid: boolean;
  readonly totpCode: string | undefined;
  readonly nowMs: number;
  readonly cipher: TotpCipherService | undefined;
}

/** Every login 401 is decided only after a real hash or the dummy hash was verified. */
function loginRejected({ user, isPasswordValid, totpCode, nowMs, cipher }: LoginCheck): boolean {
  if (user === null || !isPasswordValid || storedPasswordHash(user) === null) return true;
  return isAccountDisabled(user) || isTotpRejected({ user, totpCode, nowMs, cipher });
}

function cookieLines(header: unknown): string[] {
  if (Array.isArray(header)) return header.map((line) => String(line));
  if (typeof header === "string") return [header];
  return [];
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function accountLockoutKey(email: string): string {
  return `login-account:${hashToken(email.trim().toLowerCase())}`;
}

export interface SessionSource {
  readonly actorId: string;
  readonly isGlobal: boolean;
  readonly customerIds: readonly string[];
  readonly permissions: readonly string[];
}

@Injectable()
export class AuthService {
  constructor(
    private readonly users: AuthRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly clock: SystemClock,
    private readonly ids: SystemIdGenerator,
    @Optional() private readonly rateLimiter?: RateLimiter,
    @Optional() private readonly totpCipher?: TotpCipherService,
  ) {}

  async login(body: unknown, res: Response, requestId = "unavailable"): Promise<{ csrfToken: string }> {
    const input = loginSchema.parse(body);
    const lockKey = accountLockoutKey(input.email);
    const isLocked = (await this.rateLimiter?.isBlocked(lockKey, ACCOUNT_LOCKOUT_LIMIT)) === true;
    const user = await this.users.findUserByEmail(input.email);
    const isValid = await this.verifyPresentedPassword(storedPasswordHash(user), input.password);
    if (isLocked || user === null || loginRejected({ user, isPasswordValid: isValid, totpCode: input.totpCode, nowMs: this.clock.now(), cipher: this.totpCipher })) {
      if (!isLocked) {
        await this.rateLimiter?.isAllowed(lockKey, { ttlMs: ACCOUNT_LOCKOUT_WINDOW_MS, limit: ACCOUNT_LOCKOUT_LIMIT });
      }
      emitAudit({ actor: "anonymous", action: "login_failed", resource: "session", result: "denied", requestId });
      throw new UnauthorizedException();
    }
    emitAudit({ actor: user.id, action: "login", resource: "session", result: "ok", requestId });
    const familyExpiresAt = new Date(this.clock.now() + REFRESH_FAMILY_TTL_MS);
    await this.issue({ res, user, familyId: this.ids.uuid(), familyExpiresAt });
    return { csrfToken: this.readCsrf(res) };
  }

  async enrollTotp(userId: string): Promise<MfaEnrollResponse> {
    const user = await this.users.findUserById(userId);
    if (user === null || this.totpCipher === undefined) {
      throw new UnauthorizedException();
    }
    const secret = generateTotpSecret();
    const encrypted = this.totpCipher.seal(secret, user.id);
    await this.users.savePendingTotpSecret(user.id, encrypted);
    return {
      secret,
      otpauthUri: totpOtpAuthUri({ issuer: TOTP_ISSUER, accountName: user.email ?? user.id, secret }),
    };
  }

  async confirmTotp(userId: string, body: unknown, res: Response): Promise<{ csrfToken: string }> {
    const input = mfaConfirmSchema.parse(body);
    const user = await this.users.findUserById(userId);
    if (user === null || this.totpCipher === undefined) {
      throw new UnauthorizedException();
    }
    const secret = resolveTotpSecret(user, this.totpCipher);
    if (secret === "" || !verifyTotpCode(secret, input.totpCode, this.clock.now())) {
      throw new UnauthorizedException();
    }
    await this.users.enableTotp(user.id);
    const updatedUser: AuthUserRecord = { ...user, hasTotpEnabled: true, shouldEnrollTotp: false };
    const familyExpiresAt = new Date(this.clock.now() + REFRESH_FAMILY_TTL_MS);
    await this.issue({ res, user: updatedUser, familyId: this.ids.uuid(), familyExpiresAt });
    return { csrfToken: this.readCsrf(res) };
  }

  async refresh(refreshToken: string | undefined, res: Response): Promise<{ csrfToken: string }> {
    if (refreshToken === undefined || refreshToken.length === 0) {
      throw new UnauthorizedException();
    }
    const payload = this.readRefresh(refreshToken);
    const row = await this.users.findRefreshByHash(hashToken(refreshToken));
    if (row === null) throw new UnauthorizedException();
    if (row.revokedAt !== null) {
      await this.users.revokeFamily(row.familyId);
      throw new UnauthorizedException();
    }
    const now = this.clock.now();
    if (row.expiresAt.getTime() < now || row.familyExpiresAt.getTime() <= now) {
      throw new UnauthorizedException();
    }
    const isRevoked = await this.users.revokeById(row.id);
    if (!isRevoked) {
      await this.users.revokeFamily(row.familyId);
      throw new UnauthorizedException();
    }
    const user = await this.users.findUserById(payload.sub);
    if (user === null || !refreshIssuedAfterPasswordChange(user, payload.iat)) {
      throw new UnauthorizedException();
    }
    await this.issue({ res, user, familyId: row.familyId, familyExpiresAt: row.familyExpiresAt });
    return { csrfToken: this.readCsrf(res) };
  }

  async logout(userId: string, res: Response): Promise<{ csrfToken: string }> {
    await this.users.revokeSessions(userId);
    const csrf = this.ids.bytes(CSRF_BYTES).toString("hex");
    const names = this.cookieNames();
    res.clearCookie(names.access, { path: "/", secure: this.cookieSecure() });
    res.clearCookie(names.refresh, { path: REFRESH_PATH, secure: this.cookieSecure() });
    res.cookie(names.csrf, csrf, { httpOnly: false, sameSite: "lax", path: "/", secure: this.cookieSecure() });
    return { csrfToken: csrf };
  }

  async describe(tenant: SessionSource): Promise<SessionView> {
    const stamp = await this.users.findStamp(tenant.actorId);
    return {
      sub: tenant.actorId,
      isGlobal: tenant.isGlobal,
      customerIds: [...tenant.customerIds],
      permissions: [...tenant.permissions],
      hasTotpEnabled: stamp?.hasTotpEnabled ?? false,
      shouldEnrollTotp: stamp?.shouldEnrollTotp ?? false,
    };
  }

  private cookieSecure(): boolean {
    return isSecureDeployment(this.config);
  }

  private cookieNames(): SessionCookieNames {
    return cookieNamesFor(this.cookieSecure());
  }

  private async verifyPresentedPassword(hash: string | null, password: string): Promise<boolean> {
    return argon2.verify(hash ?? DUMMY_PASSWORD_HASH, password);
  }

  private readRefresh(refreshToken: string): { sub: string; iat?: number } {
    try {
      return this.jwt.verify(refreshToken, {
        secret: configString(this.config, "JWT_REFRESH_SECRET"),
      });
    } catch {
      throw new UnauthorizedException();
    }
  }

  private async issue({ res, user, familyId, familyExpiresAt }: { res: Response; user: AuthUserRecord; familyId: string; familyExpiresAt: Date }): Promise<void> {
    const csrf = this.ids.bytes(CSRF_BYTES).toString("hex");
    const access = this.jwt.sign(
      { sub: user.id, scopes: businessScopes(user), csrf, ver: user.tokenVersion },
      { expiresIn: "15m" },
    );
    const refresh = this.jwt.sign(
      { sub: user.id, family: familyId, jti: this.ids.uuid() },
      { secret: configString(this.config, "JWT_REFRESH_SECRET"), expiresIn: "7d" },
    );
    const expiresAt = new Date(Math.min(this.clock.now() + REFRESH_TTL_MS, familyExpiresAt.getTime()));
    await this.users.createRefresh({
      userId: user.id,
      familyId,
      tokenHash: hashToken(refresh),
      expiresAt,
      familyExpiresAt,
    });
    const names = this.cookieNames();
    res.cookie(names.access, access, { httpOnly: true, sameSite: "lax", path: "/", secure: this.cookieSecure() });
    res.cookie(names.refresh, refresh, { httpOnly: true, sameSite: "lax", path: REFRESH_PATH, secure: this.cookieSecure() });
    res.cookie(names.csrf, csrf, { httpOnly: false, sameSite: "lax", path: "/", secure: this.cookieSecure() });
  }

  private readCsrf(res: Response): string {
    const header = res.getHeader("set-cookie");
    const lines = cookieLines(header);
    const prefix = `${this.cookieNames().csrf}=`;
    const line = lines.find((entry) => entry.startsWith(prefix));
    return line === undefined ? "" : (line.slice(prefix.length).split(";")[0] ?? "");
  }
}

import { createHash } from "node:crypto";
import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { loginSchema, type SessionView } from "@agentlab/contracts/auth";
import argon2 from "argon2";
import type { Response } from "express";
import { configString } from "../../config/read.js";
import { AuthRepository, type AuthUserRecord } from "./auth.repository.js";
import { cookieNamesFor, isSecureDeployment, type SessionCookieNames } from "./session-cookies.service.js";
import { businessScopes, refreshIssuedAfterPasswordChange } from "./session.token.js";
import { emitAudit } from "../../logging/audit-log.js";
import { SystemClock, SystemIdGenerator } from "../platform/index.js";

const REFRESH_TTL_MS = 604_800_000;
const CSRF_BYTES = 16;
const REFRESH_PATH = "/api/v1/auth";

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

/** Every login 401 is decided only after a real hash or the dummy hash was verified. */
function loginRejected(user: AuthUserRecord | null, isPasswordValid: boolean): boolean {
  if (user === null || !isPasswordValid || storedPasswordHash(user) === null) {
    return true;
  }
  if (user.isActive === false || user.isLocked === true || user.isBlocked === true) {
    return true;
  }
  if (user.isEmailVerified === false) {
    return true;
  }
  return false;
}

function cookieLines(header: unknown): string[] {
  if (Array.isArray(header)) return header.map((line) => String(line));
  if (typeof header === "string") return [header];
  return [];
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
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
  ) {}

  async login(body: unknown, res: Response, requestId = "unavailable"): Promise<{ csrfToken: string }> {
    const input = loginSchema.parse(body);
    const user = await this.users.findUserByEmail(input.email);
    const isValid = await this.verifyPresentedPassword(storedPasswordHash(user), input.password);
    if (user === null || loginRejected(user, isValid)) {
      emitAudit({ actor: "anonymous", action: "login_failed", resource: "session", result: "denied", requestId });
      throw new UnauthorizedException();
    }
    emitAudit({ actor: user.id, action: "login", resource: "session", result: "ok", requestId });
    await this.issue(res, user, this.ids.uuid());
    return { csrfToken: this.readCsrf(res) };
  }

  async refresh(refreshToken: string | undefined, res: Response): Promise<{ csrfToken: string }> {
    if (refreshToken === undefined || refreshToken.length === 0) {
      throw new UnauthorizedException();
    }
    const payload = this.readRefresh(refreshToken);
    const row = await this.users.findRefreshByHash(hashToken(refreshToken));
    if (row === null || row.revokedAt !== null || row.expiresAt.getTime() < this.clock.now()) {
      if (row !== null && row.revokedAt !== null) {
        await this.users.revokeFamily(row.familyId);
      }
      throw new UnauthorizedException();
    }
    await this.users.revokeById(row.id);
    const user = await this.users.findUserById(payload.sub);
    if (user === null || !refreshIssuedAfterPasswordChange(user, payload.iat)) {
      throw new UnauthorizedException();
    }
    await this.issue(res, user, row.familyId);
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

  describe(tenant: SessionSource): SessionView {
    return {
      sub: tenant.actorId,
      isGlobal: tenant.isGlobal,
      customerIds: [...tenant.customerIds],
      permissions: [...tenant.permissions],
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

  private async issue(res: Response, user: AuthUserRecord, familyId: string): Promise<void> {
    const csrf = this.ids.bytes(CSRF_BYTES).toString("hex");
    const access = this.jwt.sign(
      { sub: user.id, scopes: businessScopes(user), csrf, ver: user.tokenVersion },
      { expiresIn: "15m" },
    );
    const refresh = this.jwt.sign(
      { sub: user.id, family: familyId, jti: this.ids.uuid() },
      { secret: configString(this.config, "JWT_REFRESH_SECRET"), expiresIn: "7d" },
    );
    await this.users.createRefresh({
      userId: user.id,
      familyId,
      tokenHash: hashToken(refresh),
      expiresAt: new Date(this.clock.now() + REFRESH_TTL_MS),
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

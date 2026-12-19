import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/index.js";
import { hasAdminPermissions, type SessionStamp } from "./session.token.js";

export interface AuthUserRecord extends SessionStamp {
  id: string;
  email?: string;
  passwordHash: string | null;
  /** Omitted on the skeleton user. `false` rejects the login after Argon2. */
  isActive?: boolean;
  /** `true` rejects the login after Argon2. `isBlocked` is the same gate. */
  isLocked?: boolean;
  isBlocked?: boolean;
  /** `false` means a required email is missing or unverified. */
  isEmailVerified?: boolean;
  hasTotpEnabled?: boolean;
  totpSecret?: string | null;
  permissions: { permission: { code: string } }[];
}

function toRecord(
  row: {
    id: string;
    email: string;
    passwordHash: string | null;
    tokenVersion: number;
    passwordChangedAt: Date | null;
    permissions: { permission: { code: string } }[];
    totpSecret: string | null;
  } & Record<"mustChangePassword" | "totpEnabled", boolean>,
): AuthUserRecord {
  const hasTotpEnabled = row["totpEnabled"];
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    tokenVersion: row.tokenVersion,
    passwordChangedAt: row.passwordChangedAt,
    shouldChangePassword: row["mustChangePassword"],
    hasTotpEnabled,
    shouldEnrollTotp: !hasTotpEnabled && hasAdminPermissions(row.permissions),
    totpSecret: row.totpSecret,
    permissions: row.permissions,
  };
}

export interface RefreshRow {
  id: string;
  revokedAt: Date | null;
  expiresAt: Date;
  familyExpiresAt: Date;
  familyId: string;
}

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByEmail(email: string): Promise<AuthUserRecord | null> {
    const row = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
      include: { permissions: { include: { permission: true } } },
    });
    return row === null ? null : toRecord(row);
  }

  async findUserById(id: string): Promise<AuthUserRecord | null> {
    const row = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: { permissions: { include: { permission: true } } },
    });
    return row === null ? null : toRecord(row);
  }

  async findStamp(userId: string): Promise<SessionStamp | null> {
    const row = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: {
        tokenVersion: true,
        passwordChangedAt: true,
        mustChangePassword: true,
        totpEnabled: true,
        permissions: { include: { permission: true } },
      },
    });
    if (row === null) return null;
    const hasTotpEnabled = row.totpEnabled;
    return {
      tokenVersion: row.tokenVersion,
      passwordChangedAt: row.passwordChangedAt,
      shouldChangePassword: row.mustChangePassword,
      hasTotpEnabled,
      shouldEnrollTotp: !hasTotpEnabled && hasAdminPermissions(row.permissions),
    };
  }

  savePendingTotpSecret(userId: string, encryptedSecret: string): Promise<unknown> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { totpSecret: encryptedSecret, totpEnabled: false },
    });
  }

  enableTotp(userId: string): Promise<unknown> {
    return this.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: true },
    });
  }

  findRefreshByHash(tokenHash: string): Promise<RefreshRow | null> {
    return this.prisma.refreshToken.findUnique({ where: { tokenHash } });
  }

  /** Commits on its own (outside any request transaction): reuse detection must survive the 401. */
  revokeFamily(familyId: string): Promise<unknown> {
    return this.prisma.$detached(() =>
      this.prisma.refreshToken.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
  }

  /** Atomically revokes an unrevoked refresh token; returns true only if this caller won the rotation. */
  async revokeById(id: string): Promise<boolean> {
    const result = await this.prisma.refreshToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count === 1;
  }

  createRefresh(input: {
    userId: string;
    familyId: string;
    tokenHash: string;
    expiresAt: Date;
    familyExpiresAt: Date;
  }): Promise<unknown> {
    return this.prisma.refreshToken.create({ data: input });
  }

  revokeSessions(userId: string): Promise<unknown> {
    return this.prisma.$transaction([
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      this.prisma.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      }),
    ]);
  }
}

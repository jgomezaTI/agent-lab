import { describe, expect, it } from "vitest";
import { AuthRepository } from "./auth.repository.js";

const EMAIL = "known@infra.test";
const USERS_VIEW = "usuarios:ver";
const NOW = 1_766_000_000_000;

describe("AuthRepository queries", () => {
  const row = {
    id: "user-1",
    email: EMAIL,
    passwordHash: "hash",
    tokenVersion: 3,
    passwordChangedAt: new Date(NOW),
    mustChangePassword: true,
    totpEnabled: false,
    totpSecret: "v1:a:b:c",
    permissions: [{ permission: { code: USERS_VIEW } }],
  };

  function includesPermissions(args: object): boolean {
    const include = (args as { include?: { permissions?: { include?: Record<string, unknown> } } }).include;
    return include?.permissions?.include?.permission === true;
  }

  it("finds active users by email or id with their permissions and maps the MFA flags", async () => {
    const queries: unknown[] = [];
    const prisma = {
      user: {
        findFirst: (args: { where: { email?: string; id?: string; deletedAt: Date | null } }) => {
          queries.push(args);
          const isMatch = (args.where.email === EMAIL || args.where.id === "user-1") && args.where.deletedAt === null;
          if (!isMatch) return Promise.resolve(null);
          return Promise.resolve(includesPermissions(args) ? row : { ...row, permissions: [] });
        },
      },
    };
    const repo = new AuthRepository(prisma as never);
    const expected = {
      id: "user-1",
      email: EMAIL,
      passwordHash: "hash",
      tokenVersion: 3,
      passwordChangedAt: new Date(NOW),
      shouldChangePassword: true,
      hasTotpEnabled: false,
      shouldEnrollTotp: true,
      totpSecret: "v1:a:b:c",
      permissions: row.permissions,
    };
    expect(await repo.findUserByEmail(EMAIL)).toEqual(expected);
    expect(await repo.findUserById("user-1")).toEqual(expected);
    expect(await repo.findUserByEmail("other@infra.test")).toBeNull();
    expect(await repo.findUserById("missing")).toBeNull();
    expect(queries).toEqual([
      { where: { email: EMAIL, deletedAt: null }, include: { permissions: { include: { permission: true } } } },
      { where: { id: "user-1", deletedAt: null }, include: { permissions: { include: { permission: true } } } },
      { where: { email: "other@infra.test", deletedAt: null }, include: { permissions: { include: { permission: true } } } },
      { where: { id: "missing", deletedAt: null }, include: { permissions: { include: { permission: true } } } },
    ]);
  });

  it("maps shouldEnrollTotp only for admins without TOTP", async () => {
    const cases = [
      { totpEnabled: false, code: "clientes:ver", expected: false },
      { totpEnabled: true, code: USERS_VIEW, expected: false },
      { totpEnabled: true, code: "clientes:ver", expected: false },
      { totpEnabled: false, code: USERS_VIEW, expected: true },
    ];
    for (const item of cases) {
      const stored = { ...row, totpEnabled: item.totpEnabled, permissions: [{ permission: { code: item.code } }] };
      const prisma = {
        user: {
          findFirst: (args: { select?: Record<string, unknown> }) => {
            const selected = args.select;
            if (selected === undefined) return Promise.resolve(stored);
            const picked: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(selected)) if (value === true) picked[key] = stored[key as keyof typeof stored];
            picked.permissions =
              JSON.stringify(selected.permissions) === JSON.stringify({ include: { permission: true } }) ? stored.permissions : [];
            return Promise.resolve(picked);
          },
        },
      };
      const repo = new AuthRepository(prisma as never);
      expect((await repo.findUserByEmail(EMAIL))?.shouldEnrollTotp).toBe(item.expected);
      expect(await repo.findStamp("user-1")).toEqual({
        tokenVersion: 3,
        passwordChangedAt: new Date(NOW),
        shouldChangePassword: true,
        hasTotpEnabled: item.totpEnabled,
        shouldEnrollTotp: item.expected,
      });
    }
    const missing = { user: { findFirst: () => Promise.resolve(null) } };
    expect(await new AuthRepository(missing as never).findStamp("missing")).toBeNull();
  });

  it("looks up refresh tokens by hash and stores new refresh tokens as given", async () => {
    const calls: unknown[] = [];
    const stored = { id: "row-1", revokedAt: null, expiresAt: new Date(NOW), familyExpiresAt: new Date(NOW), familyId: "fam" };
    const prisma = {
      refreshToken: {
        findUnique: (args: { where: { tokenHash?: string } }) => {
          calls.push(args);
          return Promise.resolve(args.where.tokenHash === "abc" ? stored : null);
        },
        create: (args: unknown) => {
          calls.push(args);
          return Promise.resolve({ id: "row-2" });
        },
      },
    };
    const repo = new AuthRepository(prisma as never);
    expect(await repo.findRefreshByHash("abc")).toBe(stored);
    expect(await repo.findRefreshByHash("zzz")).toBeNull();
    const input = { userId: "user-1", familyId: "fam", tokenHash: "abc", expiresAt: new Date(NOW), familyExpiresAt: new Date(NOW) };
    expect(await repo.createRefresh(input)).toEqual({ id: "row-2" });
    expect(calls).toEqual([{ where: { tokenHash: "abc" } }, { where: { tokenHash: "zzz" } }, { data: input }]);
  });

  it("stamps revokedAt when revoking refresh tokens, families and sessions", async () => {
    const updates: { data: { revokedAt?: unknown } }[] = [];
    const before = Date.now();
    const prisma = {
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
      $detached: (work: () => Promise<unknown>) => work(),
      refreshToken: {
        updateMany: (args: { data: { revokedAt?: unknown } }) => {
          updates.push(args);
          return Promise.resolve({ count: 1 });
        },
      },
      user: { update: () => Promise.resolve({}) },
    };
    const repo = new AuthRepository(prisma as never);
    await repo.revokeFamily("fam-1");
    await repo.revokeById("tok-1");
    await repo.revokeSessions("user-1");
    expect(updates).toHaveLength(3);
    expect(updates[0]).toMatchObject({ where: { familyId: "fam-1", revokedAt: null } });
    expect(updates[2]).toMatchObject({ where: { userId: "user-1", revokedAt: null } });
    for (const update of updates) {
      expect(update.data.revokedAt).toBeInstanceOf(Date);
      expect((update.data.revokedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
    }
  });
});

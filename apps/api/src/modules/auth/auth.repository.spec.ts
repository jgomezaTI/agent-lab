import { describe, expect, it } from "vitest";
import { AuthRepository } from "./auth.repository.js";

describe("AuthRepository", () => {
  it("bumps the token version inside one transaction", async () => {
    const updates: unknown[] = [];
    const prisma = {
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
      $detached: (work: () => Promise<unknown>) => work(),
      refreshToken: { updateMany: () => Promise.resolve({ count: 1 }) },
      user: {
        update: (args: unknown) => {
          updates.push(args);
          return Promise.resolve({});
        },
      },
    };
    const repository = new AuthRepository(prisma as never);
    await repository.revokeSessions("user-1");
    expect(updates).toEqual([{ where: { id: "user-1" }, data: { tokenVersion: { increment: 1 } } }]);
  });

  it("revokes a refresh family through the detached client (survives a request rollback)", async () => {
    const calls: string[] = [];
    const prisma = {
      $detached: (work: () => Promise<unknown>) => {
        calls.push("detached");
        return work();
      },
      refreshToken: {
        updateMany: (args: { where: { familyId: string } }) => {
          calls.push(`updateMany:${args.where.familyId}`);
          return Promise.resolve({ count: 2 });
        },
      },
    };
    await new AuthRepository(prisma as never).revokeFamily("fam-1");
    expect(calls).toEqual(["detached", "updateMany:fam-1"]);
  });

  it("atomically revokes a refresh token only when revokedAt is null", async () => {
    const calls: unknown[] = [];
    const prisma = {
      refreshToken: {
        updateMany: (args: unknown) => {
          calls.push(args);
          return Promise.resolve({ count: calls.length === 1 ? 1 : 0 });
        },
      },
    };
    const repo = new AuthRepository(prisma as never);
    expect(await repo.revokeById("tok-1")).toBe(true);
    expect(await repo.revokeById("tok-1")).toBe(false);
    expect(calls[0]).toMatchObject({ where: { id: "tok-1", revokedAt: null } });
  });

  it("reads MFA flags in findStamp and persists TOTP enrollment changes", async () => {
    const updates: unknown[] = [];
    const prisma = {
      user: {
        findFirst: () =>
          Promise.resolve({
            tokenVersion: 1,
            passwordChangedAt: null,
            mustChangePassword: false,
            totpEnabled: false,
            permissions: [{ permission: { code: "auditoria:ver" } }],
          }),
        update: (args: unknown) => {
          updates.push(args);
          return Promise.resolve({});
        },
      },
    };
    const repo = new AuthRepository(prisma as never);
    expect(await repo.findStamp("u1")).toMatchObject({ hasTotpEnabled: false, shouldEnrollTotp: true });
    await repo.savePendingTotpSecret("u1", "v1:a:b:c");
    await repo.enableTotp("u1");
    expect(updates).toEqual([
      { where: { id: "u1" }, data: { totpSecret: "v1:a:b:c", totpEnabled: false } },
      { where: { id: "u1" }, data: { totpEnabled: true } },
    ]);
  });
});

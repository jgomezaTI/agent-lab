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
});

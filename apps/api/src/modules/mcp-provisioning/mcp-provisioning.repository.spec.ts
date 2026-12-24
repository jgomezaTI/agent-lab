import { describe, expect, it, vi } from "vitest";
import { McpProvisioningRepository } from "./mcp-provisioning.repository.js";

const NOW = new Date("2026-12-23T12:00:00Z");
const REMOTE_URL = "https://github.com/o/r.git";

function staleRow(id: string): Record<string, unknown> {
  return { id, status: "provisioning", createdAt: new Date(NOW.getTime() - 120_000) };
}

describe("025 L-4 N-1 O-3 McpProvisioningRepository conditional status updates", () => {
  it("025 N-1 sweepStale omits a job that stopped being provisioning between findMany and updateMany", async () => {
    const updateMany = vi.fn()
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    const prisma = {
      mcpRepoProvisioningJob: {
        findMany: vi.fn().mockResolvedValue([staleRow("finished-late"), staleRow("still-stale")]),
        updateMany,
      },
    };
    const repo = new McpProvisioningRepository(prisma as never);
    const swept = await repo.sweepStale(new Date(NOW.getTime() - 90_000), NOW);
    expect(swept.map((row) => row.id)).toEqual(["still-stale"]);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[0]?.[0]).toMatchObject({ where: { id: "finished-late", status: "provisioning" } });
  });

  it("025 O-3 finish only updates a job while it is provisioning and returns the stored row", async () => {
    const stored = { id: "job-1", status: "failed", errorCode: "provisioning_timeout" };
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const prisma = {
      mcpRepoProvisioningJob: {
        updateMany,
        findUniqueOrThrow: vi.fn().mockResolvedValue(stored),
      },
    };
    const repo = new McpProvisioningRepository(prisma as never);
    const row = await repo.finish("job-1", { status: "succeeded", completedAt: NOW });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: "job-1", status: "provisioning" },
      data: { status: "succeeded", completedAt: NOW },
    });
    expect(row).toBe(stored);
  });

  it("025 N-4 R3-3 completeIfActive skips registration when the job is no longer provisioning", async () => {
    const stored = { id: "job-2", status: "failed", errorCode: "provisioning_timeout" };
    const update = vi.fn();
    const prisma = {
      $transaction: (work: (tx: unknown) => unknown) =>
        Promise.resolve(work({
          $queryRaw: vi.fn().mockResolvedValue([{ status: "failed" }]),
          mcpRepoProvisioningJob: { findUniqueOrThrow: vi.fn().mockResolvedValue(stored), update },
        })),
    };
    const register = vi.fn();
    const repo = new McpProvisioningRepository(prisma as never);
    const outcome = await repo.completeIfActive("job-2", register, { remoteRepoUrl: REMOTE_URL, completedAt: NOW });
    expect(outcome).toEqual({ isCompleted: false, row: stored, repository: null });
    expect(register).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("025 N-4 R3-3 completeIfActive registers and closes the job while it is still provisioning", async () => {
    const closed = { id: "job-3", status: "succeeded", repositoryId: "repo-3" };
    const update = vi.fn().mockResolvedValue(closed);
    const prisma = {
      $transaction: (work: (tx: unknown) => unknown) =>
        Promise.resolve(work({
          $queryRaw: vi.fn().mockResolvedValue([{ status: "provisioning" }]),
          mcpRepoProvisioningJob: { findUniqueOrThrow: vi.fn(), update },
        })),
    };
    const repo = new McpProvisioningRepository(prisma as never);
    const register = vi.fn().mockResolvedValue({ id: "repo-3" });
    const outcome = await repo.completeIfActive("job-3", register, { remoteRepoUrl: REMOTE_URL, completedAt: NOW });
    expect(outcome).toEqual({ isCompleted: true, row: closed, repository: { id: "repo-3" } });
    const calls = update.mock.calls as { where: { id: string }; data: { status: string; repositoryId: string } }[][];
    const updateArgs = calls[0]?.[0];
    expect(updateArgs?.where).toEqual({ id: "job-3" });
    expect(updateArgs?.data).toMatchObject({ status: "succeeded", repositoryId: "repo-3" });
  });

  it("025 N-5 completeIfActive hands the registration the same transaction client that closes the job", async () => {
    const closed = { id: "job-4", status: "succeeded", repositoryId: "repo-4" };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ status: "provisioning" }]),
      mcpRepoProvisioningJob: { findUniqueOrThrow: vi.fn(), update: vi.fn().mockResolvedValue(closed) },
    };
    const prisma = { $transaction: (work: (client: unknown) => unknown) => Promise.resolve(work(tx)) };
    const register = vi.fn().mockResolvedValue({ id: "repo-4" });
    const repo = new McpProvisioningRepository(prisma as never);
    await repo.completeIfActive("job-4", register, { remoteRepoUrl: REMOTE_URL, completedAt: NOW });
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0]?.[0]).toBe(tx);
  });
});

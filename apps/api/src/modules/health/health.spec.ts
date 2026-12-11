import { afterEach, describe, expect, it, vi } from "vitest";
import { HealthController, ProbesController } from "./health.controller.js";
import { HealthRepository } from "./health.repository.js";
import { bounded, READINESS_TIMEOUT_MS, ReadinessService } from "./readiness.service.js";

function response(): { status: (code: number) => void; codes: number[] } {
  const codes: number[] = [];
  return { status: (code: number) => codes.push(code), codes };
}

function probes(database: () => Promise<boolean>, vault: () => Promise<boolean>): ProbesController {
  return new ProbesController(new ReadinessService({ ping: database } as never, { ping: vault } as never));
}

const NEVER = (): Promise<boolean> => new Promise<boolean>(() => undefined);

describe("016/AC-05 liveness and readiness probes", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("AC-05 /healthz answers ok without calling any dependency", () => {
    // covers: AC-05
    const database = vi.fn(() => Promise.resolve(true));
    const vault = vi.fn(() => Promise.resolve(true));
    expect(probes(database, vault).liveness()).toEqual({ status: "ok" });
    expect(database).not.toHaveBeenCalled();
    expect(vault).not.toHaveBeenCalled();
    expect(new HealthController().health()).toEqual({ isOk: true });
  });

  it("AC-05 /readyz is 503 with database down (rejected) and 200 when both checks are up", async () => {
    // covers: AC-05
    const down = response();
    const report = await probes(() => Promise.reject(new Error("ECONNREFUSED 10.0.0.5:5432")), () => Promise.resolve(true)).readinessCheck(down as never);
    expect(report).toEqual({ status: "unavailable", checks: { database: "down", vault: "up" } });
    expect(down.codes).toEqual([503]);
    expect(JSON.stringify(report)).not.toContain("ECONNREFUSED");
    const up = response();
    expect(await probes(() => Promise.resolve(true), () => Promise.resolve(true)).readinessCheck(up as never)).toEqual({ status: "ready", checks: { database: "up", vault: "up" } });
    expect(up.codes).toEqual([200]);
  });

  it("AC-05 a probe that never answers is down after the 3 s cap and its timer is cleared", async () => {
    // covers: AC-05
    vi.useFakeTimers();
    const pending = probes(NEVER, () => Promise.resolve(false)).readinessCheck(response() as never);
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);
    expect(await pending).toEqual({ status: "unavailable", checks: { database: "down", vault: "down" } });
    expect(vi.getTimerCount()).toBe(0);
    expect(await bounded(() => Promise.resolve(true), READINESS_TIMEOUT_MS)).toBe("up");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the repository pings PostgreSQL with one SELECT 1", async () => {
    const calls: unknown[] = [];
    const repo = new HealthRepository({ $queryRaw: (...args: unknown[]) => Promise.resolve(calls.push(args)) } as never);
    expect(await repo.ping()).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("AC-05 probes and /api/v1/health skip the database-backed throttler (no bucket IO, no 5xx with PostgreSQL down)", () => {
    // covers: AC-05
    for (const controller of [ProbesController, HealthController]) expect(Reflect.getMetadata("THROTTLER:SKIPdefault", controller)).toBe(true);
  });
});

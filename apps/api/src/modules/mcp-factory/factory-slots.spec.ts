import { afterEach, describe, expect, it, vi } from "vitest";
import { CLOCK_NOW, FACTORY_IDS, runnerKit } from "../../../test/support/factory-doubles.e2e.js";
import { FactorySlots } from "./factory-slots.service.js";
import { FactoryBusyError, STALE_SWEEP_INTERVAL_MS } from "./factory-slots.token.js";

const { ID, B } = FACTORY_IDS;

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("015/M5 factory jobs are capped", () => {
  // covers: AC-01
  it("AC-01 at most two jobs run at once; the third waits for a slot and then runs", async () => {
    const slots = new FactorySlots(2, 10);
    const gates = [deferred(), deferred(), deferred()];
    const started: number[] = [];
    const jobs = gates.map((gate, index) =>
      slots.run(async () => {
        started.push(index);
        await gate.promise;
        return index;
      }),
    );
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    expect(slots.active).toBe(2);
    gates[0]?.resolve();
    await jobs[0];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);
    gates[1]?.resolve();
    gates[2]?.resolve();
    await expect(Promise.all(jobs)).resolves.toEqual([0, 1, 2]);
    expect(slots.active).toBe(0);
  });

  it("AC-01 a failing job releases its slot", async () => {
    const slots = new FactorySlots(1, 10);
    await expect(slots.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    await expect(slots.run(() => Promise.resolve("next"))).resolves.toBe("next");
    expect(slots.active).toBe(0);
  });
});

describe("015/M5 the boot sweep only fails stale work", () => {
  // covers: AC-02
  it("AC-02 a recently updated in-flight row (another instance's live job) is left alone", async () => {
    const kit = runnerKit({});
    kit.proposals.seed({ status: "generating" });
    kit.proposals.seed({ id: B, status: "publishing", createdAt: new Date(CLOCK_NOW - 1000) });
    await kit.runner.onApplicationBootstrap();
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "interrupted" });
    expect(kit.proposals.rows.get(B)?.status).toBe("publishing");
  });
});

describe("015/R2-8 the waiting queue is capped", () => {
  // covers: AC-01
  it("AC-01 a job beyond the queue cap is refused with factory_busy and nothing else is affected", async () => {
    const slots = new FactorySlots(1, 1);
    const gate = deferred();
    const running = slots.run(() => gate.promise);
    const waiting = slots.run(() => Promise.resolve("queued"));
    await expect(slots.run(() => Promise.resolve("refused"))).rejects.toBeInstanceOf(FactoryBusyError);
    await expect(slots.run(() => Promise.resolve("refused"))).rejects.toMatchObject({ code: "factory_busy" });
    gate.resolve();
    await running;
    await expect(waiting).resolves.toBe("queued");
    expect(slots.active).toBe(0);
  });
});

describe("015/R2-4 stale in-flight rows are swept periodically, not only at boot", () => {
  // covers: AC-02
  afterEach(() => {
    vi.useRealTimers();
  });

  it("AC-02 the timer fails rows that went stale after boot, skips this instance's own jobs and stops on module destroy", async () => {
    vi.useFakeTimers();
    const kit = runnerKit({});
    await kit.runner.onApplicationBootstrap();
    expect(vi.getTimerCount()).toBe(1);
    kit.proposals.seed({ status: "generating" });
    expect(kit.proposals.rows.get(ID)?.status).toBe("generating");
    kit.proposals.seed({ id: B, status: "publishing" });
    const gate = deferred();
    const own = kit.runner.exclusive(B, () => gate.promise);
    await vi.advanceTimersByTimeAsync(STALE_SWEEP_INTERVAL_MS);
    expect(kit.proposals.rows.get(ID)).toMatchObject({ status: "failed", errorCode: "interrupted" });
    expect(kit.proposals.rows.get(B)?.status).toBe("publishing");
    gate.resolve();
    await own;
    await vi.advanceTimersByTimeAsync(STALE_SWEEP_INTERVAL_MS);
    expect(kit.proposals.rows.get(B)).toMatchObject({ status: "failed", errorCode: "interrupted" });

    kit.runner.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AC-02 after module destroy no further sweep runs", async () => {
    vi.useFakeTimers();
    const kit = runnerKit({});
    await kit.runner.onApplicationBootstrap();
    kit.runner.onModuleDestroy();
    kit.proposals.seed({ status: "generating" });
    await vi.advanceTimersByTimeAsync(STALE_SWEEP_INTERVAL_MS * 3);
    expect(kit.proposals.rows.get(ID)?.status).toBe("generating");
  });
});

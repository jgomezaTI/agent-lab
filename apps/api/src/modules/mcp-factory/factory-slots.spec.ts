import { describe, expect, it } from "vitest";
import { CLOCK_NOW, FACTORY_IDS, runnerKit } from "../../../test/support/factory-doubles.e2e.js";
import { FactorySlots } from "./factory-slots.service.js";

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
    const slots = new FactorySlots(2);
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
    const slots = new FactorySlots(1);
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

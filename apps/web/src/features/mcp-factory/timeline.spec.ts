import { describe, expect, it } from "vitest";
import { deriveTimeline } from "./timeline";

const states = (input: Parameters<typeof deriveTimeline>[0]): readonly string[] => deriveTimeline(input).map((entry) => entry.state);

const D = "done";
const C = "current";
const U = "upcoming";
const F = "failed";

describe("019 AC-10 derived proposal timeline", () => {
  it.each([
    ["queued", [D, C, U, U, U, U]],
    ["generating", [D, C, U, U, U, U]],
    ["gate_failed", [D, D, F, U, U, U]],
    ["pending_approval", [D, D, D, C, U, U]],
    ["approved", [D, D, D, D, C, U]],
    ["rejected", [D, D, D, F, U, U]],
    ["publishing", [D, D, D, D, C, U]],
    ["pr_open", [D, D, D, D, D, D]],
  ] as const)("019 AC-10 %s follows the plan.md table", (status, expected) => {
    expect(states({ status, hasReport: true, isApproved: true })).toEqual(expected);
  });

  it("019 AC-10 failed without report fails generation", () => {
    expect(states({ status: "failed", hasReport: false, isApproved: false })).toEqual([D, F, U, U, U, U]);
  });

  it("019 AC-10 failed with report but no approval fails verification", () => {
    expect(states({ status: "failed", hasReport: true, isApproved: false })).toEqual([D, D, F, U, U, U]);
  });

  it("019 AC-10 failed after approval fails publication", () => {
    expect(states({ status: "failed", hasReport: true, isApproved: true })).toEqual([D, D, D, D, F, U]);
  });
});

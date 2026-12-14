import type { ProposalStatus } from "@agentlab/contracts/mcp-factory";

/** Derived proposal timeline (spec 019 plan.md): existing fields only, no per-step timestamps (D-1). */
const TIMELINE_STEPS = ["requested", "generation", "verification", "approval", "publication", "pullRequest"] as const;
export type TimelineStep = (typeof TIMELINE_STEPS)[number];
export type StepState = "done" | "current" | "upcoming" | "failed";

interface TimelineInput {
  readonly status: ProposalStatus;
  readonly hasReport: boolean;
  readonly isApproved: boolean;
}

interface Pivot {
  readonly step: TimelineStep;
  readonly state: StepState;
}

const PIVOTS: Readonly<Record<Exclude<ProposalStatus, "failed" | "pr_open">, Pivot>> = {
  queued: { step: "generation", state: "current" },
  generating: { step: "generation", state: "current" },
  gate_failed: { step: "verification", state: "failed" },
  pending_approval: { step: "approval", state: "current" },
  approved: { step: "publication", state: "current" },
  rejected: { step: "approval", state: "failed" },
  publishing: { step: "publication", state: "current" },
};

/** `failed` is inferred from data presence (plan.md): no report, then no approval, else publication. */
function failedStep(input: TimelineInput): TimelineStep {
  if (!input.hasReport) return "generation";
  return input.isApproved ? "publication" : "verification";
}

export interface TimelineEntry {
  readonly step: TimelineStep;
  readonly state: StepState;
}

export function deriveTimeline(input: TimelineInput): readonly TimelineEntry[] {
  if (input.status === "pr_open") return TIMELINE_STEPS.map((step) => ({ step, state: "done" }));
  const pivot: Pivot = input.status === "failed" ? { step: failedStep(input), state: "failed" } : PIVOTS[input.status];
  const pivotIndex = TIMELINE_STEPS.indexOf(pivot.step);
  return TIMELINE_STEPS.map((step, index) => {
    if (index < pivotIndex) return { step, state: "done" };
    return { step, state: index === pivotIndex ? pivot.state : "upcoming" };
  });
}

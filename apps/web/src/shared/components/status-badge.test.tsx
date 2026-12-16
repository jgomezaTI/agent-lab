// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PROPOSAL_STATUSES } from "@agentlab/contracts/mcp-factory";
import { STATUS_TONES } from "../../features/mcp-factory/components/labels";
import { SECRET_STATUS_TONES } from "../../features/vault/components/labels";
import { StatusBadge, type Tone } from "./status-badge";

const LABEL = "Activo";

afterEach(cleanup);

describe("019 AC-06 status badge", () => {
  it.each(["neutral", "success", "danger", "pending", "merged"] as const)("019 AC-06 %s has a label and a decorative shape", (tone: Tone) => {
    const { container } = render(<StatusBadge tone={tone} label={LABEL} />);
    expect(screen.getByText(LABEL)).toBeTruthy();
    const shape = container.querySelector("[data-tone-shape]");
    expect(shape?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("[data-tone]")?.getAttribute("data-tone")).toBe(tone);
  });

  it.each(["neutral", "success", "danger", "pending", "merged"] as const)("021 AC-06 %s is a 24 px soft pill with its ink and keeps its shape", (tone: Tone) => {
    const { container } = render(<StatusBadge tone={tone} label={LABEL} />);
    const root = container.querySelector("[data-tone]");
    for (const name of ["inline-flex", "h-6", "gap-2", "rounded-full", "px-2", "text-[13px]", "font-medium", "bg-" + tone + "-soft", "text-" + tone + "-ink"]) {
      expect(root?.className.split(" ")).toContain(name);
    }
    expect(root?.className).not.toContain("gap-1.5");
    expect(container.querySelector("[data-tone-shape]")?.className).toContain("size-2");
  });

  it("019 AC-06 proposal tones follow plan.md and never use merged", () => {
    expect(PROPOSAL_STATUSES.map((status) => STATUS_TONES[status])).toEqual(["pending", "pending", "danger", "pending", "success", "danger", "pending", "success", "danger"]);
  });

  it("019 AC-06 secret tones follow plan.md", () => {
    expect(SECRET_STATUS_TONES).toEqual({ active: "success", revoked: "neutral" });
  });
});

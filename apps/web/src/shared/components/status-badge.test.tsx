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

  it("019 AC-06 proposal tones follow plan.md and never use merged", () => {
    expect(PROPOSAL_STATUSES.map((status) => STATUS_TONES[status])).toEqual(["pending", "pending", "danger", "pending", "success", "danger", "pending", "success", "danger"]);
  });

  it("019 AC-06 secret tones follow plan.md", () => {
    expect(SECRET_STATUS_TONES).toEqual({ active: "success", revoked: "neutral" });
  });
});

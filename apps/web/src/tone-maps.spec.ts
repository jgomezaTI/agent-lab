import { describe, expect, it } from "vitest";
import { RESULT_TONES } from "./features/audit/components/labels";
import { DELIVERY_TONES } from "./features/integrations/components/labels";
import { LIFECYCLE_TONES } from "./features/mcp-catalog/components/labels";
import { STATUS_TONES } from "./features/mcp-factory/components/labels";
import { SECRET_STATUS_TONES } from "./features/vault/components/labels";

describe("019 AC-06 tone maps follow the approved plan.md table (D-5)", () => {
  it("019 AC-06 proposal, secret and audit result tones", () => {
    expect(STATUS_TONES).toEqual({ queued: "pending", generating: "pending", gate_failed: "danger", pending_approval: "pending", approved: "success", rejected: "danger", publishing: "pending", pr_open: "success", failed: "danger" });
    expect(SECRET_STATUS_TONES).toEqual({ active: "success", revoked: "neutral" });
    expect(RESULT_TONES).toEqual({ success: "success", failure: "danger", denied: "danger" });
  });

  it("019 AC-06 catalog lifecycle and Jira delivery tones; only production is merged", () => {
    expect(LIFECYCLE_TONES).toEqual({ draft: "neutral", pr_open: "pending", testing: "pending", approved: "success", production: "merged", deprecated: "neutral" });
    expect(DELIVERY_TONES).toEqual({ accepted: "pending", unmapped: "neutral", completed: "success", failed: "danger" });
    const merged = [STATUS_TONES, SECRET_STATUS_TONES, RESULT_TONES, DELIVERY_TONES].flatMap((map) => Object.values(map)).filter((tone) => tone === "merged");
    expect(merged).toEqual([]);
  });
});

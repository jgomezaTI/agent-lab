import { describe, expect, it } from "vitest";
import { COUNT_CARDS, countPath, RECENT_ACTIVITY_PATH } from "./dashboard";

describe("018 AC-05 dashboard requests", () => {
  it("018 AC-05 reads totals from existing endpoints with pageSize=1 and existing filters only", () => {
    expect(COUNT_CARDS.map(countPath)).toEqual([
      "/api/v1/clients?status=active&pageSize=1",
      "/api/v1/secrets?status=active&pageSize=1",
      "/api/v1/change-proposals?status=pending_approval&pageSize=1",
      "/api/v1/integrations/jira/connections?pageSize=1",
      "/api/v1/integrations/jira/deliveries?status=failed&pageSize=1",
    ]);
  });

  it("018 AC-05 recent activity asks for the five latest audit events", () => {
    expect(RECENT_ACTIVITY_PATH).toBe("/api/v1/audit-logs?pageSize=5");
  });
});

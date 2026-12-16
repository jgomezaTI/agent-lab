import { describe, expect, it } from "vitest";
import { COUNT_CARDS, RECENT_ACTIVITY_PATH, seriesPath, toCardSeries } from "./dashboard";

describe("018 AC-05 dashboard requests", () => {
  it("018 AC-05 021 AC-11 reads each card once from its existing endpoint, newest first, 100 items, with the existing filters only", () => {
    const queries = COUNT_CARDS.map((card) => {
      const url = new URL(seriesPath(card), "http://local");
      return [url.pathname, Object.fromEntries(url.searchParams)];
    });
    const page = { sort: "createdAt", order: "desc", pageSize: "100" };
    expect(queries).toEqual([
      ["/api/v1/clients", { status: "active", ...page }],
      ["/api/v1/secrets", { status: "active", ...page }],
      ["/api/v1/change-proposals", { status: "pending_approval", ...page }],
      ["/api/v1/integrations/jira/connections", page],
      ["/api/v1/integrations/jira/deliveries", { status: "failed", ...page }],
    ]);
    expect(COUNT_CARDS.map(seriesPath).some((path) => path.includes("pageSize=1&") || path.endsWith("pageSize=1"))).toBe(false);
  });

  it("021 AC-11 the cards carry their trend tones", () => {
    expect(COUNT_CARDS.map((card) => card.trend)).toEqual(["success", "success", "pending", "success", "danger"]);
  });

  it("021 AC-11 the total stays the number and createdAt gives the week series", () => {
    const now = new Date("2026-12-16T18:00:00Z");
    const result = toCardSeries({ total: 12, items: [{ createdAt: "2026-12-16T12:00:00Z" }, { createdAt: "2026-12-14T12:00:00Z" }, { id: "no date" }] }, now);
    expect(result).toEqual({ total: 12, series: [0, 0, 0, 0, 1, 0, 1], weekCount: 2 });
  });

  it("018 AC-05 recent activity asks for the five latest audit events", () => {
    expect(RECENT_ACTIVITY_PATH).toBe("/api/v1/audit-logs?pageSize=5");
  });
});

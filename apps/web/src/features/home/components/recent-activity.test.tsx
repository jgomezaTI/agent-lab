// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { RecentActivity } from "./recent-activity";

const STAMP = "2026-12-10T15:00:00.000Z";
const EVENT = { id: "e1", eventKey: "auth.login_succeeded", entityType: "user", recordId: "u1", actorId: "ana", customerId: null, result: "success", correlationId: null, metadata: {}, createdAt: STAMP };
const NO_ACTIVITY = "Todavía no hay actividad registrada.";
const AUDIT = "/api/v1/audit-logs";
const ALL_ACTIVITY = "Ver toda la actividad";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("018 AC-05 recent activity", () => {
  it("018 AC-05 lists events with label and actor and links to the full log", async () => {
    stubApi([{ path: AUDIT, body: page([EVENT]) }]);
    renderWithSession(<RecentActivity />);
    expect(await screen.findByText("Inicio de sesión")).toBeTruthy();
    expect(screen.getByText(/ana/u)).toBeTruthy();
    expect(screen.getByRole("link", { name: ALL_ACTIVITY }).getAttribute("href")).toBe("/activity");
  });

  it("021 AC-05 the link to the full log is neutral text, never the accent", async () => {
    stubApi([{ path: AUDIT, body: page([EVENT]) }]);
    renderWithSession(<RecentActivity />);
    const link = await screen.findByRole("link", { name: ALL_ACTIVITY });
    expect(link.className).toContain("text-foreground");
    expect(link.className).not.toContain("text-primary");
  });

  it("018 AC-05 shortens a raw UUID actor to a readable label", async () => {
    stubApi([{ path: AUDIT, body: page([{ ...EVENT, actorId: "0b9e2c4a-1111-4111-8111-111111111111" }]) }]);
    renderWithSession(<RecentActivity />);
    expect(await screen.findByText(/Usuario 0b9e2c4a/u)).toBeTruthy();
  });

  it("018 AC-05 says so when there is no activity", async () => {
    stubApi([{ path: AUDIT, body: page([]) }]);
    renderWithSession(<RecentActivity />);
    expect(await screen.findByText(NO_ACTIVITY)).toBeTruthy();
  });

  it("018 AC-05 is hidden without auditoria:ver", () => {
    const calls = stubApi([]);
    const { container } = renderWithSession(<RecentActivity />, VIEWER_SESSION);
    expect(container.textContent).toBe("");
    expect(calls).toHaveLength(0);
  });

  it("021 AC-10 021 AC-12 a row shows the avatar, event and badge, then the actor and a relative time with the full date in title", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T15:09:00.000Z"));
    stubApi([{ path: AUDIT, body: page([{ ...EVENT, actorId: "ana.rojas" }]) }]);
    renderWithSession(<RecentActivity />);
    const time = await screen.findByText("hace 9 min");
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("dateTime")).toBe(STAMP);
    expect(time.getAttribute("title")).toMatch(/diciembre/u);
    const row = time.closest("li");
    expect(row?.className).toContain("min-h-10");
    expect(row?.querySelector("[data-avatar]")?.textContent).toBe("AR");
    vi.useRealTimers();
  });
});

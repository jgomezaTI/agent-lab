// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { proposalView } from "../../../shared/testing/proposals";
import { COUNT_CARDS } from "../api/dashboard";
import { SummaryCard } from "./summary-card";

const card = COUNT_CARDS.find((item) => item.id === "pending-approvals");
const HINT = "No hay propuestas por aprobar.";
const MISSING = "missing card";
const PROPOSALS = "/api/v1/change-proposals";
const total = (count: number): unknown => ({ items: [], page: 1, pageSize: 1, total: count });
const recent = (count: number): unknown => ({ items: Array.from({ length: count }, () => ({ ...proposalView, createdAt: "2026-12-16T12:00:00.000Z" })), page: 1, pageSize: 100, total: count });

/** Fixed clock for the week series: 2026-12-16 15:00 in Santiago; only Date is faked so React Query timers still run. */
const NOW = new Date("2026-12-16T18:00:00Z");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("018 AC-05 summary card", () => {
  it("018 AC-05 shows the hint when the total is zero", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: total(0) }]);
    renderWithSession(<SummaryCard card={card} />);
    expect(await screen.findByText(HINT)).toBeTruthy();
  });

  it("018 AC-05 shows the formatted total without the hint", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: total(4) }]);
    renderWithSession(<SummaryCard card={card} />);
    expect(await screen.findByText("4")).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("020 AC-12 021 AC-11 the whole card is one link named by label, number and trend, with no visible Ver and a 24 px number", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: total(4) }]);
    renderWithSession(<SummaryCard card={card} />);
    const number = await screen.findByText("4");
    const link = screen.getByRole("link");
    expect(link.contains(number)).toBe(true);
    // 021 FR-016: the name now also carries the trend badge text.
    expect(link.textContent).toBe("Propuestas por aprobar4Sin cambios");
    expect(link.hasAttribute("aria-label")).toBe(false);
    expect(link.textContent).not.toMatch(/\bVer\b/u);
    expect(number.className).toContain("text-2xl");
    expect(link.className).toContain("hover:bg-accent");
  });

  it("020 AC-12 a failed count is not a link, so its Reintentar button is not nested in one", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, status: 500, body: { type: "about:blank", title: "Error", status: 500, instance: "/x", correlationId: "c" } }]);
    renderWithSession(<SummaryCard card={card} />);
    expect(await screen.findByRole("button")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("018 AC-05 renders nothing without the read ability", () => {
    if (card === undefined) throw new Error(MISSING);
    const calls = stubApi([]);
    const { container } = renderWithSession(<SummaryCard card={card} />, VIEWER_SESSION);
    expect(container.querySelector("[data-card]")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("021 AC-11 orders label, 24 px tight number, sparkline and a soft pending badge, without the accent colour", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: recent(4) }]);
    renderWithSession(<SummaryCard card={card} />);
    const badge = await screen.findByText("4 nuevas esta semana");
    const link = screen.getByRole("link");
    expect([...link.children].map((child) => child.tagName.toLowerCase())).toEqual(["h2", "p", "svg", "span"]);
    expect(link.children[1]?.className).toContain("tracking-title");
    for (const token of ["h-5", "rounded-full", "px-2", "text-xs", "font-medium", "bg-pending-soft", "text-pending-ink"]) expect(badge.className).toContain(token);
    expect(link.innerHTML).not.toMatch(/primary|brand-/u);
    expect(link.textContent).toBe("Propuestas por aprobar44 nuevas esta semana");
  });

  it("021 AC-11 the badge caps at +99 when the 100-item page is all from this week", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: recent(100) }]);
    renderWithSession(<SummaryCard card={card} />);
    expect(await screen.findByText("+99 nuevas esta semana")).toBeTruthy();
  });

  it("021 AC-11 a failed card shows No disponible and Reintentar with no sparkline", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, status: 500, body: { type: "about:blank", title: "Error", status: 500, instance: "/x", correlationId: "c" } }]);
    const { container } = renderWithSession(<SummaryCard card={card} />);
    expect(await screen.findByText("No disponible")).toBeTruthy();
    expect(container.querySelector("[data-sparkline]")).toBeNull();
  });
});

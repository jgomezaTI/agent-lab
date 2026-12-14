// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { COUNT_CARDS } from "../api/dashboard";
import { SummaryCard } from "./summary-card";

const card = COUNT_CARDS.find((item) => item.id === "pending-approvals");
const HINT = "No hay propuestas por aprobar.";
const MISSING = "missing card";
const PROPOSALS = "/api/v1/change-proposals";
const total = (count: number): unknown => ({ items: [], page: 1, pageSize: 1, total: count });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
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

  it("020 AC-12 the whole card is one link named by label plus number, with no visible Ver and a 24 px number", async () => {
    if (card === undefined) throw new Error(MISSING);
    stubApi([{ path: PROPOSALS, body: total(4) }]);
    renderWithSession(<SummaryCard card={card} />);
    const number = await screen.findByText("4");
    const link = screen.getByRole("link");
    expect(link.contains(number)).toBe(true);
    expect(link.textContent).toMatch(/4$/u);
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
});

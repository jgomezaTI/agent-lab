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

  it("018 AC-05 renders nothing without the read ability", () => {
    if (card === undefined) throw new Error(MISSING);
    const calls = stubApi([]);
    const { container } = renderWithSession(<SummaryCard card={card} />, VIEWER_SESSION);
    expect(container.querySelector("[data-card]")).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

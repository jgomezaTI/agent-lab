// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { RelativeTime } from "./relative-time";

const NOW = new Date("2026-12-16T18:00:00.000Z");
const ago = (ms: number): string => new Date(NOW.valueOf() - ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("021 AC-12 relative time", () => {
  it.each([
    [30_000, "ahora"],
    [9 * MINUTE, "hace 9 min"],
    [3 * HOUR, "hace 3 h"],
    [2 * DAY, "hace 2 días"],
  ])("021 AC-12 %i ms ago reads %s", (ms, expected) => {
    render(<RelativeTime value={ago(ms)} />);
    const time = screen.getByText(expected);
    expect(time.tagName).toBe("TIME");
    expect(time.getAttribute("dateTime")).toBe(ago(ms));
    expect(time.getAttribute("title")).toMatch(/2026/u);
  });

  it("021 AC-12 ten days ago falls back to the short date with the full date in title", () => {
    const { container } = render(<RelativeTime value={ago(10 * DAY)} />);
    const time = container.querySelector("time");
    expect(time?.textContent).toMatch(/^06-12-26/u);
    expect(time?.getAttribute("title")).toMatch(/diciembre/u);
  });

  it("021 AC-12 within day keeps relative under 24 h and shows the short date after", () => {
    const { container } = render(
      <>
        <RelativeTime value={ago(3 * HOUR)} within="day" />
        <RelativeTime value={ago(2 * DAY)} within="day" />
      </>,
    );
    const times = container.querySelectorAll("time");
    expect(times[0]?.textContent).toBe("hace 3 h");
    expect(times[1]?.textContent).not.toMatch(/hace/u);
  });

  it("021 AC-12 one shared 60 s interval refreshes every instance, starts with the first and stops with the last", () => {
    expect(vi.getTimerCount()).toBe(0);
    const { unmount } = render(
      <>
        <RelativeTime value={ago(30_000)} />
        <RelativeTime value={ago(9 * MINUTE)} />
      </>,
    );
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(MINUTE);
    });
    expect(screen.getByText("hace 1 min")).toBeTruthy();
    expect(screen.getByText("hace 10 min")).toBeTruthy();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

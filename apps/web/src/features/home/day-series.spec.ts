import { describe, expect, it } from "vitest";
import { buildSeries, lastDays, MAX_BADGE_COUNT, weekTotal } from "./day-series";

/** 2026-12-16 15:00 in Santiago (UTC-3, summer time). */
const NOW = new Date("2026-12-16T18:00:00Z");

describe("021 AC-11 seven-day series in America/Santiago", () => {
  it("021 AC-11 an empty list gives seven zeros", () => {
    expect(buildSeries([], NOW)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("021 AC-11 the days run oldest to newest and end today in Santiago", () => {
    expect(lastDays(NOW)).toEqual(["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]);
  });

  it("021 AC-11 counts per day and ignores items older than seven days or unparsable", () => {
    const series = buildSeries(["2026-12-16T12:00:00Z", "2026-12-16T13:00:00Z", "2026-12-10T12:00:00Z", "2026-12-09T12:00:00Z", "not a date"], NOW);
    expect(series).toEqual([1, 0, 0, 0, 0, 0, 2]);
  });

  it("021 AC-11 midnight boundaries follow Santiago, not UTC", () => {
    // 02:30 UTC on the 16th is 23:30 on the 15th in Santiago; 03:00 UTC is 00:00 on the 16th.
    expect(buildSeries(["2026-12-16T02:30:00Z", "2026-12-16T03:00:00Z"], NOW)).toEqual([0, 0, 0, 0, 0, 1, 1]);
  });

  it("021 AC-11 a week across the Chile DST change neither repeats nor skips a day", () => {
    // Chile moves to summer time on the first Sunday of September (2026-09-06).
    const now = new Date("2026-09-09T15:00:00Z");
    const days = lastDays(now);
    expect(days).toEqual(["2026-09-03", "2026-09-04", "2026-09-05", "2026-09-06", "2026-09-07", "2026-09-08", "2026-09-09"]);
    expect(new Set(days).size).toBe(7);
    expect(buildSeries(["2026-09-06T12:00:00Z", "2026-09-05T12:00:00Z"], now)).toEqual([0, 0, 1, 1, 0, 0, 0]);
  });

  it("021 AC-11 the week badge caps at +99 when the 100-item page is full of this week's items", () => {
    const items = Array.from({ length: 100 }, () => "2026-12-16T12:00:00Z");
    const series = buildSeries(items, NOW);
    expect(series.at(-1)).toBe(100);
    expect(weekTotal(series)).toEqual({ count: MAX_BADGE_COUNT, isCapped: true });
    expect(weekTotal([1, 0, 0, 0, 0, 0, 2])).toEqual({ count: 3, isCapped: false });
  });
});

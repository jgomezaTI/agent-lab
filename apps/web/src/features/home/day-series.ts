/**
 * Seven-day "new per day" series for the Inicio cards (spec 021 FR-017). Items are bucketed by their
 * America/Santiago calendar day with Intl.DateTimeFormat only; the seven day keys are built by calendar
 * arithmetic on the Santiago date (Date.UTC with a day offset), so a DST change never skips or repeats a day.
 */

export const SERIES_DAYS = 7;
/** Largest number a trend badge shows; above it the badge reads "+99" (lists return at most 100 items). */
export const MAX_BADGE_COUNT = 99;

const TIME_ZONE = "America/Santiago";
const PARTS = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
/** Only the numeric parts are read, so the formatting locale does not matter (no pinned locale). */
const KEY_FORMAT = new Intl.DateTimeFormat(undefined, { ...PARTS, timeZone: TIME_ZONE });
const UTC_KEY_FORMAT = new Intl.DateTimeFormat(undefined, { ...PARTS, timeZone: "UTC" });

function dayKey(format: Intl.DateTimeFormat, instant: Date): string {
  const parts = format.formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((item) => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

/** "YYYY-MM-DD" of the instant in Santiago. */
function santiagoDay(instant: Date): string {
  return dayKey(KEY_FORMAT, instant);
}

/** The seven Santiago day keys ending today, oldest first. */
export function lastDays(now: Date): readonly string[] {
  const [year = 0, month = 1, day = 1] = santiagoDay(now).split("-").map(Number);
  return Array.from({ length: SERIES_DAYS }, (_, index) => dayKey(UTC_KEY_FORMAT, new Date(Date.UTC(year, month - 1, day - (SERIES_DAYS - 1 - index)))));
}

/** New items per Santiago day over the last seven days, oldest to newest; older or unparsable dates are ignored. */
export function buildSeries(createdAts: readonly string[], now: Date): readonly number[] {
  const days = lastDays(now);
  const counts = days.map(() => 0);
  for (const value of createdAts) {
    const instant = new Date(value);
    if (Number.isNaN(instant.valueOf())) continue;
    const index = days.indexOf(santiagoDay(instant));
    if (index >= 0) counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

/** Sum of a series, capped for the badge: { count, isCapped }. */
export function weekTotal(series: readonly number[]): { readonly count: number; readonly isCapped: boolean } {
  const total = series.reduce((sum, value) => sum + value, 0);
  return { count: Math.min(total, MAX_BADGE_COUNT), isCapped: total > MAX_BADGE_COUNT };
}

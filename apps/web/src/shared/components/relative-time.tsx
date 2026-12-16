import { useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../format";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const WEEK_MS = 604_800_000;

/** One 60 s interval shared by every RelativeTime on screen: started by the first subscriber, cleared by the last (spec 021 FR-018). */
class MinuteTicker {
  private readonly listeners: Array<() => void> = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private now = Date.now();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.push(listener);
    if (this.timer === undefined) {
      this.now = Date.now();
      this.timer = setInterval(() => {
        this.now = Date.now();
        for (const notify of [...this.listeners]) notify();
      }, MINUTE_MS);
    }
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
      if (this.listeners.length === 0 && this.timer !== undefined) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
    };
  };

  readonly snapshot = (): number => this.now;
}

const ticker = new MinuteTicker();

/** "ahora", "hace 9 min", "hace 3 h", "hace 2 días"; null when the value is older than the relative window. */
export function relativeLabel({ value, now, locale, windowMs = WEEK_MS }: { readonly value: string; readonly now: number; readonly locale: string; readonly windowMs?: number }): string | null {
  const elapsed = Math.max(0, now - new Date(value).valueOf());
  if (Number.isNaN(elapsed) || elapsed >= windowMs) return null;
  if (elapsed < MINUTE_MS) return new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" }).format(0, "second");
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "always", style: "short" });
  if (elapsed < HOUR_MS) return format.format(-Math.floor(elapsed / MINUTE_MS), "minute");
  if (elapsed < DAY_MS) return format.format(-Math.floor(elapsed / HOUR_MS), "hour");
  return format.format(-Math.floor(elapsed / DAY_MS), "day");
}

function fullDateTime(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short", timeZone: "America/Santiago" }).format(new Date(value));
}

export interface RelativeTimeProps {
  readonly value: string;
  /** "week" (default): relative up to 7 days; "day": relative only under 24 h, then the short date (Auditoría, D-3). */
  readonly within?: "week" | "day";
  /** Shown instead of the short date once the value is outside the relative window. */
  readonly fallback?: ReactNode;
}

/** <time> with a relative label, the ISO value in dateTime and the full date-time in title; older values show the short date. */
export function RelativeTime({ value, within = "week", fallback }: RelativeTimeProps): ReactElement {
  const { i18n } = useTranslation();
  const now = useSyncExternalStore(ticker.subscribe, ticker.snapshot, ticker.snapshot);
  const label = relativeLabel({ value, now, locale: i18n.language, windowMs: within === "day" ? DAY_MS : WEEK_MS }) ?? fallback ?? formatDateTime(value, i18n.language);
  return (
    <time dateTime={value} title={fullDateTime(value, i18n.language)} className="whitespace-nowrap">
      {label}
    </time>
  );
}

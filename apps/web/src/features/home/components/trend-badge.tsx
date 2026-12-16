import type { ReactElement } from "react";

export type TrendBadgeTone = "success" | "pending" | "danger" | "neutral";

/** Soft tone pill per trend (spec 021 FR-016). Literal classes so Tailwind sees them; never the accent colour. */
const TONES: Readonly<Record<TrendBadgeTone, string>> = {
  success: "bg-success-soft text-success-ink",
  pending: "bg-pending-soft text-pending-ink",
  danger: "bg-danger-soft text-danger-ink",
  neutral: "bg-neutral-soft text-neutral-ink",
};

export function TrendBadge({ tone, label }: { readonly tone: TrendBadgeTone; readonly label: string }): ReactElement {
  return (
    <span className={"inline-flex h-5 w-fit items-center rounded-full px-2 text-xs font-medium whitespace-nowrap " + TONES[tone]} data-trend={tone}>
      {label}
    </span>
  );
}

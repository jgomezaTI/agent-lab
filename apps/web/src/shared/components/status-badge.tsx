import type { ReactElement } from "react";

/** Status tones of spec 019 (D-5). Each tone has its own shape, so color is never the only cue. */
export type Tone = "neutral" | "success" | "danger" | "pending" | "merged";

const SHAPES: Readonly<Record<Tone, string>> = {
  neutral: "rounded-full border border-muted-foreground",
  success: "rounded-full bg-success",
  danger: "bg-danger",
  pending: "rounded-full border-2 border-pending",
  merged: "rotate-45 bg-merged",
};

/** Soft pill per tone (spec 021 FR-008): the label is the tone's ink on its soft tint, never grey on color. Literal classes so Tailwind sees them. */
const PILLS: Readonly<Record<Tone, string>> = {
  neutral: "bg-neutral-soft text-neutral-ink",
  success: "bg-success-soft text-success-ink",
  danger: "bg-danger-soft text-danger-ink",
  pending: "bg-pending-soft text-pending-ink",
  merged: "bg-merged-soft text-merged-ink",
};

const PILL_BASE = "inline-flex h-6 items-center gap-2 rounded-full px-2 text-[13px] font-medium whitespace-nowrap ";

export function StatusBadge({ tone, label }: { readonly tone: Tone; readonly label: string }): ReactElement {
  return (
    <span className={PILL_BASE + PILLS[tone]} data-tone={tone}>
      <span aria-hidden="true" data-tone-shape="" className={"inline-block size-2 shrink-0 " + SHAPES[tone]} />
      {label}
    </span>
  );
}

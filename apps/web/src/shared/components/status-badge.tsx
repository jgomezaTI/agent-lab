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

export function StatusBadge({ tone, label }: { readonly tone: Tone; readonly label: string }): ReactElement {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap" data-tone={tone}>
      <span aria-hidden="true" data-tone-shape="" className={"inline-block size-2 shrink-0 " + SHAPES[tone]} />
      {label}
    </span>
  );
}

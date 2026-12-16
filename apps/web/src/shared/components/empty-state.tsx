import type { ReactElement, ReactNode } from "react";

export interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
  /** "muted" is the default panel; "plain" drops the background for a state inside another surface. */
  readonly surface?: "muted" | "plain";
}

const MUTED = "flex flex-col items-center gap-4 rounded-lg bg-muted/50 px-6 py-12 text-center";
const PLAIN = "flex flex-col items-center gap-4 px-6 py-8 text-center";

/**
 * Designed empty state (spec 020 FR-006, decision D-4): one subtle in-house SVG (20 px, hairline stroke, muted, hidden from
 * assistive technology), a short title, one guiding sentence and, when the user may act, one 36 px action. No frame, no image.
 */
export function EmptyState({ title, description, action = null, surface = "muted" }: EmptyStateProps): ReactElement {
  return (
    <div className={surface === "muted" ? MUTED : PLAIN}>
      <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="20" height="20" className="text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M2.5 10.5h4l1 2h5l1-2h4" />
        <path d="M2.5 10.5 5 4.5h10l2.5 6v5h-15z" />
      </svg>
      <div className="flex max-w-[52ch] flex-col gap-1">
        <p className="text-sm font-semibold leading-5 text-foreground">{title}</p>
        <p className="text-sm leading-5 text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

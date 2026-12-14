import type { ReactElement, ReactNode } from "react";

const GLYPHS = {
  empty: ["M2.5 10.5h4l1 2h5l1-2h4", "M2.5 10.5 5 4.5h10l2.5 6v5h-15z"],
  filtered: ["M9 3.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z", "M13 13l3.5 3.5"],
} as const;

export type EmptyVariant = keyof typeof GLYPHS;

function Glyph({ variant }: { readonly variant: EmptyVariant }): ReactElement {
  return (
    <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
      <svg aria-hidden="true" focusable="false" viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        {GLYPHS[variant].map((d) => <path key={d} d={d} />)}
      </svg>
    </span>
  );
}

export interface EmptyStateProps {
  readonly title: string;
  readonly message: string;
  readonly action?: ReactNode;
  readonly variant?: EmptyVariant;
}

/**
 * Designed empty state (spec 020 FR-004): a quiet 20 px line glyph in a neutral tile, a short title, one guiding sentence
 * and, when the user may act, one action; neutral background and no frame. The glyph is an in-house SVG, never an image.
 */
export function EmptyState({ title, message, action = null, variant = "empty" }: EmptyStateProps): ReactElement {
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg bg-muted/50 px-6 py-10 text-center">
      <Glyph variant={variant} />
      <div className="flex max-w-prose flex-col gap-1">
        <p className="text-sm font-semibold">{title}</p>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
      {action}
    </div>
  );
}

import { createElement, useId, type ReactElement, type ReactNode } from "react";

/** Reading text under a header or a section title: low emphasis, capped at 65 characters (spec 020 FR-004). */
export function PageNote({ children }: { readonly children: ReactNode }): ReactElement {
  return <p className="max-w-[65ch] text-sm leading-5 text-muted-foreground">{children}</p>;
}

export interface PageSectionProps {
  readonly title?: string;
  /** "h2" for a page section, "h3" for one nested in another section. */
  readonly level?: "h2" | "h3";
  readonly actions?: ReactNode;
  /** Keeps the heading for assistive technology only when the content already reads as the section (spec 020 FR-015). */
  readonly isTitleHidden?: boolean;
  readonly children: ReactNode;
}

/**
 * One block of a page: an optional heading row (title left, section actions right, 36 px tall) and its content,
 * 12 px apart. Blocks are 32 px apart (PageLayout), so a block reads as one thing (spec 020 FR-004).
 */
export function PageSection({ title, level = "h2", actions, isTitleHidden = false, children }: PageSectionProps): ReactElement {
  const headingId = useId();
  return (
    <section aria-labelledby={title === undefined ? undefined : headingId} className="flex flex-col gap-3">
      {title === undefined ? null : (
        <div className={isTitleHidden ? "sr-only" : "flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2"}>
          {createElement(level, { id: headingId, className: level === "h2" ? "text-base font-semibold leading-6 tracking-title" : "text-sm font-semibold leading-5" }, title)}
          {isTitleHidden ? null : actions}
        </div>
      )}
      {children}
    </section>
  );
}

/** Toolbar plus list: 16 px between the filters and the table, 12 px between the table and its pager (spec 020 FR-005, FR-010). */
export function ListBlock({ toolbar, children }: { readonly toolbar?: ReactNode; readonly children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col gap-4">
      {toolbar}
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

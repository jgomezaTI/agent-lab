import { useId, type ReactElement, type ReactNode } from "react";

/** Reading text under a header: low emphasis, capped at the prose measure (spec 020 FR-002). */
export function PageNote({ children }: { readonly children: ReactNode }): ReactElement {
  return <p className="max-w-prose text-sm text-muted-foreground">{children}</p>;
}

export interface PageSectionProps {
  readonly title?: string;
  /** h2 for a page section, h3 for one nested in another section. */
  readonly level?: 2 | 3;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/**
 * One group of a page: an optional heading row (title left, actions right, 36 px tall) and its content,
 * 12 px apart. Groups are 32 px apart (PageLayout), so a group reads as one thing (spec 020 FR-002).
 */
export function PageSection({ title, level = 2, actions, children }: PageSectionProps): ReactElement {
  const headingId = useId();
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <section aria-labelledby={title === undefined ? undefined : headingId} className="flex flex-col gap-3">
      {title === undefined ? null : (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Heading id={headingId} className="text-base font-semibold leading-6">
            {title}
          </Heading>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

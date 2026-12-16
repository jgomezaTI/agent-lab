import type { ReactElement, ReactNode } from "react";
import { Breadcrumbs } from "./breadcrumbs";

export interface PageHeaderProps {
  readonly title: string;
  readonly description: string;
  readonly isHome?: boolean;
  readonly actions?: ReactNode;
  /** Last breadcrumb for an open detail, such as "Propuesta <id>". */
  readonly crumb?: string;
}

/** Breadcrumbs, the page's only h1 (24 px), a one-sentence description capped at reading width and the actions slot (spec 018 FR-006, spec 020 FR-003). */
export function PageHeader({ title, description, isHome = false, actions, crumb = "" }: PageHeaderProps): ReactElement {
  return (
    <header className="flex flex-col gap-2">
      <Breadcrumbs current={isHome ? null : title} detail={crumb} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold leading-8">{title}</h1>
          <p className="max-w-[65ch] text-sm leading-5 text-muted-foreground">{description}</p>
        </div>
        {actions === undefined ? null : <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

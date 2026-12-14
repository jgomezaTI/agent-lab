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

/** Breadcrumbs, the page's only h1, a one-sentence description and the actions slot (spec 018 FR-006). */
export function PageHeader({ title, description, isHome = false, actions, crumb = "" }: PageHeaderProps): ReactElement {
  return (
    <header className="flex flex-col gap-2">
      <Breadcrumbs current={isHome ? null : title} detail={crumb} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h1 className="text-2xl font-semibold leading-8">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {actions === undefined ? null : <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

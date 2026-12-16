import type { ReactElement, ReactNode } from "react";
import { Icon, type IconName } from "../../icons";
import { Breadcrumbs } from "./breadcrumbs";

export interface PageHeaderProps {
  readonly title: string;
  /** Same name as the page's featureRoutes entry (spec 021 FR-011). */
  readonly icon: IconName;
  readonly description: string;
  readonly isHome?: boolean;
  readonly actions?: ReactNode;
  /** Last breadcrumb for an open detail, such as "Propuesta <id>". */
  readonly crumb?: string;
}

/** Breadcrumbs, a decorative icon pill and the page's only h1 (24 px), a one-sentence description capped at reading width and the actions slot (spec 018 FR-006, spec 020 FR-003, spec 021 FR-011).
 * The h1 and the description share a column beside the icon, so both start at the same x (021 review B6). */
export function PageHeader({ title, icon, description, isHome = false, actions, crumb = "" }: PageHeaderProps): ReactElement {
  return (
    <header className="flex flex-col gap-2">
      <Breadcrumbs current={isHome ? null : title} detail={crumb} />
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span aria-hidden="true" data-page-icon="" className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-card">
            <Icon name={icon} />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-2xl font-semibold leading-8 tracking-title">{title}</h1>
            <p className="max-w-[65ch] text-sm leading-5 text-muted-foreground">{description}</p>
          </div>
        </div>
        {actions === undefined ? null : <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

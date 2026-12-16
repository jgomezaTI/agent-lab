import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface PagerProps {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPage: (page: number) => void;
}

export interface PageRange {
  readonly first: number;
  readonly last: number;
  readonly pages: number;
}

/** "Mostrando X-Y de Z" and "Página N de M" from a `Page<T>` response (spec 019 AC-03, AC-04). */
export function pageRange(page: number, pageSize: number, total: number): PageRange {
  const size = Math.max(1, pageSize);
  const pages = Math.max(1, Math.ceil(total / size));
  return { first: total === 0 ? 0 : (page - 1) * size + 1, last: Math.min(page * size, total), pages };
}

/** Server-side pagination: count line plus previous/next that disable at the ends; one page shows only the count and nothing renders for an empty list (spec 020 FR-010). */
export function Pager({ page, pageSize, total, onPage }: PagerProps): ReactElement | null {
  const { t } = useTranslation();
  if (total === 0) return null;
  const range = pageRange(page, pageSize, total);
  const hasNavigation = range.pages > 1 || page > 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted-foreground">
      <p aria-live="polite">{t("pager.showing", { first: range.first, last: range.last, total })}</p>
      {hasNavigation ? <div className="flex items-center gap-2">
        <span>{t("pager.page", { page, pages: range.pages })}</span>
        <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => { onPage(page - 1); }}>
          {t("common.previous")}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={page >= range.pages} onClick={() => { onPage(page + 1); }}>
          {t("common.next")}
        </Button>
      </div> : null}
    </div>
  );
}

import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface PagerProps {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPage: (page: number) => void;
}

/** Server-side pagination: previous/next over `Page<T>` totals. */
export function Pager({ page, pageSize, total, onPage }: PagerProps): ReactElement {
  const { t } = useTranslation();
  const hasNext = page * pageSize < total;
  return (
    <div className="flex gap-2">
      <Button type="button" disabled={page <= 1} onClick={() => { onPage(page - 1); }}>
        {t("common.previous")}
      </Button>
      <Button type="button" disabled={!hasNext} onClick={() => { onPage(page + 1); }}>
        {t("common.next")}
      </Button>
    </div>
  );
}

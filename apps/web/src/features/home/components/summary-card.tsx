import { Button } from "@agentlab/ui/components/button";
import { Skeleton } from "@agentlab/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../../../format";
import { usePermission } from "../../auth/index";
import { useCount, type CountCard } from "../api/dashboard";

function CardValue({ card }: { readonly card: CountCard }): ReactElement {
  const { t, i18n } = useTranslation();
  const count = useCount(card, true);
  if (count.isPending) return <Skeleton className="h-8 w-16" aria-label={t("dashboard.loading")} />;
  if (count.isError) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">{t("dashboard.unavailable")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void count.refetch()}>
          {t("dashboard.retry")}
        </Button>
      </div>
    );
  }
  return (
    <>
      <p className="text-[28px] font-semibold leading-8 tabular-nums">{formatNumber(count.data, i18n.language)}</p>
      {count.data === 0 ? <p className="text-[13px] text-muted-foreground">{t(card.hint.i18nKey)}</p> : null}
    </>
  );
}

/** Label, number, hint and link. No icon, chart or trend (spec 018 FR-008). Hidden without the read ability. */
export function SummaryCard({ card }: { readonly card: CountCard }): ReactElement | null {
  const { t } = useTranslation();
  const headingId = useId();
  const isAllowed = usePermission(card.ability);
  if (!isAllowed) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4" data-card={card.id}>
      <h2 id={headingId} className="text-[13px] font-medium text-muted-foreground">
        {t(card.labelKey)}
      </h2>
      <CardValue card={card} />
      <Link to={card.linkTo} className="mt-auto text-sm text-primary underline-offset-4 hover:underline">
        {t("dashboard.view")}
        <span className="sr-only"> {t(card.labelKey)}</span>
      </Link>
    </section>
  );
}

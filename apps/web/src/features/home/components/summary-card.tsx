import { Skeleton } from "@agentlab/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../../../format";
import { usePermission } from "../../auth/index";
import { useCardSeries, type CountCard } from "../api/dashboard";
import { UnavailableRetry } from "./unavailable-retry";

const CARD_CLASS = "flex flex-col gap-2 rounded-lg bg-card shadow-card p-4";

function CardLabel({ card }: { readonly card: CountCard }): ReactElement {
  const { t } = useTranslation();
  return <h2 className="text-[13px] font-medium leading-5 text-muted-foreground">{t(card.labelKey)}</h2>;
}

/**
 * Label and number, the whole card one link to its list (spec 020 FR-012): the accessible name is label plus number and no "Ver"
 * text is shown. While the count fails the card is not a link, because it holds the "Reintentar" button. No icon, chart or trend (spec 018 FR-008).
 * Hidden without the read ability.
 */
export function SummaryCard({ card }: { readonly card: CountCard }): ReactElement | null {
  const { t, i18n } = useTranslation();
  const isAllowed = usePermission(card.ability);
  const count = useCardSeries(card, isAllowed);
  if (!isAllowed) return null;
  if (count.isError) {
    return (
      <section aria-label={t(card.labelKey)} className={CARD_CLASS} data-card={card.id}>
        <CardLabel card={card} />
        <UnavailableRetry onRetry={() => void count.refetch()} />
      </section>
    );
  }
  return (
    <Link to={card.linkTo} className={`${CARD_CLASS} transition-colors hover:bg-accent`} data-card={card.id}>
      <CardLabel card={card} />
      {count.isPending ? (
        <Skeleton role="status" className="h-8 w-16" aria-label={t("dashboard.loading")} />
      ) : (
        <>
          <p className="text-2xl font-semibold leading-8 tabular-nums">{formatNumber(count.data.total, i18n.language)}</p>
          {count.data.total === 0 ? <p className="hidden text-[13px] leading-5 text-muted-foreground sm:block">{t(card.hint.i18nKey)}</p> : null}
        </>
      )}
    </Link>
  );
}

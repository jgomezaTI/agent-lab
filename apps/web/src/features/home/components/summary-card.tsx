import { Skeleton } from "@agentlab/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "../../../format";
import { usePermission } from "../../auth/index";
import { useCardSeries, type CardSeries, type CountCard } from "../api/dashboard";
import { weekTotal } from "../day-series";
import { Sparkline } from "./sparkline";
import { TrendBadge, type TrendBadgeTone } from "./trend-badge";
import { UnavailableRetry } from "./unavailable-retry";

const CARD_CLASS = "flex flex-col gap-2 rounded-lg bg-card shadow-card p-4";

function CardLabel({ card }: { readonly card: CountCard }): ReactElement {
  const { t } = useTranslation();
  return <h2 className="text-[13px] font-medium leading-5 text-muted-foreground">{t(card.labelKey)}</h2>;
}

interface Trend {
  readonly tone: TrendBadgeTone;
  readonly label: string;
}

/** Badge text and tone: "+2 esta semana" (success), "4 nuevas esta semana" (pending), "1 esta semana" (danger), "Sin cambios" at zero; capped at +99. */
function trendOf(t: TFunction, card: CountCard, data: CardSeries): Trend {
  const week = weekTotal(data.series);
  if (week.count === 0) return { tone: "neutral", label: t("dashboard.trend.none") };
  const shown = week.isCapped || card.trend === "success" ? "+" + String(week.count) : String(week.count);
  return { tone: card.trend, label: card.trend === "pending" ? t("dashboard.trend.newPending", { n: shown }) : t("dashboard.trend.new", { n: shown }) };
}

function CardPulse({ card, data, trend }: { readonly card: CountCard; readonly data: CardSeries; readonly trend: Trend }): ReactElement {
  const { t, i18n } = useTranslation();
  return (
    <>
      <p className="text-2xl font-semibold leading-8 tracking-title tabular-nums">{formatNumber(data.total, i18n.language)}</p>
      <Sparkline series={data.series} />
      <TrendBadge tone={trend.tone} label={trend.label} />
      {data.total === 0 ? <p className="hidden text-[13px] leading-5 text-muted-foreground sm:block">{t(card.hint.i18nKey)}</p> : null}
    </>
  );
}

/**
 * Label, number, seven-day sparkline and trend badge (spec 021 FR-016, DV-3), the whole card one link to its list (spec 020 FR-012): the accessible name comes from the visible label, number and trend
 * ("Clientes activos 3 +2 esta semana"; no aria-label, so axe label-content-name-mismatch holds) and no "Ver" text is shown. While the count fails the card is not a link, because it holds the "Reintentar" button, and it shows no sparkline.
 * Hidden without the read ability.
 */
export function SummaryCard({ card }: { readonly card: CountCard }): ReactElement | null {
  const { t } = useTranslation();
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
  const trend = count.isSuccess ? trendOf(t, card, count.data) : null;
  return (
    <Link to={card.linkTo} className={`${CARD_CLASS} transition-ui hover:bg-accent`} data-card={card.id}>
      <CardLabel card={card} />
      {count.isSuccess && trend !== null ? <CardPulse card={card} data={count.data} trend={trend} /> : <Skeleton role="status" className="h-8 w-16" aria-label={t("dashboard.loading")} />}
    </Link>
  );
}

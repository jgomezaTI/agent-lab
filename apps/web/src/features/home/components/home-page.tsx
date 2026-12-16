import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { PageLayout } from "../../../shared/components/page-layout";
import { COUNT_CARDS } from "../api/dashboard";
import { FrequentTasks } from "./frequent-tasks";
import { RecentActivity } from "./recent-activity";
import { SummaryCard } from "./summary-card";

export function HomePage(): ReactElement {
  const { t } = useTranslation();
  return (
    <PageLayout icon="home" title={t("title")} description={t("pages.home.description")} isHome>
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-5">
          {COUNT_CARDS.map((card) => (
            <SummaryCard key={card.id} card={card} />
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <RecentActivity />
          <FrequentTasks />
        </div>
      </div>
    </PageLayout>
  );
}

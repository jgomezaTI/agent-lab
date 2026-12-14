import { AUDIT_CATALOG, isAuditEventKey } from "@agentlab/contracts/audit";
import { Button } from "@agentlab/ui/components/button";
import { Skeleton } from "@agentlab/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../format";
import { usePermission } from "../../auth/index";
import { useRecentActivity } from "../api/dashboard";

function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

function ActivityList(): ReactElement {
  const { t, i18n } = useTranslation();
  const events = useRecentActivity(true);
  if (events.isPending) return <Skeleton className="h-24 w-full" aria-label={t("dashboard.loading")} />;
  if (events.isError) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-muted-foreground">{t("dashboard.unavailable")}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void events.refetch()}>
          {t("dashboard.retry")}
        </Button>
      </div>
    );
  }
  if (events.data.length === 0) return <p className="text-sm text-muted-foreground">{t("dashboard.noActivity")}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {events.data.map((event) => (
        <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
          <span className="text-sm">{t(eventLabelKey(event.eventKey))}</span>
          <span className="text-[13px] text-muted-foreground tabular-nums">
            {event.actorId} · {formatDateTime(event.createdAt, i18n.language)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function RecentActivity(): ReactElement | null {
  const { t } = useTranslation();
  const headingId = useId();
  if (!usePermission("auditoria:ver")) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 lg:col-span-2">
      <h2 id={headingId} className="text-base font-semibold">
        {t("dashboard.recentActivity")}
      </h2>
      <ActivityList />
      <Link to="/activity" className="text-sm text-primary underline-offset-4 hover:underline">
        {t("dashboard.allActivity")}
      </Link>
    </section>
  );
}

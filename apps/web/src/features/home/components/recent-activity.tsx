import { AUDIT_CATALOG, isAuditEventKey, type AuditResult } from "@agentlab/contracts/audit";
import { Avatar } from "../../../shared/components/avatar";
import { RelativeTime } from "../../../shared/components/relative-time";
import { StatusBadge, type Tone } from "../../../shared/components/status-badge";
import { Skeleton } from "@agentlab/ui/components/skeleton";
import { Link } from "@tanstack/react-router";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth/index";
import { useRecentActivity } from "../api/dashboard";
import { UnavailableRetry } from "./unavailable-retry";

/** Same tones and labels as Actividad (plan.md D-5); kept local so Inicio does not load the audit chunk. */
const RESULT_TONES: Readonly<Record<AuditResult, Tone>> = { success: "success", failure: "danger", denied: "danger" };
const RESULT_KEYS: Readonly<Record<AuditResult, { readonly i18nKey: string }>> = {
  success: { i18nKey: "audit.results.success" },
  failure: { i18nKey: "audit.results.failure" },
  denied: { i18nKey: "audit.results.denied" },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const SHORT_ID = 8;

/** The audit API only returns actorId (no name or email); a raw UUID is shortened to stay readable. */
function actorLabel(actorId: string, t: (key: string, options: { readonly id: string }) => string): string {
  return UUID.test(actorId) ? t("dashboard.actor", { id: actorId.slice(0, SHORT_ID) }) : actorId;
}

function eventLabelKey(eventKey: string): string {
  return isAuditEventKey(eventKey) ? AUDIT_CATALOG[eventKey].i18nKey : eventKey;
}

function ActivityList(): ReactElement {
  const { t } = useTranslation();
  const events = useRecentActivity(true);
  if (events.isPending) return <Skeleton role="status" className="h-24 w-full" aria-label={t("dashboard.loading")} />;
  if (events.isError) return <UnavailableRetry onRetry={() => void events.refetch()} />;
  if (events.data.length === 0) return <p className="text-sm text-muted-foreground">{t("dashboard.noActivity")}</p>;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {events.data.map((event) => (
        <li key={event.id} className="flex min-h-10 flex-wrap items-center justify-between gap-2 py-2">
          <span className="flex items-center gap-2 text-sm">
            <Avatar name={event.actorId} />
            {t(eventLabelKey(event.eventKey))}
            <StatusBadge tone={RESULT_TONES[event.result]} label={t(RESULT_KEYS[event.result].i18nKey)} />
          </span>
          <span className="text-[13px] text-muted-foreground tabular-nums">
            {actorLabel(event.actorId, t)} · <RelativeTime value={event.createdAt} />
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
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-lg bg-card shadow-card p-4 lg:col-span-2">
      <h2 id={headingId} className="text-base font-semibold leading-6 tracking-title">
        {t("dashboard.recentActivity")}
      </h2>
      <ActivityList />
      <Link to="/activity" className="text-sm text-foreground underline-offset-4 hover:underline">
        {t("dashboard.allActivity")}
      </Link>
    </section>
  );
}

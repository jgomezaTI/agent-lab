import type { ProposalDetailView } from "@agentlab/contracts/mcp-factory";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { StatusBadge, type Tone } from "../../../shared/components/status-badge";
import { deriveTimeline, type StepState, type TimelineStep } from "../timeline";

const STEP_LABELS: Readonly<Record<TimelineStep, { readonly i18nKey: string }>> = {
  requested: { i18nKey: "factory.timeline.requested" },
  generation: { i18nKey: "factory.timeline.generation" },
  verification: { i18nKey: "factory.timeline.verification" },
  approval: { i18nKey: "factory.timeline.approval" },
  publication: { i18nKey: "factory.timeline.publication" },
  pullRequest: { i18nKey: "factory.timeline.pullRequest" },
};

const STATE_LABELS: Readonly<Record<StepState, { readonly i18nKey: string; readonly tone: Tone }>> = {
  done: { i18nKey: "factory.timeline.done", tone: "success" },
  current: { i18nKey: "factory.timeline.current", tone: "pending" },
  upcoming: { i18nKey: "factory.timeline.upcoming", tone: "neutral" },
  failed: { i18nKey: "factory.timeline.failed", tone: "danger" },
};

/** "Avance" of a proposal, derived from existing fields only (spec 019 AC-10, D-1). */
export function ProposalTimeline({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement {
  const { t } = useTranslation();
  const entries = deriveTimeline({ status: proposal.status, hasReport: proposal.report !== null, isApproved: proposal.approvedById !== null });
  return (
    <ol aria-label={t("factory.timeline.title")} className="flex flex-col gap-1">
      {entries.map((entry) => (
        <li key={entry.step} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{t(STEP_LABELS[entry.step].i18nKey)}</span>
          <StatusBadge tone={STATE_LABELS[entry.state].tone} label={t(STATE_LABELS[entry.state].i18nKey)} />
        </li>
      ))}
    </ol>
  );
}

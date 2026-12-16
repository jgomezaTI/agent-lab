import { Skeleton } from "@agentlab/ui/components/skeleton";
import { ProposalTimeline } from "./proposal-timeline";
import { StatusBadge } from "../../../shared/components/status-badge";
import { CONTRACT_CHECK_KEYS } from "@agentlab/contracts/catalog";
import type { GateReport, ProposalDetailView } from "@agentlab/contracts/mcp-factory";
import { Badge } from "@agentlab/ui/components/badge";
import { CardContent, CardHeader, CardTitle } from "@agentlab/ui/components/card";
import { useId, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useProposal } from "../api/mcp-factory";
import { ApiError } from "../../../shared/api/http";
import { ProblemMessage } from "../../../shared/components/problem-message";
import { CHECK_LABELS, MODE_LABELS, RISK_LABELS, STATUS_LABELS, STATUS_TONES } from "./labels";

const NONE = "common.none";
const SHORT_ID = 8;

/** "Propuesta <id corto>" for the panel heading and the breadcrumb (spec 019 US5, AC-10). */
export function shortProposalId(id: string): string {
  return id.slice(0, SHORT_ID);
}
const NOT_FOUND = 404;

const CONTRACT_LABELS = {
  pending: { i18nKey: "factory.contract.pending" },
  passed: { i18nKey: "factory.contract.passed" },
  failed: { i18nKey: "factory.contract.failed" },
} as const;

function isGone(error: unknown): boolean {
  return error instanceof ApiError && error.status === NOT_FOUND;
}

function contractKey(report: GateReport | null): string {
  if (report === null) return CONTRACT_LABELS.pending.i18nKey;
  return report.isPassed ? CONTRACT_LABELS.passed.i18nKey : CONTRACT_LABELS.failed.i18nKey;
}

function Checklist({ report }: { readonly report: GateReport }): ReactElement {
  const { t } = useTranslation();
  return (
    <ul aria-label={t("factory.detail.checklist")} className="grid gap-1">
      {CONTRACT_CHECK_KEYS.map((key) => (
        <li key={key} className="flex gap-2">
          <span aria-hidden="true">{report.compliance[key] ? "✓" : "✗"}</span>
          <span>{t(CHECK_LABELS[key].i18nKey)}</span>
          <span className="sr-only">{t(report.compliance[key] ? "mcpCatalog.compliance.yes" : "mcpCatalog.compliance.no")}</span>
        </li>
      ))}
    </ul>
  );
}

function Findings({ report }: { readonly report: GateReport }): ReactElement {
  const { t } = useTranslation();
  if (report.findings.length === 0) return <p>{t("factory.detail.noFindings")}</p>;
  return (
    <ul aria-label={t("factory.detail.findings")} className="grid gap-1">
      {report.findings.map((finding) => (
        <li key={`${finding.rule}:${finding.path}`}>
          <code>{finding.rule}</code> {finding.path}
        </li>
      ))}
    </ul>
  );
}

function Summary({ proposal }: { readonly proposal: ProposalDetailView }): ReactElement {
  const { t } = useTranslation();
  const rows: readonly (readonly [string, string])[] = [
    [t("factory.fields.mode"), t(MODE_LABELS[proposal.mode].i18nKey)],
    [t("factory.fields.toolName"), proposal.toolName ?? t(NONE)],
    [t("factory.fields.riskTier"), t(RISK_LABELS[proposal.riskTier].i18nKey)],
    [t("factory.fields.baseCommit"), proposal.baseCommitSha ?? t(NONE)],
    [t("factory.fields.errorCode"), proposal.errorCode ?? t(NONE)],
    [t("prGovernance.fields.provenance"), t("prGovernance.provenance", { base: proposal.baseBranch, feature: proposal.featureBranch ?? "feature/agentlab-…", target: proposal.targetBranch })],
  ];
  return (
    <dl className="grid grid-cols-2 gap-1">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="font-medium">{term}</dt>
          <dd className="break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One titled block of the detail panel (019 T051): a labelled region so screen readers can jump between them. */
function DetailSection({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h3 id={headingId} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Review({ report }: { readonly report: GateReport | null }): ReactElement {
  const { t } = useTranslation();
  if (report === null) return <p>{t(contractKey(null))}</p>;
  return (
    <>
      <h4 className="text-sm font-medium">{t("factory.detail.checklist")}</h4>
      <Checklist report={report} />
      <h4 className="text-sm font-medium">{t("factory.detail.findings")}</h4>
      <Findings report={report} />
    </>
  );
}

/** Placeholder in the shape of the detail: title, badges and the four sections (spec 021 FR-021). */
function DetailSkeleton({ label }: { readonly label: string }): ReactElement {
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      <Skeleton aria-hidden="true" className="h-6 w-40" />
      <Skeleton aria-hidden="true" className="h-5 w-32" />
      <Skeleton aria-hidden="true" className="h-20 w-full" />
      <Skeleton aria-hidden="true" className="h-20 w-full" />
      <Skeleton aria-hidden="true" className="h-20 w-full" />
    </div>
  );
}

/** Read-only view of one proposal in the 019 sections (unframed: the master-detail panel is its only frame and its only padding, spec 021 FR-003 and review N6): Resumen, Avance, Revisión automática, Cambios propuestos (+ Decisión). */
export function ProposalDetail({ id, actions }: { readonly id: string; readonly actions?: (proposal: ProposalDetailView) => ReactNode }): ReactElement | null {
  const { t } = useTranslation();
  const query = useProposal(id);
  const proposal = query.data;
  if (isGone(query.error)) return <p role="status">{t("factory.detail.notFound")}</p>;
  if (query.isError) return <ProblemMessage error={query.error} onRetry={() => { void query.refetch(); }} />;
  if (proposal === undefined) return <DetailSkeleton label={t("common.loading")} />;
  return (
    <div aria-label={t("factory.detail.crumb", { id: shortProposalId(id) })} className="text-card-foreground">
      <CardHeader className="p-0 pb-3">
        <CardTitle>
          <h2 className="text-base font-semibold leading-6 tracking-title">{t("factory.detail.crumb", { id: shortProposalId(id) })}</h2>
        </CardTitle>
        <div className="flex gap-2">
          <StatusBadge tone={STATUS_TONES[proposal.status]} label={t(STATUS_LABELS[proposal.status].i18nKey)} />
          <Badge variant={proposal.report?.isPassed === false ? "destructive" : "secondary"}>{t(contractKey(proposal.report))}</Badge>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-0">
        <DetailSection title={t("factory.sections.summary")}>
          <Summary proposal={proposal} />
          {proposal.prUrl === null ? null : <a href={proposal.prUrl} target="_blank" rel="noreferrer noopener">{t("prGovernance.viewPr")}</a>}
        </DetailSection>
        <DetailSection title={t("factory.sections.progress")}>
          <ProposalTimeline proposal={proposal} />
        </DetailSection>
        <DetailSection title={t("factory.sections.review")}>
          <Review report={proposal.report} />
        </DetailSection>
        <DetailSection title={t("factory.sections.changes")}>
          {proposal.diffText === null ? <p>{t("factory.detail.noDiff")}</p> : <pre className="whitespace-pre-wrap break-all text-xs">{proposal.diffText}</pre>}
        </DetailSection>
        {actions?.(proposal)}
      </CardContent>
    </div>
  );
}

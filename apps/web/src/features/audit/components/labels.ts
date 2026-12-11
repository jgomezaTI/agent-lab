import type { AuditResult } from "@agentlab/contracts/audit";

export const RESULT_LABELS: Readonly<Record<AuditResult, { readonly i18nKey: string }>> = {
  success: { i18nKey: "audit.results.success" },
  failure: { i18nKey: "audit.results.failure" },
  denied: { i18nKey: "audit.results.denied" },
};

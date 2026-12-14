import type { AuditResult } from "@agentlab/contracts/audit";
import type { Tone } from "../../../shared/components/status-badge";

export const RESULT_LABELS: Readonly<Record<AuditResult, { readonly i18nKey: string }>> = {
  success: { i18nKey: "audit.results.success" },
  failure: { i18nKey: "audit.results.failure" },
  denied: { i18nKey: "audit.results.denied" },
};

/** Plan.md tone table (D-5): only success is green; failure and denied are both danger. */
export const RESULT_TONES: Readonly<Record<AuditResult, Tone>> = { success: "success", failure: "danger", denied: "danger" };

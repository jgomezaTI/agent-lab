import type { ContractCheckKey, RiskTier } from "@agentlab/contracts/catalog";
import type { ProposalMode, ProposalStatus } from "@agentlab/contracts/mcp-factory";
import type { Tone } from "../../../shared/components/status-badge";

interface Label {
  readonly i18nKey: string;
}

export const STATUS_LABELS: Readonly<Record<ProposalStatus, Label>> = {
  queued: { i18nKey: "factory.status.queued" },
  generating: { i18nKey: "factory.status.generating" },
  gate_failed: { i18nKey: "factory.status.gate_failed" },
  pending_approval: { i18nKey: "factory.status.pending_approval" },
  approved: { i18nKey: "factory.status.approved" },
  rejected: { i18nKey: "factory.status.rejected" },
  publishing: { i18nKey: "factory.status.publishing" },
  pr_open: { i18nKey: "factory.status.pr_open" },
  failed: { i18nKey: "factory.status.failed" },
};

/** Tones approved in spec 019 D-5. No proposal status is "merged". */
export const STATUS_TONES: Readonly<Record<ProposalStatus, Tone>> = {
  queued: "pending",
  generating: "pending",
  gate_failed: "danger",
  pending_approval: "pending",
  approved: "success",
  rejected: "danger",
  publishing: "pending",
  pr_open: "success",
  failed: "danger",
};

export const MODE_LABELS: Readonly<Record<ProposalMode, Label>> = {
  mcp_custom_tool: { i18nKey: "factory.mode.mcpTool" },
  product_repo_change: { i18nKey: "factory.mode.productChange" },
};

export const RISK_LABELS: Readonly<Record<RiskTier, Label>> = {
  read_only: { i18nKey: "factory.risk.read_only" },
  write_reversible: { i18nKey: "factory.risk.write_reversible" },
  write_high_risk: { i18nKey: "factory.risk.write_high_risk" },
};

export const CHECK_LABELS: Readonly<Record<ContractCheckKey, Label>> = {
  usesGoldenWrapper: { i18nKey: "factory.checks.usesGoldenWrapper" },
  zodSchema: { i18nKey: "factory.checks.zodSchema" },
  timeoutWithinLimit: { i18nKey: "factory.checks.timeoutWithinLimit" },
  maxRecordsWithinLimit: { i18nKey: "factory.checks.maxRecordsWithinLimit" },
  piiMaskedAudit: { i18nKey: "factory.checks.piiMaskedAudit" },
  dryRunForWrites: { i18nKey: "factory.checks.dryRunForWrites" },
  dependencyAllowlist: { i18nKey: "factory.checks.dependencyAllowlist" },
  sastClean: { i18nKey: "factory.checks.sastClean" },
  secretScanClean: { i18nKey: "factory.checks.secretScanClean" },
};

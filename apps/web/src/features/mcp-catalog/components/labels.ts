import type { LifecycleStatus, RiskTier, ToolCategory } from "@agentlab/contracts/catalog";

interface Label {
  readonly i18nKey: string;
}

export const LIFECYCLE_LABELS: Readonly<Record<LifecycleStatus, Label>> = {
  draft: { i18nKey: "mcpCatalog.status.draft" },
  pr_open: { i18nKey: "mcpCatalog.status.pr_open" },
  testing: { i18nKey: "mcpCatalog.status.testing" },
  approved: { i18nKey: "mcpCatalog.status.approved" },
  production: { i18nKey: "mcpCatalog.status.production" },
  deprecated: { i18nKey: "mcpCatalog.status.deprecated" },
};

export const CATEGORY_LABELS: Readonly<Record<ToolCategory, Label>> = {
  core: { i18nKey: "mcpCatalog.category.core" },
  custom: { i18nKey: "mcpCatalog.category.custom" },
};

export const RISK_LABELS: Readonly<Record<RiskTier, Label>> = {
  read_only: { i18nKey: "mcpCatalog.risk.read_only" },
  write_reversible: { i18nKey: "mcpCatalog.risk.write_reversible" },
  write_high_risk: { i18nKey: "mcpCatalog.risk.write_high_risk" },
};

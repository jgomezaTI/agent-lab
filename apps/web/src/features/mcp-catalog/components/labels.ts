import type { LifecycleStatus, RiskTier, ToolCategory } from "@agentlab/contracts/catalog";
import type { KnowledgeComplianceCheck, KnowledgeServerStatus, KnowledgeSyncStatus } from "@agentlab/contracts/knowledge-mcp";
import type { Tone } from "../../../shared/components/status-badge";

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

export const KNOWLEDGE_STATUS_LABELS: Readonly<Record<KnowledgeServerStatus, Label>> = {
  compliant: { i18nKey: "mcpCatalog.compliance.slide10" },
  non_compliant: { i18nKey: "knowledgeMcp.status.nonCompliant" },
};

export const KNOWLEDGE_SYNC_LABELS: Readonly<Record<KnowledgeSyncStatus, Label>> = {
  ok: { i18nKey: "knowledgeMcp.sync.ok" },
  failed: { i18nKey: "knowledgeMcp.sync.failed" },
};

export const KNOWLEDGE_CHECK_LABELS: Readonly<Record<KnowledgeComplianceCheck, Label>> = {
  healthz_ok: { i18nKey: "knowledgeMcp.checks.healthz_ok" },
  client_id_match: { i18nKey: "knowledgeMcp.checks.client_id_match" },
  bearer_required: { i18nKey: "knowledgeMcp.checks.bearer_required" },
  tools_listed: { i18nKey: "knowledgeMcp.checks.tools_listed" },
  tool_names_valid: { i18nKey: "knowledgeMcp.checks.tool_names_valid" },
  limit_enforced: { i18nKey: "knowledgeMcp.checks.limit_enforced" },
  corpus_listed: { i18nKey: "knowledgeMcp.checks.corpus_listed" },
};

/** Tones approved in spec 019 D-5. */
export const LIFECYCLE_TONES: Readonly<Record<LifecycleStatus, Tone>> = { draft: "neutral", pr_open: "pending", testing: "pending", approved: "success", production: "merged", deprecated: "neutral" };

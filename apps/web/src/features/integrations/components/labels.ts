import type { DeliveryStatus, VaultBackend } from "@agentlab/contracts/integrations";
import type { ProposalMode } from "@agentlab/contracts/mcp-factory";

interface Label {
  readonly i18nKey: string;
}

export const DELIVERY_STATUS_LABELS: Readonly<Record<DeliveryStatus, Label>> = {
  accepted: { i18nKey: "integrations.status.accepted" },
  unmapped: { i18nKey: "integrations.status.unmapped" },
  completed: { i18nKey: "integrations.status.completed" },
  failed: { i18nKey: "integrations.status.failed" },
};

export const BACKEND_LABELS: Readonly<Record<VaultBackend, Label>> = {
  local_dev_encrypted: { i18nKey: "integrations.vault.backends.local_dev_encrypted" },
  aws_ssm: { i18nKey: "integrations.vault.backends.aws_ssm" },
  aws_secrets_manager: { i18nKey: "integrations.vault.backends.aws_secrets_manager" },
};

export const MODE_LABELS: Readonly<Record<ProposalMode, Label>> = {
  mcp_custom_tool: { i18nKey: "factory.mode.mcpTool" },
  product_repo_change: { i18nKey: "factory.mode.productChange" },
};

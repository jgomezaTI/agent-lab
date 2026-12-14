import type { DeliveryStatus, VaultBackend, VaultStatusView } from "@agentlab/contracts/integrations";
import type { ProposalMode } from "@agentlab/contracts/mcp-factory";
import type { Tone } from "../../../shared/components/status-badge";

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

const AWS_SSM_ACTIVE: Label = { i18nKey: "integrations.aws.active" };
const AWS_SECRETS_MANAGER_ACTIVE: Label = { i18nKey: "integrations.aws.secretsManager" };
const LOCAL_VAULT: Label = { i18nKey: "integrations.aws.local" };

/** Status badge of the active secret backend: "AWS SSM activo (producción)" only for SSM in production. */
export function backendBadge(status: Pick<VaultStatusView, "backend" | "isProduction">): Label {
  if (status.backend === "aws_secrets_manager") return AWS_SECRETS_MANAGER_ACTIVE;
  if (status.backend === "local_dev_encrypted") return LOCAL_VAULT;
  return status.isProduction ? AWS_SSM_ACTIVE : BACKEND_LABELS.aws_ssm;
}

/** Tones approved in spec 019 D-5. */
export const DELIVERY_TONES: Readonly<Record<DeliveryStatus, Tone>> = { accepted: "pending", unmapped: "neutral", completed: "success", failed: "danger" };

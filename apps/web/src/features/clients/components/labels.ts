import type { RepoRole } from "@agentlab/contracts/clients";
import type { ScanStatus } from "@agentlab/contracts/scanner";

interface Label {
  readonly i18nKey: string;
}

export const ROLE_LABELS: Readonly<Record<RepoRole, Label>> = {
  mcp_server: { i18nKey: "repos.roles.mcp_server" },
  product_app: { i18nKey: "repos.roles.product_app" },
};

export const SCAN_LABELS: Readonly<Record<ScanStatus, Label>> = {
  succeeded: { i18nKey: "repos.scan.succeeded" },
  failed: { i18nKey: "repos.scan.failed" },
};

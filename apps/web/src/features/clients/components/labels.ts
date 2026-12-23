import type { RepoRole } from "@agentlab/contracts/clients";
import type { ScanDiagnosticCode } from "@agentlab/contracts/scanner";

interface Label {
  readonly i18nKey: string;
}

export const ROLE_LABELS: Readonly<Record<RepoRole, Label>> = {
  mcp_server: { i18nKey: "repos.roles.mcp_server" },
  product_app: { i18nKey: "repos.roles.product_app" },
};

export const SCAN_ERROR_LABELS: Readonly<Record<ScanDiagnosticCode, Label>> = {
  repo_auth_required: { i18nKey: "scan.error.repo_auth_required" },
  git_auth_failed: { i18nKey: "scan.error.git_auth_failed" },
  repository_not_found: { i18nKey: "scan.error.repository_not_found" },
  branch_not_found: { i18nKey: "scan.error.branch_not_found" },
  git_host_unreachable: { i18nKey: "scan.error.git_host_unreachable" },
  clone_timeout: { i18nKey: "scan.error.clone_timeout" },
  git_host_not_allowed: { i18nKey: "scan.error.git_host_not_allowed" },
  secret_unavailable: { i18nKey: "scan.error.secret_unavailable" },
  secret_host_mismatch: { i18nKey: "scan.error.secret_host_mismatch" },
  clone_failed: { i18nKey: "scan.error.clone_failed" },
  file_limit_exceeded: { i18nKey: "scan.error.file_limit_exceeded" },
  byte_limit_exceeded: { i18nKey: "scan.error.byte_limit_exceeded" },
};

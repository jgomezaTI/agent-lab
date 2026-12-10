export type RoleName =
  | "end_user"
  | "customer_admin"
  | "operator"
  | "approver"
  | "auditor"
  | "platform_admin";

export interface WebSessionContext {
  actor_id: string;
  email: string;
  roles: RoleName[];
  tenant_ids: string[];
  product_ids: string[];
  csrf_token: string;
  auth_method: "oidc_jwt" | "signed_cookie" | "widget_proxy";
  expires_at: string;
}

export interface ConnectorStatus {
  connector: string;
  status: string;
  detail: string;
  checked_at?: string;
}

export interface ProductRecord {
  tenant_id: string;
  product_id: string;
  display_name: string;
  description: string;
  status: string;
  version_token: string;
  created_at: string;
  updated_at: string;
}

export interface RepositoryRecord {
  repo_id: string;
  tenant_id: string;
  product_id: string;
  repo_url: string;
  production_branch: string;
  testing_branch: string;
  allowed_paths: string[];
  forbidden_paths: string[];
  vault_token_ref: string;
  languages: string[];
  verification_profile: string;
  dev_server_base_url: string | null;
  dev_git_pull_path: string;
  dev_git_pull_mode: "auto_http" | "manual_assisted";
  frontend_review_config?: {
    enabled: boolean;
    review_routes: string[];
  } | null;
  status: string;
  version_token: string;
  updated_at: string;
}

export interface VaultSecretMetadata {
  secret_ref: string;
  tenant_id: string;
  product_id: string;
  provider: "github" | "moodle" | "litellm" | "dev_server" | "slack" | "siem" | "generic";
  configured: boolean;
  version: number;
  value_digest: string;
  status: string;
  last_rotated_by: string;
  last_rotated_at: string;
  last_health_check: {
    ok: boolean;
    detail: string;
    checked_at: string;
  } | null;
}

export interface ManualRecord {
  tenant_id: string;
  document_id: string;
  product_id: string;
  product_version: string;
  locale: string;
  title: string;
  classification: string;
  source_format: string;
  status: string;
  updated_at: string;
}

export interface McpServerRecord {
  tenant_id: string;
  server_id: string;
  product_id: string;
  display_name: string;
  transport_url: string;
  rate_limit_rpm: number;
  enabled: boolean;
  kill_switch_active: boolean;
  kill_switch_reason: string;
  version_token: string;
  updated_at: string;
}

export interface CodeChangeRevision {
  revision_id: string;
  request_id: string;
  revision_number: number;
  feature_branch: string;
  unified_diff: string;
  changed_files: string[];
  total_cost_usd: number;
  status: string;
  created_at: string;
}

export interface DevServerDeployment {
  deployment_id: string;
  dev_server_base_url: string;
  git_pull_url: string;
  feature_branch: string;
  mode: string;
  status: string;
  redacted_details: string;
  executed_at: string;
}

export interface FrontReviewArtifact {
  route: string;
  viewport: string;
  artifact_path: string;
  sha256: string;
}

export interface FrontReviewReport {
  front_review_id: string;
  status: string;
  vision_mode: string;
  matched_frontend_files: string[];
  routes_checked: string[];
  console_errors: string[];
  failed_network_requests: string[];
  layout_findings: string[];
  screenshot_artifacts: FrontReviewArtifact[];
  summary: string;
  cost_usd: number;
  executed_at: string;
}

export interface PullRequestRecord {
  pr_record_id: string;
  request_id: string;
  source_branch: string;
  target_branch: string;
  pr_number: number;
  pr_url: string;
  head_sha: string;
  status: string;
  ci_status: string;
  updated_at: string;
}

export interface EnrichedChangeItem {
  change_request: {
    request_id: string;
    tenant_id: string;
    product_id: string;
    repo_id: string;
    requested_by: string;
    summary: string;
    description: string;
    status: string;
    suggested_feature_branch: string;
    updated_at: string;
  };
  revisions: CodeChangeRevision[];
  latest_deployment: DevServerDeployment | null;
  latest_verification: {
    verification_id: string;
    status: string;
    executed_at: string;
  } | null;
  latest_front_review: FrontReviewReport | null;
  pull_requests: PullRequestRecord[];
}

export interface StructuredAuditRecord {
  event_id: string;
  timestamp: string;
  trace_id: string;
  actor_id: string;
  role: string;
  tenant_id: string;
  product_id: string;
  action: string;
  resource_type: string;
  resource_id: string;
  outcome: string;
  before_digest: string | null;
  after_digest: string | null;
  redacted_metadata: Record<string, unknown>;
}

export interface WebChatCitation {
  document_id: string;
  version: string;
  section: string;
  excerpt: string;
}

export interface PendingConfirmation {
  confirmation_token: string;
  action_summary: string;
  target_entity: string;
}

export interface WebChatResponse {
  answer: string;
  status: "answered" | "insufficient_evidence" | "change_request_queued" | "confirmation_required" | "denied";
  citations: WebChatCitation[];
  change_request_id: string | null;
  pending_confirmation: PendingConfirmation | null;
  trace_id: string;
  estimated_cost_usd: number;
  latency_ms: number;
}

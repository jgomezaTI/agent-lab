import type {
  ConnectorStatus,
  EnrichedChangeItem,
  ManualRecord,
  McpServerRecord,
  ProductRecord,
  RepositoryRecord,
  RoleName,
  StructuredAuditRecord,
  VaultSecretMetadata,
  WebChatResponse,
  WebSessionContext,
} from "../types/api";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Keep CSRF token strictly in memory — NEVER in browser storage
let inMemoryCsrfToken = "";
let onUnauthorizedHandler: (() => void) | null = null;

export function setCsrfToken(token: string): void {
  inMemoryCsrfToken = token;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(init.body ? { "Content-Type": "application/json" } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && inMemoryCsrfToken) {
    headers["X-CSRF-Token"] = inMemoryCsrfToken;
  }

  const res = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: "include",
  });

  if (res.status === 401 && path !== "/api/v1/auth/login") {
    inMemoryCsrfToken = "";
    onUnauthorizedHandler?.();
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { detail?: string };
      if (payload.detail) detail = payload.detail;
    } catch {
      // keep status text
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

export const api = {
  login: async (email: string, password: string): Promise<WebSessionContext> => {
    const sess = await apiFetch<WebSessionContext>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    setCsrfToken(sess.csrf_token);
    return sess;
  },
  logout: async (): Promise<void> => {
    await apiFetch("/api/v1/auth/logout", { method: "POST", body: "{}" });
    setCsrfToken("");
  },
  me: async (): Promise<WebSessionContext> => {
    const sess = await apiFetch<WebSessionContext>("/api/v1/auth/me");
    setCsrfToken(sess.csrf_token);
    return sess;
  },
  connectorsHealth: () =>
    apiFetch<{
      overall_status: string;
      adapter_mode?: "live" | "offline_deterministic";
      connectors: ConnectorStatus[];
      trace_id: string;
    }>("/api/v1/connectors/health"),

  listProducts: () => apiFetch<{ items: ProductRecord[] }>("/api/v1/products"),
  createProduct: (payload: {
    tenant_id: string;
    product_id: string;
    display_name: string;
    description: string;
  }) => apiFetch("/api/v1/products", { method: "POST", body: JSON.stringify(payload) }),

  listRepositories: () => apiFetch<{ items: RepositoryRecord[] }>("/api/v1/repositories"),
  createRepository: (payload: Record<string, unknown>) =>
    apiFetch("/api/v1/repositories", { method: "POST", body: JSON.stringify(payload) }),
  updateRepository: (repoId: string, payload: Record<string, unknown>) =>
    apiFetch(`/api/v1/repositories/${encodeURIComponent(repoId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  scanRepository: (repoId: string, tenant_id: string, product_id: string) =>
    apiFetch<{
      ok: boolean;
      detail?: string;
      base_commit_sha?: string;
      scanned_file_count?: number;
    }>(
      `/api/v1/repositories/${encodeURIComponent(repoId)}/scan`,
      { method: "POST", body: JSON.stringify({ tenant_id, product_id }) },
    ),

  listVaultSecrets: () => apiFetch<{ items: VaultSecretMetadata[] }>("/api/v1/vault/secrets"),
  writeVaultSecret: (payload: {
    tenant_id: string;
    product_id: string;
    secret_ref: string;
    provider: VaultSecretMetadata["provider"];
    secret_value: string;
  }) => apiFetch("/api/v1/vault/secrets", { method: "POST", body: JSON.stringify(payload) }),
  rotateVaultSecret: (payload: {
    tenant_id: string;
    product_id: string;
    secret_ref: string;
    provider: VaultSecretMetadata["provider"];
    secret_value: string;
  }) => apiFetch("/api/v1/vault/secrets/rotate", { method: "PUT", body: JSON.stringify(payload) }),
  revokeVaultSecret: (tenant_id: string, secret_ref: string) =>
    apiFetch("/api/v1/vault/secrets/revoke", {
      method: "POST",
      body: JSON.stringify({ tenant_id, secret_ref }),
    }),
  testVaultConnection: (tenant_id: string, secret_ref: string) =>
    apiFetch<{ health: { ok: boolean; detail: string } }>("/api/v1/vault/secrets/test-connection", {
      method: "POST",
      body: JSON.stringify({ tenant_id, secret_ref }),
    }),

  listManuals: () => apiFetch<{ items: ManualRecord[] }>("/api/v1/manuals"),
  uploadManual: (payload: {
    tenant_id: string;
    product_id: string;
    title: string;
    content: string;
    format: "markdown" | "text" | "latex";
    version: string;
    classification?: string;
  }) => apiFetch("/api/v1/manuals", { method: "POST", body: JSON.stringify(payload) }),
  remediateManual: (documentId: string, tenant_id: string, reason: string, sanitized_content: string) =>
    apiFetch(`/api/v1/manuals/${encodeURIComponent(documentId)}/remediate`, {
      method: "POST",
      body: JSON.stringify({ tenant_id, reason, sanitized_content }),
    }),
  retireManual: (documentId: string, tenant_id: string, reason: string) =>
    apiFetch(`/api/v1/manuals/${encodeURIComponent(documentId)}/retire`, {
      method: "POST",
      body: JSON.stringify({ tenant_id, reason }),
    }),

  listMcpServers: () => apiFetch<{ items: McpServerRecord[] }>("/api/v1/mcp/servers"),
  createMcpServer: (payload: {
    tenant_id: string;
    product_id: string;
    server_id: string;
    display_name: string;
    transport_url: string;
    rate_limit_rpm: number;
  }) => apiFetch("/api/v1/mcp/servers", { method: "POST", body: JSON.stringify(payload) }),
  updateMcpServer: (
    serverId: string,
    payload: {
      tenant_id: string;
      expected_version_token: string;
      enabled?: boolean;
      rate_limit_rpm?: number;
    },
  ) =>
    apiFetch(`/api/v1/mcp/servers/${encodeURIComponent(serverId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  toggleMcpKillSwitch: (
    serverId: string,
    payload: { tenant_id: string; enabled: boolean; expected_version_token: string; reason: string },
  ) =>
    apiFetch(`/api/v1/mcp/servers/${encodeURIComponent(serverId)}/kill-switch`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listChanges: () => apiFetch<{ items: EnrichedChangeItem[] }>("/api/v1/changes"),
  createChange: (payload: {
    tenant_id: string;
    product_id: string;
    repo_id?: string;
    message: string;
  }) => apiFetch("/api/v1/changes", { method: "POST", body: JSON.stringify(payload) }),
  runChange: (requestId: string, tenant_id: string) =>
    apiFetch(`/api/v1/changes/${encodeURIComponent(requestId)}/run`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  deployChangeDev: (requestId: string, tenant_id: string) =>
    apiFetch(`/api/v1/changes/${encodeURIComponent(requestId)}/dev-deploy`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  confirmManualDevDeploy: (requestId: string, deploymentId: string, tenant_id: string) =>
    apiFetch(
      `/api/v1/changes/${encodeURIComponent(requestId)}/dev-deploy/${encodeURIComponent(deploymentId)}/confirm`,
      { method: "POST", body: JSON.stringify({ tenant_id }) },
    ),
  verifyChangeDev: (requestId: string, tenant_id: string) =>
    apiFetch(`/api/v1/changes/${encodeURIComponent(requestId)}/dev-verify`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  runFrontReview: (requestId: string, tenant_id: string) =>
    apiFetch(`/api/v1/changes/${encodeURIComponent(requestId)}/front-review`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  openTestingPr: (requestId: string, tenant_id: string) =>
    apiFetch(`/api/v1/changes/${encodeURIComponent(requestId)}/open-pr`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  mergeTestingPr: (prRecordId: string, tenant_id: string) =>
    apiFetch(`/api/v1/pull-requests/${encodeURIComponent(prRecordId)}/merge-testing`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  openPromotionPr: (prRecordId: string, tenant_id: string) =>
    apiFetch(`/api/v1/pull-requests/${encodeURIComponent(prRecordId)}/open-promotion`, {
      method: "POST",
      body: JSON.stringify({ tenant_id }),
    }),
  promotePullRequest: (
    prRecordId: string,
    payload: { tenant_id: string; expected_head_sha: string; rationale: string },
  ) =>
    apiFetch(`/api/v1/pull-requests/${encodeURIComponent(prRecordId)}/promote`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  rejectPullRequest: (prRecordId: string, payload: { tenant_id: string; rationale: string }) =>
    apiFetch(`/api/v1/pull-requests/${encodeURIComponent(prRecordId)}/reject`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  rollbackPullRequest: (prRecordId: string, payload: { tenant_id: string; rationale: string }) =>
    apiFetch(`/api/v1/pull-requests/${encodeURIComponent(prRecordId)}/rollback`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listAuditEvents: (params: Record<string, string>) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v.trim().length > 0),
    ).toString();
    return apiFetch<{ items: StructuredAuditRecord[]; count: number }>(
      `/api/v1/audit/events${qs ? `?${qs}` : ""}`,
    );
  },

  chatTurn: (payload: {
    tenant_id?: string;
    product_id: string;
    message: string;
    channel?: "web_playground" | "masclientadmin_widget";
    simulated_role?: RoleName;
    confirmation_token?: string;
  }) =>
    apiFetch<WebChatResponse>("/api/v1/chat", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

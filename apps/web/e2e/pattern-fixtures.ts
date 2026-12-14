import type { Page } from "@playwright/test";
import { CUSTOMER_ID, STAMP } from "./api-mock.ts";

/** Shared rows for the 019 pattern specs (tables, status, states, forms) and the feature specs. */
export const SECRETS = "/api/v1/secrets";
export const SECRET_NAME = "enaex-github";
export const SECRET = {
  id: "44444444-4444-4444-8444-444444444444",
  customerId: CUSTOMER_ID,
  name: SECRET_NAME,
  providerType: "github_pat",
  secretKeyPath: "local/enaex/enaex-github",
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: STAMP,
};

export const CONNECTION_ID = "c0000000-0000-4000-8000-000000000001";
export const CONNECTION = {
  id: CONNECTION_ID,
  customerId: CUSTOMER_ID,
  siteUrl: "https://enaex.atlassian.net",
  apiCredentialRefId: "55555555-5555-4555-8555-555555555555",
  webhookSecretRefId: "66666666-6666-4666-8666-666666666666",
  webhookPath: "/api/v1/integrations/jira/webhook/" + CONNECTION_ID,
  createdAt: STAMP,
};
export const RULE = {
  id: "r0000000-0000-4000-8000-000000000001",
  customerId: CUSTOMER_ID,
  jiraProjectKey: "LMS",
  triggerLabel: "agentlab",
  productId: "22222222-2222-4222-8222-222222222222",
  repositoryId: "33333333-3333-4333-8333-333333333333",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
  createdAt: STAMP,
};

export const REPO_ID = "33333333-3333-4333-8333-333333333333";
export const REPOSITORY = {
  id: REPO_ID,
  customerId: CUSTOMER_ID,
  productId: "22222222-2222-4222-8222-222222222222",
  repoRole: "mcp_server",
  gitUrl: "https://github.com/MAS-Consultores/enaex-mcp.git",
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: ["secrets"],
  secretRefId: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: STAMP,
  deletedAt: null,
};

/** Session without any create, rotate, revoke or configure ability. */
export const VIEWER = { sub: "u3", isGlobal: false, customerIds: [], permissions: ["clients:ver", "secretos:ver", "integraciones:ver", "mcp_factory:ver", "auditoria:ver", "herramientas_mcp:ver", "servidores_mcp:ver"] };

export function problemBody(status: number): Record<string, unknown> {
  const titles: Readonly<Record<number, string>> = { 403: "Forbidden", 409: "Conflict" };
  return { type: "about:blank", title: titles[status] ?? "Internal Server Error", status, instance: "/", correlationId: "e2e-corr" };
}

/** "METHOD /path?query" of every request under a prefix, to assert what the SPA sent. */
export function apiCalls(page: Page, prefix: string): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(prefix)) calls.push(request.method() + " " + url.pathname + url.search);
  });
  return calls;
}

import type { Page } from "@playwright/test";
import { list, type MockRoute } from "./api-mock.ts";

/** Empty lists for every page so the shell renders deterministically (spec 018 e2e). */
export const EMPTY_PAGES: readonly MockRoute[] = [
  "/api/v1/clients",
  "/api/v1/products",
  "/api/v1/repositories",
  "/api/v1/secrets",
  "/api/v1/mcp-tools",
  "/api/v1/knowledge-mcp-servers",
  "/api/v1/change-proposals",
  "/api/v1/integrations/jira/connections",
  "/api/v1/integrations/jira/routing-rules",
  "/api/v1/integrations/jira/deliveries",
  "/api/v1/audit-logs",
].map((path) => ({ path, body: list([]) }));

export const VAULT_STATUS: MockRoute = { path: "/api/v1/integrations/vault-status", body: { backend: "aws_ssm", environment: "dev", isProduction: false } };

export const ROUTES = [
  { path: "/", title: "Inicio" },
  { path: "/clients", title: "Clientes y Repositorios" },
  { path: "/vault", title: "Bóveda de Secretos" },
  { path: "/integrations", title: "Integraciones" },
  { path: "/mcp-tools", title: "Herramientas MCP" },
  { path: "/mcp-factory", title: null },
  { path: "/approvals", title: null },
  { path: "/activity", title: "Actividad" },
] as const;

export async function setThemeCookie(page: Page, theme: "light" | "dark" | "system" | "broken"): Promise<void> {
  const value = theme === "broken" ? "%7Bbroken" : encodeURIComponent(JSON.stringify({ theme }));
  await page.context().addCookies([{ name: "agentlab_ui", value, domain: "127.0.0.1", path: "/" }]);
}

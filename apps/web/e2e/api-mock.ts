import type { Page, Route } from "@playwright/test";

/** Deterministic API double for the SPA: no backend state, no network beyond the preview server. */
export interface MockRoute {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly path: string;
  readonly status?: number;
  readonly body: unknown;
}

export const ADMIN = { sub: "u1", isGlobal: true, customerIds: [], permissions: [] } as const;
export const CUSTOMER_ID = "11111111-1111-4111-8111-111111111111";
export const STAMP = "2026-12-10T15:00:00.000Z";

export function list(items: readonly unknown[]): { items: readonly unknown[]; page: number; pageSize: number; total: number } {
  return { items, page: 1, pageSize: 20, total: items.length };
}

export const DEFAULT_CUSTOMER_MCP = {
  mcpGithubOwner: null,
  mcpTemplateRepo: null,
  mcpProductionBranch: "master",
  mcpIntegrationBranch: "testing",
  mcpSecretRefId: null,
  hasMcpSecretRef: false,
} as const;

export const DEFAULT_PRODUCT_PAIR = {
  customerSlug: "enaex",
  customerDisplayName: "Enaex",
  productRepo: { isConnected: false, repository: null },
  mcpRepo: { isConnected: false, repository: null },
} as const;

export const CUSTOMERS: MockRoute = {
  path: "/api/v1/clients",
  body: list([{ id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }]),
};

export async function mockApi(page: Page, routes: readonly MockRoute[]): Promise<void> {
  // Routes of the test come first so they can override the default ADMIN session.
  const all: readonly MockRoute[] = [...routes, { path: "/api/v1/auth/me", body: ADMIN }];
  await page.route("**/api/v1/**", async (route: Route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const match = all.find((item) => (item.method ?? "GET") === request.method() && pathname.startsWith(item.path));
    await route.fulfill({
      status: match?.status ?? (match ? 200 : 404),
      contentType: "application/json",
      body: JSON.stringify(match?.body ?? { type: "about:blank", title: "Not Found", status: 404, instance: pathname, correlationId: "e2e" }),
    });
  });
}

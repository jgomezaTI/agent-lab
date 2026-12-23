import type { SessionView } from "@agentlab/contracts/auth";
import { QueryClient } from "@tanstack/query-core";
import { QueryClientProvider } from "@tanstack/react-query";
import { activitySearchQuery } from "@agentlab/contracts/audit";
import { toolSearchQuery } from "@agentlab/contracts/catalog";
import { clientsSearchQuery } from "@agentlab/contracts/clients";
import { integrationsSearchQuery } from "@agentlab/contracts/integrations";
import { proposalSearchQuery } from "@agentlab/contracts/mcp-factory";
import { vaultSearchQuery } from "@agentlab/contracts/vault";
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { render, type RenderResult } from "@testing-library/react";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { abilityFor, AbilityProvider } from "../../features/auth/index";
import "../../i18n";

const ADMIN_SESSION: SessionView = { sub: "u1", isGlobal: true, customerIds: [], permissions: [] };
export const VIEWER_SESSION: SessionView = { sub: "u2", isGlobal: false, customerIds: ["c1"], permissions: ["clients:ver"] };

export interface StubRoute {
  readonly method?: string;
  readonly path: string;
  readonly status?: number;
  readonly body: unknown;
}

export interface FetchCall {
  readonly method: string;
  readonly path: string;
  readonly body: string;
}

/** Deterministic API double: first route whose method and path prefix match answers; calls are recorded. */
export function stubApi(routes: readonly StubRoute[]): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      calls.push({ method, path, body: typeof init.body === "string" ? init.body : "" });
      const route = routes.find((item) => (item.method ?? "GET") === method && path.startsWith(item.path));
      const status = route?.status ?? (route ? 200 : 404);
      const payload = JSON.stringify(route?.body ?? { type: "about:blank", title: "Not Found", status: 404, instance: path, correlationId: "c" });
      return Promise.resolve(new Response(payload, { status, headers: { "content-type": "application/json" } }));
    }),
  );
  return calls;
}

export function page<T>(items: readonly T[]): { items: readonly T[]; page: number; pageSize: number; total: number } {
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

const ANONYMOUS: SessionView = { sub: "", isGlobal: false, customerIds: [], permissions: [] };

/** In-memory router whose routes mirror the real paths and their contract `validateSearch`. */
function testRouter(ui: ReactElement, initialPath: string): ReturnType<typeof createRouter> {
  const rootRoute = createRootRoute();
  const component = (): ReactElement => ui;
  const routeTree = rootRoute.addChildren([
    createRoute({ getParentRoute: () => rootRoute, path: "/", component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/mcp-tools", validateSearch: toolSearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/activity", validateSearch: activitySearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/clients", validateSearch: clientsSearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/vault", validateSearch: vaultSearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/mcp-factory", validateSearch: proposalSearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/approvals", validateSearch: proposalSearchQuery, component }),
    createRoute({ getParentRoute: () => rootRoute, path: "/integrations", validateSearch: integrationsSearchQuery, component }),
  ]);
  return createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [initialPath] }) });
}

export function renderWithSession(ui: ReactElement, session: SessionView | null = ADMIN_SESSION, initialPath = "/"): RenderResult {
  // retryDelay 0: hooks that set their own retry (useProposal on 5xx) retry at once instead of waiting seconds.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  // Same key as useSession: components that read the signed-in user get it without a request.
  if (session !== null) client.setQueryData(["session"], session);
  return render(
    <QueryClientProvider client={client}>
      <AbilityProvider value={abilityFor(session ?? ANONYMOUS)}>
        <RouterProvider router={testRouter(ui, initialPath)} />
      </AbilityProvider>
    </QueryClientProvider>,
  );
}

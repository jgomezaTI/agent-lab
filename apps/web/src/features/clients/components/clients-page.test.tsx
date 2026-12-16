// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { ClientsPage } from "./clients-page";

const CLIENTS_ROUTE = "/clients";
const REPOS_PATH = "/api/v1/repositories";
const CREATED_AT = "2026-12-10T00:00:00Z";
const MASTER = "master";
const GIT_URL = "https://github.com/MAS-Consultores/enaex-mcp.git";
const C1 = "11111111-1111-4111-8111-111111111111";
const repository = {
  id: "33333333-3333-4333-8333-333333333333",
  customerId: C1,
  productId: "22222222-2222-4222-8222-222222222222",
  repoRole: "mcp_server",
  gitUrl: GIT_URL,
  productionBranch: MASTER,
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: ["secrets"],
  secretRefId: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: CREATED_AT,
  deletedAt: null,
};
const snapshot = {
  id: "s1",
  customerId: C1,
  repositoryId: repository.id,
  commitSha: "c".repeat(40),
  branch: MASTER,
  scannedFileCount: 12,
  discoveredEndpoints: [{ kind: "nestjs", method: "GET", path: "/", file: "a.ts", line: 1 }],
  discoveredToolsCount: 2,
  status: "succeeded",
  diagnostics: { code: null, skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 0, skippedLarge: 0 },
  createdAt: CREATED_AT,
};
const routes: readonly StubRoute[] = [
  { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", createdAt: CREATED_AT, deletedAt: null }]) },
  { path: REPOS_PATH, body: page([repository]) },
  { method: "POST", path: `/api/v1/repositories/${repository.id}/scans`, status: 201, body: snapshot },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-02 clients and repositories page", () => {
  it("AC-02 lists clients and repositories and runs a static scan", async () => {
    const calls = stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    expect(await screen.findByText(GIT_URL)).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Enaex" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "enaex" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Escanear" }));
    expect(await screen.findByText("Escaneo completo: 12 archivos, 1 endpoints y 2 herramientas MCP.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.path.endsWith("/scans"))).toBe(true);
  });

  it("021 review N4 the empty client list does not repeat its title in the description", async () => {
    stubApi([{ path: "/api/v1/clients", body: page([]) }, { path: REPOS_PATH, body: page([]) }]);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    expect(await screen.findByText("Aún no hay clientes")).toBeTruthy();
    expect(screen.getByText("Crea el primero para empezar.").textContent).toBe("Crea el primero para empezar.");
  });

  it("N5 the repositories page comes from the URL and paging updates it", async () => {
    const calls = stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, "/clients?page=2");
    await waitFor(() => {
      expect(calls.some((call) => call.path.startsWith(REPOS_PATH) && call.path.includes("page=2"))).toBe(true);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Anterior" }));
    await waitFor(() => {
      expect(calls.some((call) => call.path.startsWith(REPOS_PATH) && call.path.includes("page=1"))).toBe(true);
    });
  });

  it("AC-03 hides write actions without the permission (the API still enforces CASL)", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, VIEWER_SESSION, CLIENTS_ROUTE);
    expect(await screen.findByText(GIT_URL)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Escanear" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Registrar repositorio" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Crear cliente" })).toBeNull();
  });
});

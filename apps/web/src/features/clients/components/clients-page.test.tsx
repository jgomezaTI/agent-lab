// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectCleanClose, expectDirtyCloseAsks, expectFocusOn, expectTypeEraseClean, openFormDialog, typeInto } from "../../../shared/testing/form-dialog-cases";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { ToastHost } from "../../../shared/components/toast";
import { ClientsPage } from "./clients-page";

const CLIENTS_ROUTE = "/clients";
const P_UUID = "22222222-2222-4222-8222-222222222222";
const STACK_MOODLE = "moodle5-portal";
const NEW_REPO_TITLE = "Nuevo repositorio";
const OWNER_MAS = "MAS-Consultores";
const REPOS_PATH = "/api/v1/repositories";
const CLIENTS_PATH = "/api/v1/clients";
const PRODUCTS_PATH = "/api/v1/products";
const MCP_OWNER = OWNER_MAS;
const CREATED_AT = "2026-12-10T00:00:00Z";
const MASTER = "master";
const GIT_URL = "https://github.com/MAS-Consultores/enaex-mcp.git";
const C1 = "11111111-1111-4111-8111-111111111111";
const repository = {
  id: "33333333-3333-4333-8333-333333333333",
  customerId: C1,
  productId: P_UUID,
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
  { path: CLIENTS_PATH, body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: CREATED_AT, deletedAt: null }]) },
  { path: PRODUCTS_PATH, body: page([]) },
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
    renderWithSession(<ToastHost><ClientsPage /></ToastHost>, undefined, CLIENTS_ROUTE);
    expect(await screen.findByText(GIT_URL)).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Enaex" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "enaex" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: `Escanear ${GIT_URL}` }));
    expect(await screen.findByText("Escaneo completo: 12 archivos, 1 endpoints y 2 herramientas MCP.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST" && call.path.endsWith("/scans"))).toBe(true);
  });

  it("021 review N4 the empty client list does not repeat its title in the description", async () => {
    stubApi([{ path: CLIENTS_PATH, body: page([]) }, { path: PRODUCTS_PATH, body: page([]) }, { path: REPOS_PATH, body: page([]) }]);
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
    expect(screen.queryByRole("button", { name: NEW_CLIENT })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

const NEW_CLIENT = "Nuevo cliente";
const SLUG = "Identificador";
const customerRoutes: readonly StubRoute[] = [
  { method: "POST", path: CLIENTS_PATH, status: 201, body: { id: "c2", slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: CREATED_AT, deletedAt: null } },
  ...routes,
];

describe("022 F1 Nuevo cliente in a modal", () => {
  it("022 AC-01 AC-12 opens a modal named Nuevo cliente from a trigger with aria-haspopup, focus on the first field", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    expect((await screen.findByRole("button", { name: NEW_CLIENT })).getAttribute("aria-haspopup")).toBe("dialog");
    await expectFocusOn(await openFormDialog(NEW_CLIENT, NEW_CLIENT), SLUG);
  });

  it("022 AC-16 a save sends one request, closes the dialog and returns focus to the trigger", async () => {
    const calls = stubApi(customerRoutes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    const dialog = await openFormDialog(NEW_CLIENT, NEW_CLIENT);
    await typeInto(dialog, SLUG, "habitat");
    await typeInto(dialog, "Nombre", "Habitat");
    fireEvent.click(screen.getByRole("button", { name: "Crear cliente" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(calls.filter((call) => call.method === "POST" && call.path === CLIENTS_PATH)).toHaveLength(1);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: NEW_CLIENT })); });
  });

  it("022 AC-06 a clean close and a type-then-erase close do not ask; a dirty close asks (AC-07)", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    await expectCleanClose(await openFormDialog(NEW_CLIENT, NEW_CLIENT));
    await expectTypeEraseClean(await openFormDialog(NEW_CLIENT, NEW_CLIENT), SLUG);
    await expectDirtyCloseAsks(await openFormDialog(NEW_CLIENT, NEW_CLIENT), SLUG);
  });
});

const C2 = "44444444-4444-4444-8444-444444444444";
const NEW_PRODUCT = "Nuevo producto";
const twoCustomers: readonly StubRoute[] = [
  { path: CLIENTS_PATH, body: page([
    { id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: CREATED_AT, deletedAt: null },
    { id: C2, slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: CREATED_AT, deletedAt: null },
  ]) },
  { method: "POST", path: PRODUCTS_PATH, status: 201, body: { id: "p9", customerId: C2, slug: "lms", displayName: "LMS", stackType: STACK_MOODLE, ...DEFAULT_PRODUCT_PAIR, createdAt: CREATED_AT, deletedAt: null } },
  { path: PRODUCTS_PATH, body: page([]) },
  { path: REPOS_PATH, body: page([]) },
];

async function openProductFor(name: string): Promise<HTMLElement> {
  const trigger = await screen.findByRole("button", { name: `${NEW_PRODUCT} ${name}` });
  fireEvent.click(trigger);
  return screen.findByRole("dialog", { name: NEW_PRODUCT });
}

describe("022 F2 Nuevo producto from the row menu", () => {
  it("022 AC-17 D-5 the row's customer is preselected, focus starts on Identificador and the form opens clean", async () => {
    stubApi(twoCustomers);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    const dialog = await openProductFor("Habitat");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Cliente").value).toBe(C2);
    await expectFocusOn(dialog, SLUG);
    await expectCleanClose(dialog);
  });

  it("022 AC-17 another row preselects its own customer", async () => {
    stubApi(twoCustomers);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    await expectCleanClose(await openProductFor("Habitat"));
    const dialog = await openProductFor("Enaex");
    expect(within(dialog).getByLabelText<HTMLSelectElement>("Cliente").value).toBe(C1);
  });

  it("022 AC-17 a save closes the dialog and returns focus to that row's Acciones button", async () => {
    const calls = stubApi(twoCustomers);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    const dialog = await openProductFor("Habitat");
    await typeInto(dialog, SLUG, "lms");
    await typeInto(dialog, "Nombre", "LMS");
    fireEvent.click(within(dialog).getByRole("button", { name: "Crear producto" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(calls.filter((call) => call.method === "POST" && call.path === PRODUCTS_PATH)).toHaveLength(1);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: `${NEW_PRODUCT} Habitat` })); });
  });
});

describe("022 F3 Nuevo repositorio", () => {
  const NEW_REPOSITORY = NEW_REPO_TITLE;
  const FORBIDDEN = "Rutas prohibidas (separadas por coma)";

  it("022 AC-12 opens a modal focused on Cliente; type then erase in the split paths field stays clean", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    const dialog = await openFormDialog(NEW_REPOSITORY, NEW_REPOSITORY);
    await expectFocusOn(dialog, "Cliente");
    await expectTypeEraseClean(dialog, FORBIDDEN);
  });

  it("022 AC-07 a typed Git URL makes Escape ask before discarding", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    await expectDirtyCloseAsks(await openFormDialog(NEW_REPOSITORY, NEW_REPOSITORY), "URL Git (https)");
  });

  it("022 AC-12 the header trigger is a dialog trigger without aria-expanded", async () => {
    stubApi(routes);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    const trigger = await screen.findByRole("button", { name: NEW_REPOSITORY });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.hasAttribute("aria-expanded")).toBe(false);
  });
});

describe("024 MCP config modal and ProductsSection prefill", () => {
  it("024 AC-02 AC-06 opens Configurar MCP from row menu and prefills Nuevo repositorio from ProductsSection", async () => {
    const productItem = {
      id: P_UUID,
      customerId: C1,
      slug: "lms",
      displayName: "LMS Enaex",
      stackType: STACK_MOODLE,
      ...DEFAULT_PRODUCT_PAIR,
      createdAt: CREATED_AT,
      deletedAt: null,
    };
    stubApi([
      { path: CLIENTS_PATH, body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, mcpGithubOwner: MCP_OWNER, createdAt: CREATED_AT, deletedAt: null }]) },
      { path: PRODUCTS_PATH, body: page([productItem]) },
      { path: "/api/v1/secrets", body: page([]) },
      { path: REPOS_PATH, body: page([]) },
    ]);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);
    expect(await screen.findByText(MCP_OWNER)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Configurar MCP Enaex" }));
    const mcpDialog = await screen.findByRole("dialog", { name: "Configuración MCP de Enaex" });
    expect(within(mcpDialog).getByLabelText<HTMLInputElement>("Organización o dueño en GitHub").value).toBe(MCP_OWNER);
    await expectCleanClose(mcpDialog);

    fireEvent.click(screen.getByRole("button", { name: "Conectar repo MCP LMS Enaex" }));
    const repoDialog = await screen.findByRole("dialog", { name: NEW_REPO_TITLE });
    expect(within(repoDialog).getByLabelText<HTMLSelectElement>("Cliente").value).toBe(C1);
    expect(within(repoDialog).getByLabelText<HTMLSelectElement>("Rol").value).toBe("mcp_server");
    await expectCleanClose(repoDialog);
  });

  it("025 AC-04 hands off conflict from Crear repo MCP en GitHub to Nuevo repositorio with gitUrl prefilled", async () => {
    const productItem = {
      id: P_UUID,
      customerId: C1,
      slug: "lms",
      displayName: "LMS Enaex",
      stackType: STACK_MOODLE,
      ...DEFAULT_PRODUCT_PAIR,
      createdAt: "2026-12-23T00:00:00Z",
      deletedAt: null,
    };
    const conflictUrl = "https://github.com/MAS-Consultores/mcp-habitat-lms.git";
    stubApi([
      { path: CLIENTS_PATH, body: page([{ id: C1, slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, mcpGithubOwner: OWNER_MAS, hasMcpSecretRef: true, createdAt: "2026-12-23T00:00:00Z", deletedAt: null }]) },
      { path: PRODUCTS_PATH, body: page([productItem]) },
      { path: REPOS_PATH, body: page([]) },
      { path: "/api/v1/secrets", body: page([]) },
      {
        method: "POST",
        path: `/api/v1/products/${productItem.id}/mcp-repository/provision`,
        status: 409,
        body: {
          type: "https://agentlab.grupomasconsultores.cl/problems/409",
          title: "Conflict",
          status: 409,
          instance: `/api/v1/products/${productItem.id}/mcp-repository/provision`,
          correlationId: "req-409",
          errors: [{ path: "repoName", code: "github_repo_already_exists", message: "mcpProvisioning.errors.repoExists" }],
          meta: { jobId: "j1", existingGitUrl: conflictUrl },
        },
      },
    ]);
    renderWithSession(<ClientsPage />, undefined, CLIENTS_ROUTE);

    const provisionTrigger = await screen.findByRole("button", { name: "Crear repo MCP en GitHub LMS Enaex" });
    fireEvent.click(provisionTrigger);
    const provisionDialog = await screen.findByRole("dialog", { name: "Crear repositorio MCP en GitHub" });
    fireEvent.click(within(provisionDialog).getByRole("button", { name: "Crear e inicializar repositorio" }));
    const connectBtn = await within(provisionDialog).findByRole("button", { name: "Conectar repositorio existente" });
    fireEvent.click(connectBtn);

    const repoDialog = await screen.findByRole("dialog", { name: NEW_REPO_TITLE });
    expect(within(repoDialog).getByLabelText<HTMLInputElement>("URL Git (https)").value).toBe(conflictUrl);
    expect(screen.queryByText("¿Descartar los cambios?")).toBeNull();
  });
});

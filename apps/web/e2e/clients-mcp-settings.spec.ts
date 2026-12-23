import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, list, mockApi, STAMP } from "./api-mock.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const SECRET_ID = "44444444-4444-4444-8444-444444444444";
const REPO_ID = "33333333-3333-4333-8333-333333333333";
const CLIENTS_API = "/api/v1/clients";
const PRODUCTS_API = "/api/v1/products";
const OWNER = "MAS-Consultores";

const CUSTOMER = {
  id: CUSTOMER_ID,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: OWNER,
  mcpTemplateRepo: "MAS-Consultores/mcp-starter",
  mcpProductionBranch: "main",
  mcpIntegrationBranch: "staging",
  mcpSecretRefId: SECRET_ID,
  hasMcpSecretRef: true,
  createdAt: STAMP,
  deletedAt: null,
};

const PRODUCT = {
  id: PRODUCT_ID,
  customerId: CUSTOMER_ID,
  slug: "sgdhabitat",
  displayName: "SGDHabitat",
  stackType: "cakephp2-mysql",
  ...DEFAULT_PRODUCT_PAIR,
  productRepo: {
    isConnected: true,
    repository: {
      id: REPO_ID,
      gitUrl: "https://github.com/MAS-Consultores/sgdhabitat.git",
      productionBranch: "master",
      integrationBranch: "testing",
    },
  },
  createdAt: STAMP,
  deletedAt: null,
};

const SECRET = {
  id: SECRET_ID,
  customerId: CUSTOMER_ID,
  name: "gh-enaex-pat",
  providerType: "github_pat",
  secretKeyPath: `/agentlab/dev/enaex/gh-enaex-pat/${SECRET_ID}`,
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: STAMP,
};

test(
  "024 AC-01 AC-02 AC-06 AC-07 AC-08 org MCP defaults, configure modal, product pair prefill, and repo registration",
  { tag: "@critical" },
  async ({ page }) => {
    const rest = EMPTY_PAGES.filter(
      (route) => route.path !== CLIENTS_API && route.path !== PRODUCTS_API && route.path !== "/api/v1/secrets",
    );
    await mockApi(page, [
      { method: "POST", path: CLIENTS_API, status: 201, body: CUSTOMER },
      { method: "PATCH", path: `${CLIENTS_API}/${CUSTOMER_ID}/mcp-config`, body: CUSTOMER },
      {
        method: "POST",
        path: "/api/v1/repositories",
        status: 201,
        body: {
          id: "33333333-3333-4333-8333-333333333334",
          customerId: CUSTOMER_ID,
          productId: PRODUCT_ID,
          repoRole: "mcp_server",
          gitUrl: "https://github.com/MAS-Consultores/sgdhabitat-mcp.git",
          productionBranch: "main",
          integrationBranch: "staging",
          allowedPaths: [],
          forbiddenPaths: [".env"],
          secretRefId: SECRET_ID,
          lastScannedCommitSha: null,
          lastScannedFileCount: null,
          createdAt: STAMP,
          deletedAt: null,
        },
      },
      { path: CLIENTS_API, body: list([CUSTOMER]) },
      { path: PRODUCTS_API, body: list([PRODUCT]) },
      { path: "/api/v1/secrets", body: list([SECRET]) },
      ...rest,
      VAULT_STATUS,
    ]);

    await page.goto("/clients");
    await expect(page.getByRole("heading", { level: 2, name: "Productos y pares de repositorios" })).toBeVisible();
    await expect(page.getByText(OWNER)).toBeVisible();
    await expect(page.getByText("SGDHabitat")).toBeVisible();

    // 1. Open Nuevo cliente modal with optional MCP fieldset
    await page.locator("main header").getByRole("button", { name: "Nuevo cliente" }).click();
    const createDialog = page.getByRole("dialog", { name: "Nuevo cliente" });
    await expect(createDialog.getByText("Configuración de repositorios MCP (opcional)")).toBeVisible();
    await createDialog.getByLabel("Identificador").fill("carozzi");
    await createDialog.getByLabel("Nombre").fill("Carozzi");
    await createDialog.getByLabel("Organización o dueño en GitHub").fill("carozzi-org");
    await createDialog.getByRole("button", { name: "Crear cliente" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 2. Open Configurar MCP from customer row actions
    await page.getByRole("button", { name: "Acciones para Enaex" }).click();
    await page.getByRole("menuitem", { name: "Configurar MCP" }).click();
    const mcpDialog = page.getByRole("dialog", { name: "Configuración MCP de Enaex" });
    await expect(mcpDialog.getByLabel("Organización o dueño en GitHub")).toHaveValue(OWNER);
    await mcpDialog.getByRole("button", { name: "Guardar configuración MCP" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // 3. Connect missing MCP repo from ProductsSection with org defaults prefilled
    await page.getByRole("button", { name: "Acciones para SGDHabitat" }).click();
    await page.getByRole("menuitem", { name: "Conectar repo MCP" }).click();
    const repoDialog = page.getByRole("dialog", { name: "Nuevo repositorio" });
    await expect(repoDialog.getByLabel("Rama de producción")).toHaveValue("main");
    await expect(repoDialog.getByLabel("Rama de integración")).toHaveValue("staging");
    await expect(repoDialog.getByLabel("URL Git (https)")).toBeFocused();
    await repoDialog.getByLabel("URL Git (https)").fill("https://github.com/MAS-Consultores/sgdhabitat-mcp.git");
    await repoDialog.getByLabel("Rutas prohibidas (separadas por coma)").fill(".env");
    await repoDialog.getByRole("button", { name: "Registrar repositorio" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  },
);

test("024 AC-09 hides Vault secret selector when user lacks secretos:ver", async ({ page }) => {
  const editorSession = { sub: "u-editor", isGlobal: false, customerIds: [CUSTOMER_ID], permissions: ["clients:ver", "clients:editar"] };
  const maskedCustomer = { ...CUSTOMER, mcpSecretRefId: null, hasMcpSecretRef: true };
  const rest = EMPTY_PAGES.filter((route) => route.path !== CLIENTS_API && route.path !== PRODUCTS_API);
  await mockApi(page, [
    { path: "/api/v1/auth/me", body: editorSession },
    { path: CLIENTS_API, body: list([maskedCustomer]) },
    { path: PRODUCTS_API, body: list([PRODUCT]) },
    ...rest,
    VAULT_STATUS,
  ]);
  await page.goto("/clients");
  await page.getByRole("button", { name: "Acciones para Enaex" }).click();
  await page.getByRole("menuitem", { name: "Configurar MCP" }).click();
  const dialog = page.getByRole("dialog", { name: "Configuración MCP de Enaex" });
  await expect(dialog.getByText("No tienes permiso para ver secretos de la Bóveda; puedes editar los demás campos MCP.")).toBeVisible();
});

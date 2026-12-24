import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, list, mockApi, STAMP } from "./api-mock.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

test.use({ screenshot: "off", video: "off", trace: "off" });

const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const SECRET_ID = "44444444-4444-4444-8444-444444444444";
const OWNER = "MAS-Consultores";
const CLIENTS_API = "/api/v1/clients";
const PRODUCTS_API = "/api/v1/products";
const SECRETS_API = "/api/v1/secrets";
const REPO_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
const TRIGGER_LABEL = "Crear repo MCP en GitHub SGDHabitat";
const MODAL_TITLE = "Crear repositorio MCP en GitHub";
const SUBMIT_LABEL = "Crear e inicializar repositorio";
const PROVISION_API = `/api/v1/products/${PRODUCT_ID}/mcp-repository/provision`;

const CUSTOMER = {
  id: CUSTOMER_ID,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: OWNER,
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
  createdAt: STAMP,
  deletedAt: null,
};

const SECRET = {
  id: SECRET_ID,
  customerId: CUSTOMER_ID,
  name: "gh-enaex-pat",
  providerType: "github_pat",
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: STAMP,
};

const REST_PAGES = EMPTY_PAGES.filter((r) => r.path !== CLIENTS_API && r.path !== PRODUCTS_API && r.path !== SECRETS_API);

test(
  "025 AC-01 AC-10 happy-path provisioning shows busy state, closes modal, and displays success toast",
  { tag: "@critical" },
  async ({ page }) => {
    await mockApi(page, [
      { path: CLIENTS_API, body: list([CUSTOMER]) },
      { path: PRODUCTS_API, body: list([PRODUCT]) },
      { path: SECRETS_API, body: list([SECRET]) },
      ...REST_PAGES,
      VAULT_STATUS,
    ]);

    let releasePost!: () => void;
    const postHold = new Promise<void>((resolve) => { releasePost = resolve; });
    let postCalls = 0;
    await page.route("**/api/v1/products/*/mcp-repository/provision", async (route) => {
      postCalls += 1;
      await postHold;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          job: {
            id: "66666666-6666-4666-8666-666666666666",
            customerId: CUSTOMER_ID,
            productId: PRODUCT_ID,
            requestedBy: "u1",
            githubOwner: OWNER,
            repoName: "mcp-enaex-sgdhabitat",
            templateMode: "builtin",
            templateRepo: null,
            productionBranch: "master",
            integrationBranch: "testing",
            secretRefId: SECRET_ID,
            hasGitCredential: true,
            status: "succeeded",
            repositoryId: "55555555-5555-4555-8555-555555555555",
            remoteRepoUrl: REPO_URL,
            errorCode: null,
            correlationId: "e2e-ok",
            createdAt: STAMP,
            completedAt: STAMP,
          },
          repository: {
            id: "55555555-5555-4555-8555-555555555555",
            customerId: CUSTOMER_ID,
            productId: PRODUCT_ID,
            repoRole: "mcp_server",
            gitUrl: REPO_URL,
            productionBranch: "master",
            integrationBranch: "testing",
            allowedPaths: [],
            forbiddenPaths: [".env"],
            secretRefId: SECRET_ID,
            lastScannedCommitSha: null,
            lastScannedFileCount: null,
            createdAt: STAMP,
            deletedAt: null,
          },
        }),
      });
    });

    await page.goto("/clients");
    const trigger = page.getByRole("button", { name: TRIGGER_LABEL });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: MODAL_TITLE });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Organización o dueño en GitHub")).toHaveValue(OWNER);
    await expect(dialog.getByLabel("Nombre del repositorio")).toHaveValue("mcp-enaex-sgdhabitat");
    await expect(dialog.getByRole("group", { name: "Visibilidad" })).toContainText("Privado (obligatorio por política de seguridad)");

    // Dirty + Escape -> discard confirmation -> Seguir editando
    await dialog.getByLabel("Nombre del repositorio").fill("mcp-enaex-sgdhabitat-v2");
    await page.keyboard.press("Escape");
    await expect(page.getByText("¿Descartar los cambios?")).toBeVisible();
    await page.getByRole("button", { name: "Seguir editando" }).first().click();
    await expect(page.getByText("¿Descartar los cambios?")).toBeHidden();

    // Submit -> busy state prevents Escape and double submit
    await dialog.getByRole("button", { name: SUBMIT_LABEL }).click();
    const busyBtn = dialog.getByRole("button", { name: "Creando repositorio en GitHub…" });
    await expect(busyBtn).toBeVisible();
    await expect(busyBtn).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    releasePost();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Repositorio MCP creado y registrado", { exact: true })).toBeVisible();
    expect(postCalls).toBe(1);
  },
);

test("025 AC-04 AC-07 AC-09 AC-10 conflict handoff prefills Nuevo repositorio, focuses forbiddenPaths, and restores focus to row action on close", async ({ page }) => {
  const conflictUrl = REPO_URL;
  await mockApi(page, [
    { path: CLIENTS_API, body: list([CUSTOMER]) },
    { path: PRODUCTS_API, body: list([PRODUCT]) },
    { path: SECRETS_API, body: list([SECRET]) },
    {
      method: "POST",
      path: PROVISION_API,
      status: 409,
      body: {
        type: "https://agentlab.grupomasconsultores.cl/problems/409",
        title: "Conflict",
        status: 409,
        instance: PROVISION_API,
        correlationId: "e2e-409",
        errors: [{ path: "repoName", code: "github_repo_already_exists", message: "mcpProvisioning.errors.repoExists" }],
        meta: { jobId: "j1", existingGitUrl: conflictUrl },
      },
    },
    ...REST_PAGES,
    VAULT_STATUS,
  ]);

  await page.goto("/clients");
  const trigger = page.getByRole("button", { name: TRIGGER_LABEL });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: MODAL_TITLE });
  await dialog.getByRole("button", { name: SUBMIT_LABEL }).click();
  await dialog.getByRole("button", { name: "Conectar repositorio existente" }).click();

  const repoDialog = page.getByRole("dialog", { name: "Nuevo repositorio" });
  await expect(repoDialog).toBeVisible();
  await expect(repoDialog.getByLabel("URL Git (https)")).toHaveValue(conflictUrl);
  await expect(repoDialog.getByLabel("Rutas prohibidas")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(repoDialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("025 AC-09 hides provisioning action when user lacks repositorios:provisionar", async ({ page }) => {
  await mockApi(page, [
    { path: "/api/v1/auth/me", body: { sub: "u2", isGlobal: false, customerIds: [CUSTOMER_ID], permissions: ["clients:ver", "productos:ver", "repositorios:ver"] } },
    { path: CLIENTS_API, body: list([CUSTOMER]) },
    { path: PRODUCTS_API, body: list([PRODUCT]) },
    ...REST_PAGES,
    VAULT_STATUS,
  ]);

  await page.goto("/clients");
  await expect(page.getByText("SGDHabitat")).toBeVisible();
  await expect(page.getByRole("button", { name: TRIGGER_LABEL })).toHaveCount(0);
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, list, mockApi, STAMP } from "./api-mock.ts";
import { DESKTOP, MOBILE, THEMES } from "./layout-helpers.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

test.use({ screenshot: "off", video: "off", trace: "off" });

const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const PROVISION_API = `/api/v1/products/${PRODUCT_ID}/mcp-repository/provision`;
const REPO_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
const SIZES = [DESKTOP, MOBILE] as const;

const CUSTOMER = {
  id: CUSTOMER_ID,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: "MAS-Consultores",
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

async function violations(page: Page): Promise<readonly string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.map((v) => v.id + ": " + v.nodes.map((n) => n.target.join(" ")).join(" | "));
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    const label = ` in ${theme} at ${String(size.width)} px`;
    test(`025 AC-10 MCP provisioning modal has zero axe violations (open and 409 conflict)${label}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await setThemeCookie(page, theme);
      const rest = EMPTY_PAGES.filter((route) => route.path !== "/api/v1/clients" && route.path !== "/api/v1/products");
      await mockApi(page, [
        { path: "/api/v1/clients", body: list([CUSTOMER]) },
        { path: "/api/v1/products", body: list([PRODUCT]) },
        {
          method: "POST",
          path: PROVISION_API,
          status: 409,
          body: {
            type: "https://agentlab.grupomasconsultores.cl/problems/409",
            title: "Conflict",
            status: 409,
            instance: PROVISION_API,
            correlationId: "a11y-409",
            errors: [{ path: "repoName", code: "github_repo_already_exists", message: "mcpProvisioning.errors.repoExists" }],
            meta: { jobId: "j1", existingGitUrl: REPO_URL },
          },
        },
        ...rest,
        VAULT_STATUS,
      ]);
      await page.goto("/clients");
      await page.getByRole("button", { name: "Crear repo MCP en GitHub SGDHabitat" }).click();
      const dialog = page.getByRole("dialog", { name: "Crear repositorio MCP en GitHub" });
      await expect(dialog).toBeVisible();
      expect(await violations(page)).toEqual([]);

      await dialog.getByRole("button", { name: "Crear e inicializar repositorio" }).click();
      await expect(dialog.getByRole("button", { name: "Conectar repositorio existente" })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  }
}

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, list, mockApi, STAMP } from "./api-mock.ts";
import { DESKTOP, MOBILE, THEMES } from "./layout-helpers.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

const PRODUCT_ID = "22222222-2222-4222-8222-222222222222";
const SIZES = [DESKTOP, MOBILE] as const;

const CUSTOMER = {
  id: CUSTOMER_ID,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: "MAS-Consultores",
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
    test(`024 AC-10 clients page, products pairs, and Configurar MCP modal have zero axe violations${label}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await setThemeCookie(page, theme);
      const rest = EMPTY_PAGES.filter((route) => route.path !== "/api/v1/clients" && route.path !== "/api/v1/products");
      await mockApi(page, [
        { path: "/api/v1/clients", body: list([CUSTOMER]) },
        { path: "/api/v1/products", body: list([PRODUCT]) },
        ...rest,
        VAULT_STATUS,
      ]);
      await page.goto("/clients");
      await expect(page.getByRole("heading", { level: 2, name: "Productos y pares de repositorios" })).toBeVisible();
      expect(await violations(page)).toEqual([]);

      await page.getByRole("button", { name: "Acciones para Enaex" }).click();
      await page.getByRole("menuitem", { name: "Configurar MCP" }).click();
      await expect(page.getByRole("dialog", { name: "Configuración MCP de Enaex" })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  }
}

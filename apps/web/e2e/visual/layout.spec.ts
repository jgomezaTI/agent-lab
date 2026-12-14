import { expect, test } from "@playwright/test";
import { CUSTOMERS, mockApi } from "../api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";

// Spec 020 T070: pending Javier's approval (D-8). Baselines of the refactored layout: the MCP tools toolbar and empty state he flagged, and Clientes in dark.
const SHOT = { animations: "disabled", maxDiffPixelRatio: 0.01 } as const;

test("020 AC-03 AC-04 mcp-tools-empty-light baseline", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/mcp-tools");
  await expect(page.getByText("Sin servidores de conocimiento")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("mcp-tools-empty-light.png", SHOT);
});

test("020 AC-01 AC-02 clients-dark baseline", async ({ page }) => {
  await setThemeCookie(page, "dark");
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== CUSTOMERS.path), VAULT_STATUS]);
  await page.goto("/clients");
  await expect(page.getByText("Enaex (enaex)")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("clients-dark.png", SHOT);
});

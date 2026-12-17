import { expect, test, type Page } from "@playwright/test";
import { CUSTOMERS, mockApi } from "../api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { fixVisualClock } from "./visual-clock.ts";

// Spec 022 T060 (D-8, FR-031): the shared form dialog. PNGs generated once in T061; approved by Javier 2026-12-17 09:08
// ("Aprobar las 3 de los modales y regenerar toast-light") and committed in T062.
test.beforeEach(async ({ page }) => { await fixVisualClock(page); });

const SHOT = { animations: "disabled", maxDiffPixelRatio: 0.01 } as const;
const PROPOSAL_TITLE = "Nueva propuesta";

async function openDialog(page: Page, options: { readonly path: string; readonly title: string; readonly theme: "light" | "dark"; readonly size: { readonly width: number; readonly height: number } }): Promise<void> {
  await page.setViewportSize(options.size);
  await setThemeCookie(page, options.theme);
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto(options.path);
  await page.locator("main header").getByRole("button", { name: options.title }).click();
  const dialog = page.getByRole("dialog", { name: options.title });
  await expect(dialog.locator("input, select, textarea").first()).toBeFocused();
  await expect.poll(() => dialog.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
  await page.evaluate(() => document.fonts.ready);
}

test("022 AC-22 form-dialog-light baseline", async ({ page }) => {
  await openDialog(page, { path: "/clients", title: "Nuevo cliente", theme: "light", size: { width: 1440, height: 900 } });
  await expect(page).toHaveScreenshot("form-dialog-light.png", SHOT);
});

test("022 AC-22 form-dialog-scroll-dark baseline", async ({ page }) => {
  await openDialog(page, { path: "/mcp-factory", title: PROPOSAL_TITLE, theme: "dark", size: { width: 1280, height: 720 } });
  await page.locator(".form-dialog-body").evaluate((body) => { body.scrollTo({ top: (body.scrollHeight - body.clientHeight) / 2 }); });
  await expect(page).toHaveScreenshot("form-dialog-scroll-dark.png", SHOT);
});

test("022 AC-22 form-dialog-mobile-light baseline", async ({ page }) => {
  await openDialog(page, { path: "/mcp-factory", title: PROPOSAL_TITLE, theme: "light", size: { width: 375, height: 812 } });
  await expect(page).toHaveScreenshot("form-dialog-mobile-light.png", SHOT);
});

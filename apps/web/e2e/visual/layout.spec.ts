import { expect, test } from "@playwright/test";
import { list, mockApi, STAMP } from "../api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { CUSTOMERS } from "../api-mock.ts";
import { fixVisualClock } from "./visual-clock.ts";

// Spec 021 T120: every visual screen renders at one fixed moment (relative times, seven-day series).
test.beforeEach(async ({ page }) => { await fixVisualClock(page); });

// Spec 020 "Baselines visuales que cambian": the three new references Javier approved adding on 2026-12-14 16:18.
// Their images were approved by Javier 2026-12-15 21:47 ("Apruebo las 9 capturas de referencia").
// Spec 020 review B2 (2026-12-15): activity-mobile-dark regenerated again (the table fits 375 px); approved by Javier 2026-12-16 12:01 ("dale la apruebo").
const SHOT = { animations: "disabled", maxDiffPixelRatio: 0.01 } as const;
const MOBILE = { width: 375, height: 812 } as const;
const UNAUTHORIZED = { type: "about:blank", title: "Unauthorized", status: 401, instance: "/api/v1/auth/me", correlationId: "e2e" };
const EVENTS = ["auth.login_succeeded", "vault.secret_rotated", "vault.secret_created"].map((eventKey, index) => ({
  id: `e${String(index)}`, eventKey, entityType: "user", recordId: "u1", actorId: "ana", customerId: null, result: "success",
  correlationId: "5f0c9a52-1111-4111-8111-111111111111", metadata: {}, createdAt: STAMP,
}));

test("020 AC-07 mcp-tools-empty-light baseline: the filters and the empty state of the original complaint", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== CUSTOMERS.path), VAULT_STATUS]);
  await page.goto("/mcp-tools");
  await expect(page.getByText("Aún no hay servidores de conocimiento")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("mcp-tools-empty-light.png", SHOT);
});

test("020 AC-10 activity-mobile-dark baseline: Fecha, Tipo and Resultado fit the audit table region at 375 px", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await setThemeCookie(page, "dark");
  await mockApi(page, [{ path: "/api/v1/audit-logs", body: list(EVENTS) }, CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== CUSTOMERS.path && route.path !== "/api/v1/audit-logs"), VAULT_STATUS]);
  await page.goto("/activity");
  await expect(page.getByRole("cell", { name: "Inicio de sesión" }).first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("activity-mobile-dark.png", SHOT);
});

test("020 AC-16 login-light baseline: brand outside the card, one field rhythm", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: UNAUTHORIZED }]);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Ingresar" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("login-light.png", SHOT);
});

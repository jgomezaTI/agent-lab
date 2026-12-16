import { expect, test } from "@playwright/test";
import { list, mockApi, STAMP } from "../api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { fixVisualClock } from "./visual-clock.ts";

// Spec 021 T120: every visual screen renders at one fixed moment (relative times, seven-day series).
test.beforeEach(async ({ page }) => { await fixVisualClock(page); });

const total = (count: number): unknown => ({ items: [], page: 1, pageSize: 1, total: count });
const EVENT = { id: "e1", eventKey: "auth.login_succeeded", entityType: "user", recordId: "u1", actorId: "ana", customerId: null, result: "success", correlationId: null, metadata: {}, createdAt: STAMP };

// shell-light, shell-dark and home-dashboard-light regenerated 2026-12-14 on branch 019 (sidebar icons, theme
// radio group, /vault changes); approved by Javier 2026-12-14 09:54. shell-light/dark regenerated after the
// review fixes (pager) and re-approved by Javier 2026-12-14 11:04 ("re aprobadas chat"); home-dashboard-light unchanged.
// Spec 020: shell-light, shell-dark and home-dashboard-light regenerated 2026-12-14 and approved by Javier 2026-12-15 21:47 ("Apruebo las 9 capturas de referencia").
for (const theme of ["light", "dark"] as const) {
  test(`018 AC-11 shell-${theme} matches the owner-approved baseline`, async ({ page }) => {
    await setThemeCookie(page, theme);
    await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
    await page.goto("/vault");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await expect(page).toHaveScreenshot(`shell-${theme}.png`, { animations: "disabled", maxDiffPixelRatio: 0.01 });
  });
}

test("018 AC-11 home-dashboard-light matches the owner-approved baseline", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [
    { path: "/api/v1/clients", body: total(12) },
    { path: "/api/v1/secrets", body: total(7) },
    { path: "/api/v1/change-proposals", body: total(3) },
    { path: "/api/v1/integrations/jira/connections", body: total(2) },
    { path: "/api/v1/integrations/jira/deliveries", body: total(0) },
    { path: "/api/v1/audit-logs", body: list([EVENT]) },
  ]);
  await page.goto("/");
  await expect(page.getByText("Todas las entregas se procesaron bien.")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("home-dashboard-light.png", { animations: "disabled", maxDiffPixelRatio: 0.01 });
});

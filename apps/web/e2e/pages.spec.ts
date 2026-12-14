import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMERS, list, mockApi } from "./api-mock.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

for (const theme of ["light", "dark"] as const) {
  test(`019 AC-11 every page and the login have no axe violations in ${theme}`, async ({ page }) => {
    await setThemeCookie(page, theme);
    await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
    for (const route of ROUTES) {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, route.path).toEqual([]);
    }
    await page.unrouteAll();
    await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/", correlationId: "e2e" } }]);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

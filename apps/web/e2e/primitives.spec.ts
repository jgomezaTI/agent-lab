import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { list, mockApi } from "./api-mock.ts";
import { REPOSITORY } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

test("018 AC-02 Inter Variable comes from the bundle, same-origin, never as a data URL", async ({ page, baseURL }) => {
  const origins = new Set<string>();
  const fonts: number[] = [];
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  page.on("response", (response) => {
    if (/inter-latin-wght-normal.*\.woff2$/.test(response.url()) && new URL(response.url()).pathname.startsWith("/assets/")) fonts.push(response.status());
  });
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toMatch(/^"Inter Variable"/);
  expect(await page.evaluate(() => document.fonts.check('14px "Inter Variable"'))).toBe(true);
  await expect.poll(() => fonts).toEqual([200]);
  expect([...origins]).toEqual([new URL(baseURL ?? "").origin]);
  const css = await page.evaluate(() => [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join("\n"));
  expect(css).not.toContain("data:font");
  expect(css).not.toMatch(/url\("?data:/);
});

for (const theme of ["light", "dark"] as const) {
  test(`018 AC-07 021 AC-01 primitives use the comfortable density, elevated cards and radii in ${theme}`, async ({ page }) => {
    await setThemeCookie(page, theme);
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
    await page.goto("/vault");
    const action = page.locator("main header").getByRole("button", { name: "Nuevo secreto" });
    const box = await action.evaluate((element) => {
      const style = getComputedStyle(element);
      return { height: element.getBoundingClientRect().height, radius: style.borderTopLeftRadius, shadow: style.boxShadow };
    });
    expect(box).toEqual({ height: 36, radius: "6px", shadow: "none" });
    await action.click();
    const input = page.getByRole("dialog", { name: "Nuevo secreto" }).locator("input").first();
    await expect(input).toBeVisible();
    // The dialog scales in from 98 % (spec 022 FR-004): measure once the entry animation has finished.
    await expect.poll(() => input.evaluate((element) => [element.getBoundingClientRect().height, getComputedStyle(element).borderTopWidth])).toEqual([36, "1px"]);
    await page.unrouteAll();
    await mockApi(page, [{ path: "/api/v1/repositories", body: list([REPOSITORY]) }, ...EMPTY_PAGES, VAULT_STATUS]);
    const cardShadow = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.className = "shadow-card";
      document.body.append(probe);
      const value = getComputedStyle(probe).boxShadow;
      probe.remove();
      return value;
    });
    expect(cardShadow).not.toBe("none");
    await page.goto("/clients");
    expect(await page.locator("table").first().evaluate((element) => getComputedStyle(element).boxShadow)).toBe("none");
    const region = page.locator("[role=region]:has(> table)").first();
    expect(await region.evaluate((element) => [getComputedStyle(element).boxShadow, getComputedStyle(element).borderTopLeftRadius])).toEqual([cardShadow, "8px"]);
    await page.goto("/");
    const card = page.locator("a[data-card]").first();
    await expect(card).toBeVisible();
    expect(await card.evaluate((element) => [getComputedStyle(element).boxShadow, getComputedStyle(element).borderTopWidth, getComputedStyle(element).borderTopLeftRadius])).toEqual([cardShadow, "0px", "8px"]);
    await page.setViewportSize({ width: 1023, height: 800 });
    await page.getByRole("button", { name: "Menú" }).click();
    expect(await page.getByRole("dialog").evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  });
}

test("018 AC-08 the login page has no axe violations in light and dark", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await setThemeCookie(page, theme);
    await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/", correlationId: "e2e" } }]);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  }
});

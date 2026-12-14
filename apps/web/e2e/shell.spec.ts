import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockApi } from "./api-mock.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

const LABELS = ["Inicio", "Clientes y Repositorios", "Bóveda de Secretos", "Integraciones", "Herramientas MCP", "Fábrica MCP", "Aprobaciones y PR", "Actividad"] as const;
const CURRENT = "[aria-current=page]";
const NEW_SECRET = "Nuevo secreto";

for (const theme of ["light", "dark"] as const) {
  test(`018 AC-03 018 AC-04 018 AC-08 every page in ${theme}: labelled sidebar, breadcrumbs, one main and h1, no axe violations`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await setThemeCookie(page, theme);
    await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
    for (const route of ROUTES) {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      const nav = page.getByRole("navigation", { name: "Navegación principal" });
      await expect(nav.getByRole("link")).toHaveText([...LABELS]);
      await expect(nav.locator(CURRENT)).toHaveCount(1);
      expect(await page.locator("aside").evaluate((element) => element.getBoundingClientRect().width)).toBe(240);
      await expect(page.getByRole("main")).toHaveCount(1);
      const crumbs = page.getByRole("navigation", { name: "Ruta de navegación" });
      await expect(crumbs.locator(CURRENT)).toHaveCount(1);
      if (route.title !== null) await expect(crumbs.locator(CURRENT)).toHaveText(route.title);
      expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    }
  });
}

test("018 AC-03 below 1024 px the sidebar opens from Menú and closes with Esc; 320 px has no horizontal scroll", async ({ page }) => {
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto("/vault");
  await expect(page.locator("aside")).toBeHidden();
  const menu = page.getByRole("button", { name: "Menú" });
  await menu.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("link")).toHaveText([...LABELS]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test("018 AC-04 the header action appears only with the create ability and is visible above the fold", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  const action = page.getByRole("button", { name: NEW_SECRET });
  await expect(action).toBeInViewport();
  await action.click();
  await expect(page.locator("#create-secret").locator("input, select, textarea").first()).toBeFocused();
  await page.unrouteAll();
  await mockApi(page, [{ path: "/api/v1/auth/me", body: { sub: "u2", isGlobal: false, customerIds: [], permissions: ["secretos:ver"] } }, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByRole("heading", { level: 1, name: "Bóveda de Secretos" })).toBeVisible();
  await expect(page.getByRole("button", { name: NEW_SECRET })).toHaveCount(0);
});

test("018 AC-08 keyboard only reaches skip link, sidebar, theme and Salir; no custom shortcuts; visible focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
  const reached: string[] = [];
  for (let step = 0; step < 14; step += 1) {
    await page.keyboard.press("Tab");
    reached.push(await page.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim()));
  }
  expect(reached).toEqual(expect.arrayContaining([...LABELS, "Salir", NEW_SECRET]));
  const outline = await page.evaluate(() => Number.parseFloat(getComputedStyle(document.activeElement ?? document.body).outlineWidth));
  expect(outline).toBeGreaterThanOrEqual(2);
  await page.locator("body").click({ position: { x: 900, y: 700 } });
  await page.keyboard.press("g");
  await page.keyboard.press("c");
  await expect(page).toHaveURL(/\/vault$/);
});

test("018 AC-08 reduced motion and forced colors keep the shell usable", async ({ page }) => {
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto("/vault");
  await page.getByRole("button", { name: "Menú" }).click();
  const timing = await page.getByRole("dialog").evaluate((element) => {
    const style = getComputedStyle(element);
    return Math.max(Number.parseFloat(style.animationDuration), Number.parseFloat(style.transitionDuration));
  });
  expect(timing).toBeLessThanOrEqual(0.01);
  const outline = await page.getByRole("dialog").locator(CURRENT).evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(outline).not.toBe("none");
});

test("018 AC-06 the saved theme applies before React runs and system follows the OS", async ({ page }) => {
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await setThemeCookie(page, "dark");
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.goto("/");
  expect(await page.evaluate(() => [document.documentElement.classList.contains("dark"), document.documentElement.style.colorScheme])).toEqual([true, "dark"]);
  await page.unroute("**/assets/*.js");
  await setThemeCookie(page, "system");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(true);
  await setThemeCookie(page, "broken");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  expect(await page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false);
});

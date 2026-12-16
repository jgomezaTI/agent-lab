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
  const action = page.locator("main header").getByRole("button", { name: NEW_SECRET });
  await expect(action).toBeInViewport();
  await action.click();
  await expect(page.getByRole("dialog", { name: NEW_SECRET }).locator("input, select, textarea").first()).toBeFocused();
  await page.unrouteAll();
  await mockApi(page, [{ path: "/api/v1/auth/me", body: { sub: "u2", isGlobal: false, customerIds: [], permissions: ["secretos:ver"] } }, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByRole("heading", { level: 1, name: "Bóveda de Secretos" })).toBeVisible();
  await expect(page.getByRole("button", { name: NEW_SECRET })).toHaveCount(0);
});

const HEADER_ACTIONS = [
  { path: "/clients", label: "Nuevo cliente", target: "[role='dialog']" },
  { path: "/vault", label: "Nuevo secreto", target: "[role='dialog']" },
  { path: "/integrations", label: "Nueva conexión Jira", target: "#create-jira-connection" },
  { path: "/mcp-factory", label: "Nueva propuesta", target: "#create-proposal" },
] as const;
const READ_ONLY = { sub: "u3", isGlobal: false, customerIds: [], permissions: ["clients:ver", "secretos:ver", "integraciones:ver", "mcp_factory:ver", "auditoria:ver", "herramientas_mcp:ver", "servidores_mcp:ver"] };
const MAX_DESCRIPTION = 140;

for (const action of HEADER_ACTIONS) {
  test(`018 AC-04 ${action.path} header: one primary action above the fold, short description, hidden without the ability`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
    await page.goto(action.path);
    const header = page.locator("main header").first();
    const button = header.getByRole("button", { name: action.label });
    await expect(button).toBeInViewport();
    expect(await header.locator("button.bg-primary").count()).toBeLessThanOrEqual(1);
    // 021 FR-011 and review B6: the h1 and the description share a column beside the icon pill, so it follows the h1.
    const description = (await header.locator("h1 + p").textContent()) ?? "";
    expect(description.length).toBeGreaterThan(0);
    expect(description.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
    await button.click();
    await expect(page.locator(action.target).locator("input, select, textarea").first()).toBeFocused();
    await page.unrouteAll();
    await mockApi(page, [{ path: "/api/v1/auth/me", body: READ_ONLY }, ...EMPTY_PAGES, VAULT_STATUS]);
    await page.goto(action.path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: action.label })).toHaveCount(0);
  });
}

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
    reached.push(await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && active.type === "radio") return "radio:" + (active.closest("fieldset")?.querySelector("legend")?.textContent ?? "").trim();
      return (active?.getAttribute("aria-label") ?? active?.textContent ?? "").trim();
    }));
  }
  expect(reached).toEqual(expect.arrayContaining([...LABELS, "radio:Tema", "Salir", NEW_SECRET]));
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

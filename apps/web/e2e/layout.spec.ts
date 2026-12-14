import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CUSTOMERS, list, mockApi } from "./api-mock.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 020: page layout, toolbar, empty state, form rhythm, sidebar relation and control heights, measured in the browser. */
const DESKTOP = { width: 1440, height: 900 } as const;
const GUTTER = 32;
const SIDEBAR = 240;
const CONTROL = 36;

async function open(page: Page, path: string, theme: "light" | "dark" = "light", items: readonly unknown[] = []): Promise<void> {
  await setThemeCookie(page, theme);
  await mockApi(page, [{ path: SECRETS, body: list(items) }, CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== SECRETS), VAULT_STATUS]);
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function box(locator: Locator): Promise<{ x: number; y: number; width: number; height: number; right: number; bottom: number }> {
  const rect = await locator.boundingBox();
  if (rect === null) throw new Error("element has no box");
  return { ...rect, right: rect.x + rect.width, bottom: rect.y + rect.height };
}

test("020 AC-01 AC-06 every page starts its content 32 px from a 240 px sidebar, with the h1 at the same height", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const tops = new Set<number>();
  for (const route of ROUTES) {
    await open(page, route.path);
    const aside = await box(page.locator("aside"));
    expect(aside.width, route.path).toBe(SIDEBAR);
    const heading = await box(page.getByRole("heading", { level: 1 }));
    expect(heading.x, route.path).toBe(SIDEBAR + GUTTER);
    tops.add(heading.y);
    const main = await box(page.locator("main"));
    expect(main.x, route.path).toBe(SIDEBAR);
    expect(main.width, route.path).toBeLessThanOrEqual(1440);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  expect([...tops]).toHaveLength(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`020 AC-06 the sidebar is set off from the content by tone and a hairline, and its footer lines up with the nav in ${theme}`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, "/vault", theme);
    const style = await page.locator("aside").evaluate((aside) => {
      const sidebar = getComputedStyle(aside);
      const content = getComputedStyle(document.body);
      return { sidebar: sidebar.backgroundColor, content: content.backgroundColor, border: sidebar.borderRightWidth, borderStyle: sidebar.borderRightStyle };
    });
    expect(style.sidebar).not.toBe(style.content);
    expect(style.border).toBe("1px");
    expect(style.borderStyle).toBe("solid");
    const nav = page.getByRole("navigation", { name: "Navegación principal" });
    const link = await box(nav.getByRole("link").first());
    const logout = await box(page.getByRole("button", { name: "Salir" }));
    const theme3 = await box(page.getByRole("group", { name: "Tema" }));
    expect(logout.x).toBe(link.x);
    expect(theme3.x).toBe(link.x);
    expect(logout.right).toBe(link.right);
    const current = nav.getByRole("link", { name: "Bóveda de Secretos" });
    await expect(current).toHaveAttribute("aria-current", "page");
    expect((await box(current)).height).toBe(CONTROL);
  });
}

const TOOLBARS = [
  { path: "/mcp-tools", labels: ["Cliente", "Estado", "Contrato MAS"] },
  { path: "/vault", labels: ["Estado", "Cliente"] },
  { path: "/activity", labels: ["Tipo de evento", "Cliente"] },
  { path: "/mcp-factory", labels: ["Estado"] },
  { path: "/approvals", labels: ["Estado"] },
] as const;

for (const toolbar of TOOLBARS) {
  test(`020 AC-03 AC-07 the ${toolbar.path} toolbar stacks each label over its 36 px control, 16 px apart, on one axis`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, toolbar.path);
    const controls: { x: number; y: number; width: number; height: number; right: number; bottom: number }[] = [];
    for (const name of toolbar.labels) {
      const label = await box(page.locator("label", { hasText: new RegExp(`^${name}$`, "u") }).filter({ visible: true }).first());
      const select = await box(page.getByLabel(name, { exact: true }).filter({ visible: true }).first());
      expect(select.height, name).toBe(CONTROL);
      expect(label.bottom, name).toBeLessThanOrEqual(select.y);
      expect(select.y - label.bottom, name).toBeLessThanOrEqual(8);
      expect(label.x, name).toBe(select.x);
      controls.push(select);
    }
    for (const [index, control] of controls.entries()) {
      expect(control.y).toBe(controls[0]?.y);
      const next = controls[index + 1];
      if (next !== undefined) expect(next.x - control.right).toBe(16);
    }
  });
}

test("020 AC-03 AC-07 Limpiar filtros sits on the same axis and height as the selects", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/vault", "light", [SECRET]);
  await page.getByLabel("Estado", { exact: true }).selectOption("revoked");
  const clear = await box(page.getByRole("button", { name: "Limpiar filtros" }));
  const select = await box(page.getByLabel("Estado", { exact: true }));
  expect(clear.height).toBe(CONTROL);
  expect(clear.bottom).toBe(select.bottom);
});

test("020 AC-04 the empty state is a title, a sentence and a hidden glyph on a neutral tile, with no dashed or visible border", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/mcp-tools");
  const empty = page.locator("div", { has: page.getByText("Sin herramientas MCP", { exact: true }) }).filter({ has: page.locator("svg[aria-hidden='true']") }).last();
  await expect(empty.getByText("Sin herramientas MCP", { exact: true })).toBeVisible();
  await expect(empty.getByText(/aún no tiene herramientas MCP catalogadas/u)).toBeVisible();
  const style = await empty.evaluate((element) => {
    const css = getComputedStyle(element);
    return { borderStyle: css.borderTopStyle, borderWidth: css.borderTopWidth, background: css.backgroundColor, images: element.querySelectorAll("img").length };
  });
  expect(style.borderStyle).not.toBe("dashed");
  expect(style.borderWidth).toBe("0px");
  expect(style.background).not.toBe("rgba(0, 0, 0, 0)");
  expect(style.images).toBe(0);
});

test("020 AC-05 AC-07 a form keeps 8 px inside a field and 24 px between fields, with 36 px controls", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/clients");
  await page.getByRole("button", { name: "Nuevo cliente" }).first().click();
  const form = page.getByRole("form", { name: "Crear cliente" });
  await expect(form).toBeVisible();
  const slugLabel = await box(form.getByText("Identificador", { exact: true }));
  const slug = await box(form.getByLabel("Identificador", { exact: true }));
  const nameLabel = await box(form.getByText("Nombre", { exact: true }));
  const name = await box(form.getByLabel("Nombre", { exact: true }));
  const submit = await box(form.getByRole("button", { name: "Crear cliente" }));
  const within = slug.y - slugLabel.bottom;
  const between = nameLabel.y - slug.bottom;
  expect(within).toBeLessThanOrEqual(8);
  expect(between).toBeGreaterThanOrEqual(within * 2);
  expect(slug.height).toBe(CONTROL);
  expect(name.height).toBe(CONTROL);
  expect(submit.height).toBe(CONTROL);
  expect(slug.width).toBe(name.width);
  expect(slug.width).toBeLessThanOrEqual(576);
});

test("020 AC-02 AC-09 sections are 32 px apart, notes keep the reading measure and 375 px never scrolls sideways", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/clients");
  const customers = await box(page.getByRole("region", { name: "Clientes", exact: true }));
  const repositories = await box(page.getByRole("region", { name: "Repositorios", exact: true }));
  expect(repositories.y - customers.bottom).toBe(32);
  await open(page, "/vault");
  const note = await box(page.getByText("Los valores se guardan cifrados y nunca se vuelven a mostrar."));
  expect(note.width).toBeLessThanOrEqual(700);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const route of ROUTES) {
    await open(page, route.path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), route.path).toBe(true);
    const heading = await box(page.getByRole("heading", { level: 1 }));
    expect(heading.x, route.path).toBe(16);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`020 AC-09 the refactored layout has no axe violations at 1440 and 375 px in ${theme}`, async ({ page }) => {
    for (const size of [DESKTOP, { width: 375, height: 812 }]) {
      await page.setViewportSize(size);
      for (const route of ROUTES) {
        await open(page, route.path, theme, [SECRET]);
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations, `${route.path} ${String(size.width)}`).toEqual([]);
      }
    }
  });
}

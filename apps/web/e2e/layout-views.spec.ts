import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { list, mockApi } from "./api-mock.ts";
import { CONNECTION, RULE, SECRET, SECRETS } from "./pattern-fixtures.ts";
import { ROUTES, setThemeCookie } from "./shell-fixtures.ts";
import { AUDIT, box, CONNECTIONS, CONTROL, DESKTOP, EVENTS, HEADER, MOBILE, near, open, STATE, THEMES, token, VAULT } from "./layout-helpers.ts";

/** Spec 020 views: Inicio, MCP tools, Integraciones, Exportar, login, axe and keyboard order (AC-12 to AC-17). */
const HOME = [
  { path: "/api/v1/clients", body: { items: [], page: 1, pageSize: 1, total: 12 } },
  { path: SECRETS, body: { items: [], page: 1, pageSize: 1, total: 7 } },
  { path: "/api/v1/change-proposals", body: { items: [], page: 1, pageSize: 1, total: 3 } },
  { path: CONNECTIONS, body: { items: [], page: 1, pageSize: 1, total: 2 } },
  { path: "/api/v1/integrations/jira/deliveries", body: { items: [], page: 1, pageSize: 1, total: 0 } },
  { path: AUDIT, body: list(EVENTS.slice(0, 3)) },
] as const;

for (const size of [DESKTOP, MOBILE]) {
  test(`020 AC-12 Inicio at ${String(size.width)} px: five link cards named label plus number, a 24 px number, no visible Ver, 40 px activity rows`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page, "/", { extra: HOME });
    const cards = page.locator("a[data-card]");
    await expect(cards).toHaveCount(5);
    const names = await cards.evaluateAll((links) => links.map((link) => link.textContent.trim()));
    for (const name of names) expect(name).toMatch(/\d+/u);
    await expect(page.getByRole("link", { name: /^Clientes activos\s*12/u })).toBeVisible();
    expect(await cards.first().locator("p").first().evaluate((element) => getComputedStyle(element).fontSize)).toBe("24px");
    await expect(cards.filter({ hasText: /\bVer\b/u })).toHaveCount(0);
    const first = await box(cards.nth(0));
    const second = await box(cards.nth(1));
    const third = await box(cards.nth(2));
    near(first.y, second.y);
    if (size.width === MOBILE.width) expect(third.y).toBeGreaterThan(first.y);
    else near(third.y, first.y);
    for (const item of await page.locator("section", { has: page.getByRole("heading", { name: "Actividad reciente" }) }).locator("li").all()) expect((await box(item)).height).toBeGreaterThanOrEqual(40);
  });
}

test("020 AC-13 the knowledge section is a borderless block whose register button sits in its title row, with 13 px muted badges as text", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/mcp-tools");
  const region = page.getByRole("region", { name: "Servidores MCP de conocimiento", exact: true });
  expect(await region.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe("0px");
  const heading = await box(region.getByRole("heading", { level: 2 }));
  const button = await box(region.getByRole("button", { name: "Registrar servidor de conocimiento" }));
  expect(button.y).toBeLessThanOrEqual(heading.y + heading.height);
  expect(button.bottom).toBeGreaterThanOrEqual(heading.y);
  await expect(page.locator(HEADER).getByRole("button", { name: "Registrar servidor de conocimiento" })).toHaveCount(0);
  const badges = region.getByText(/Cuarentena anti-inyección activa/u);
  expect(await badges.evaluate((element) => [getComputedStyle(element).fontSize, getComputedStyle(element).color])).toEqual(["13px", await token(page, "--muted-foreground", "color")]);
});

test("020 AC-14 Integraciones has four sibling h2 sections, a two-column 160 px store list of at most 640 px and a closed Jira guide", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/integrations", { theme: "light", extra: [{ path: CONNECTIONS, body: list([CONNECTION]) }, { path: "/api/v1/integrations/jira/routing-rules", body: list([RULE]) }] });
  const titles = await page.locator("main h2:visible").allTextContents();
  expect(titles).toEqual(["Almacén de secretos", "Conexiones Jira", "Reglas de enrutamiento", "Historial de entregas"]);
  const store = page.locator("main dl").first();
  const columns = await store.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(" ")[0]);
  expect(columns).toBe("160px");
  expect((await box(store)).width).toBeLessThanOrEqual(640);
  const guide = page.locator("main details");
  expect(await guide.evaluate((element) => (element as HTMLDetailsElement).open)).toBe(false);
  expect((await box(guide.locator("summary"))).height).toBeGreaterThanOrEqual(36);
  await expect(page.locator("main table").first()).toBeVisible();
});

test("020 AC-15 Exportar is one button that opens CSV and JSONL", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/activity", { theme: "light", extra: [{ path: AUDIT, body: list(EVENTS.slice(0, 2)) }] });
  await expect(page.locator(HEADER).getByRole("button", { name: /Exportar/u })).toHaveCount(1);
  await page.getByRole("button", { name: "Exportar" }).click();
  await expect(page.getByRole("menuitem", { name: "CSV" })).toHaveAttribute("href", /format=csv/u);
  await expect(page.getByRole("menuitem", { name: "JSONL" })).toHaveAttribute("href", /format=jsonl/u);
});

test("020 AC-16 the login brand sits outside the card; label 4 px, fields 16 px, button 24 px apart; the error is 13 px danger linked to the password", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const problem = { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "e2e" };
  await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: problem }, { method: "POST", path: "/api/v1/auth/login", status: 401, body: problem }]);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Ingresar" })).toBeVisible();
  const card = await box(page.locator("form").locator("xpath=.."));
  const brand = await box(page.locator("main > p"));
  expect(brand.bottom).toBeLessThanOrEqual(card.y);
  const email = page.getByLabel("Correo");
  const password = page.getByLabel("Contraseña");
  near((await box(email)).y - (await box(page.locator("label", { hasText: "Correo" }))).bottom, 4);
  near((await box(page.locator("label", { hasText: "Contraseña" }))).y - (await box(email)).bottom, 16);
  // MFA (finding 3): the optional TOTP field sits between the password and the submit button, so the
  // 16 px field gap and the 24 px gap before the button are measured against that field.
  const totp = page.getByLabel("Código TOTP (opcional)");
  near((await box(page.locator("label", { hasText: "Código TOTP" }))).y - (await box(password)).bottom, 16);
  const submit = page.getByRole("button", { name: "Ingresar" });
  near((await box(submit)).y - (await box(totp)).bottom, 24);
  expect((await box(submit)).height).toBe(CONTROL);
  expect((await box(submit)).width).toBe((await box(password)).width);
  await email.fill("admin@agentlab.local");
  await password.fill("correct-horse-battery");
  await submit.click();
  const error = page.getByText("Correo o contraseña incorrectos.");
  await expect(error).toBeVisible();
  expect(await error.evaluate((element) => [getComputedStyle(element).fontSize, getComputedStyle(element).color])).toEqual(["13px", await token(page, "--danger", "color")]);
  expect(await password.getAttribute("aria-describedby")).toContain((await error.getAttribute("id")) ?? "missing");
});

for (const theme of THEMES) {
  test(`020 AC-17 the eight views and the login have no axe violations at 1440 and 375 px in ${theme}`, async ({ page }) => {
    for (const size of [DESKTOP, MOBILE]) {
      await page.setViewportSize(size);
      for (const route of ROUTES) {
        await open(page, route.path, { theme: theme, extra: [{ path: SECRETS, body: list([SECRET]) }, { path: AUDIT, body: list(EVENTS.slice(0, 3)) }, { path: CONNECTIONS, body: list([CONNECTION]) }] });
        const results = await new AxeBuilder({ page }).analyze();
        expect(results.violations, `${route.path} ${String(size.width)}`).toEqual([]);
      }
      await setThemeCookie(page, theme);
      await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "e2e" } }]);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Ingresar" })).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations, `login ${String(size.width)}`).toEqual([]);
    }
  });
}

test("020 AC-17 the keyboard reaches the filters, then the table, then the pager, each with a visible focus ring", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT, { theme: "light", extra: [{ path: SECRETS, body: { items: [SECRET], page: 1, pageSize: 1, total: 2 } }] });
  await page.getByLabel(STATE, { exact: true }).filter({ visible: true }).focus();
  const stops: string[] = [];
  for (let step = 0; step < 8; step += 1) {
    if (stops.some((stop) => stop.startsWith("Siguiente"))) break;
    const focus = await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null) return "";
      const css = getComputedStyle(element);
      const hasRing = css.outlineStyle !== "none" && parseFloat(css.outlineWidth) > 0;
      return `${element.getAttribute("aria-label") ?? element.textContent.trim()}|${String(hasRing)}`;
    });
    stops.push(focus);
    await page.keyboard.press("Tab");
  }
  const labels = stops.map((stop) => stop.split("|")[0]);
  const at = (name: string): number => labels.findIndex((label) => label?.includes(name) === true);
  expect(at("Todos")).toBe(0);
  expect(at("Tabla de Bóveda")).toBeGreaterThan(at("Todos"));
  expect(at("Acciones para enaex-github")).toBeGreaterThan(at("Tabla de Bóveda"));
  expect(at("Siguiente")).toBeGreaterThan(at("Acciones para enaex-github"));
  expect(stops.every((stop) => stop.endsWith("|true"))).toBe(true);
});


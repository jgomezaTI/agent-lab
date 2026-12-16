import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ADMIN, list } from "./api-mock.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";
import { APPROVALS, AUDIT, box, CLEAR, CONTROL, CUSTOMER, DESKTOP, EVENTS, MOBILE, near, NEW_SECRET, NO_SECRETS, open, type Rect, STATE, THEMES, token, TRANSPARENT, VAULT } from "./layout-helpers.ts";

/** Spec 020 lists: filter bar, empty state, empty sections, table density and Auditoría on a phone (AC-05 to AC-10). */
const INTEGRATIONS = "/integrations";
const MCP_TOOLS = "/mcp-tools";
const TOOLBARS = [
  { path: MCP_TOOLS, labels: [CUSTOMER, STATE, "Contrato MAS"] },
  { path: VAULT, labels: [STATE, CUSTOMER] },
  { path: "/activity", labels: ["Tipo de evento", CUSTOMER] },
  { path: "/mcp-factory", labels: [STATE] },
  { path: APPROVALS, labels: [STATE] },
  { path: "/clients", labels: [] },
] as const;

for (const toolbar of TOOLBARS) {
  test(`020 AC-05 the ${toolbar.path} toolbar stacks each label 4 px over its 36 px, 224 px control, 16 px apart, on one axis`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, toolbar.path);
    const fields: Rect[] = [];
    if (toolbar.path === "/clients") {
      const label = await box(page.locator("label", { hasText: /^Buscar cliente$/u }));
      const search = await box(page.getByLabel("Buscar cliente"));
      near(search.y - label.bottom, 4);
      expect(search.width).toBe(256);
      expect(search.height).toBe(CONTROL);
    }
    for (const name of toolbar.labels) {
      const label = await box(page.locator("label", { hasText: new RegExp(`^${name}$`, "u") }).filter({ visible: true }).first());
      const select = await box(page.getByLabel(name, { exact: true }).filter({ visible: true }).first());
      near(select.y - label.bottom, 4);
      expect(label.x, name).toBe(select.x);
      expect(select.height, name).toBe(CONTROL);
      expect(select.width, name).toBe(224);
      fields.push(select);
    }
    for (const [index, field] of fields.entries()) {
      expect(field.y).toBe(fields[0]?.y);
      expect(field.bottom).toBe(fields[0]?.bottom);
      const next = fields[index + 1];
      if (next !== undefined) expect(next.x - field.right).toBe(16);
    }
  });
}

test("020 AC-05 the filtered views build their filters only through FilterBar", () => {
  const root = new URL("../src/features/", import.meta.url);
  for (const file of ["mcp-catalog/components/tool-filters.tsx", "audit/components/activity-filters.tsx", "mcp-factory/components/proposal-list.tsx", "vault/components/vault-page.tsx", "clients/components/clients-page.tsx"]) {
    const source = readFileSync(new URL(file, root), "utf8");
    expect(source, file).not.toContain("<NativeSelect");
    expect(source, file).toContain("FilterBar");
  }
});

test("020 AC-06 at 375 px each field fills the container with 12 px between fields; Limpiar filtros only with an active filter, never in Aprobaciones", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await open(page, VAULT, { theme: "light", extra: [{ path: SECRETS, body: list([SECRET]) }] });
  const status = await box(page.getByLabel(STATE, { exact: true }).filter({ visible: true }));
  const customer = await box(page.getByLabel(CUSTOMER, { exact: true }).filter({ visible: true }));
  expect(status.width).toBe(MOBILE.width - 32);
  expect(customer.width).toBe(MOBILE.width - 32);
  const statusLabel = await box(page.locator("label", { hasText: /^Cliente$/u }).filter({ visible: true }));
  near(statusLabel.y - status.bottom, 12);
  await expect(page.getByRole("button", { name: CLEAR })).toHaveCount(0);
  await page.getByLabel(STATE, { exact: true }).filter({ visible: true }).selectOption("revoked");
  await expect(page.getByRole("button", { name: CLEAR })).toBeVisible();
  await open(page, APPROVALS);
  await expect(page.getByRole("button", { name: CLEAR })).toHaveCount(0);
});

const EMPTY_MATRIX = [
  { path: MCP_TOOLS, title: "Aún no hay herramientas MCP" },
  { path: MCP_TOOLS, title: "Aún no hay servidores de conocimiento" },
  { path: "/mcp-factory", title: "Aún no hay propuestas" },
  { path: APPROVALS, title: "Nada por revisar" },
  { path: VAULT, title: NO_SECRETS },
  { path: "/activity", title: "Sin actividad registrada" },
  { path: "/clients", title: "Aún no hay repositorios" },
  { path: INTEGRATIONS, title: "Aún no hay conexiones con Jira" },
  { path: INTEGRATIONS, title: "Aún no hay reglas" },
  { path: INTEGRATIONS, title: "Aún no hay entregas" },
] as const;

for (const entry of EMPTY_MATRIX) {
  test(`020 AC-07 AC-08 021 AC-08 the empty list "${entry.title}" is a borderless muted panel with a title, a sentence and one hidden 16 px icon in a 32 px pill, and no pager or table`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, entry.path);
    const title = page.getByText(entry.title, { exact: true });
    await expect(title).toBeVisible();
    const panel = title.locator("xpath=ancestor::div[contains(@class,'text-center')][1]");
    const style = await panel.evaluate((element) => {
      const css = getComputedStyle(element);
      const heading = element.querySelector("p.font-semibold");
      const sentence = element.querySelector("p.text-muted-foreground");
      return {
        borderStyle: css.borderTopStyle, borderWidth: css.borderTopWidth, paddingTop: css.paddingTop, background: css.backgroundColor,
        titleSize: heading === null ? "" : getComputedStyle(heading).fontSize, titleWeight: heading === null ? "" : getComputedStyle(heading).fontWeight,
        sentenceSize: sentence === null ? "" : getComputedStyle(sentence).fontSize, sentenceWidth: sentence === null ? 0 : sentence.getBoundingClientRect().width,
        icons: Array.from(element.querySelectorAll("svg")).map((icon) => [icon.getAttribute("aria-hidden"), icon.getBoundingClientRect().width, icon.getBoundingClientRect().height]),
        images: element.querySelectorAll("img").length,
        pill: Array.from(element.querySelectorAll("[data-empty-icon]")).map((pill) => [pill.getBoundingClientRect().width, pill.getBoundingClientRect().height, getComputedStyle(pill).borderTopWidth]),
      };
    });
    expect(style.borderWidth).toBe("0px");
    expect(style.paddingTop).toBe("48px");
    expect(style.background).not.toBe(TRANSPARENT);
    expect([style.titleSize, style.titleWeight, style.sentenceSize]).toEqual(["14px", "600", "14px"]);
    expect(style.sentenceWidth).toBeLessThanOrEqual(14 * 52);
    expect(style.icons).toEqual([["true", 16, 16]]);
    expect(style.pill).toEqual([[32, 32, "0px"]]);
    expect(style.images).toBe(0);
    await expect(page.getByText(/^Mostrando/u)).toHaveCount(0);
    for (const button of await panel.getByRole("button").all()) expect((await box(button)).height).toBe(CONTROL);
  });
}

test("020 AC-07 without permission to create the empty panel has no button, and a filtered list offers Limpiar filtros in 36 px", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT);
  await expect(page.getByText(NO_SECRETS, { exact: true })).toBeVisible();
  const panel = page.getByText(NO_SECRETS, { exact: true }).locator("xpath=ancestor::div[contains(@class,'text-center')][1]");
  expect((await box(panel.getByRole("button", { name: NEW_SECRET }))).height).toBe(CONTROL);
  await open(page, VAULT, { theme: "light", extra: [{ path: "/api/v1/auth/me", body: { ...ADMIN, isGlobal: false, permissions: ["secretos:ver"] } }] });
  await expect(page.getByText(NO_SECRETS, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: NEW_SECRET })).toHaveCount(0);
  await open(page, VAULT, { theme: "light", extra: [{ path: SECRETS, body: list([SECRET]) }] });
  await page.getByLabel(STATE, { exact: true }).filter({ visible: true }).selectOption("revoked");
  await page.route("**/api/v1/secrets**", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(list([])) }));
  await page.getByLabel(CUSTOMER, { exact: true }).filter({ visible: true }).selectOption({ index: 1 });
  await expect(page.getByText("No hay resultados con estos filtros", { exact: true })).toBeVisible();
  const clear = page.getByRole("main").getByRole("button", { name: CLEAR }).last();
  expect((await box(clear)).height).toBe(CONTROL);
});

test("020 AC-08 the empty repository, connection, rule and delivery sections hold an empty state and no table", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, "/clients");
  await expect(page.getByRole("region", { name: "Repositorios", exact: true }).locator("table")).toHaveCount(0);
  await open(page, INTEGRATIONS);
  for (const name of ["Conexiones Jira", "Reglas de enrutamiento", "Historial de entregas"]) {
    const region = page.getByRole("region", { name, exact: true });
    await expect(region.locator("table"), name).toHaveCount(0);
    await expect(region.locator("svg[aria-hidden='true']"), name).toHaveCount(1);
  }
});

for (const theme of THEMES) {
  test(`020 AC-09 021 AC-02 tables have 36 px headers, 40 px rows, 16 px cell padding and a muted 13 px header on the muted header band in ${theme}`, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, VAULT, { theme: theme, extra: [{ path: SECRETS, body: list([SECRET]) }] });
    const header = await box(page.locator("thead tr"));
    const row = await box(page.locator("tbody tr").first());
    expect(header.height).toBe(36);
    expect(row.height).toBe(40);
    const cells = await page.locator("th, td").first().evaluate((element) => getComputedStyle(element).paddingLeft);
    expect(cells).toBe("16px");
    const head = await page.locator("th").first().evaluate((element) => [getComputedStyle(element).fontSize, getComputedStyle(element).color, getComputedStyle(element.parentElement as Element).backgroundColor]);
    expect(head[0]).toBe("13px");
    expect(head[1]).toBe(await token(page, "--muted-foreground", "color"));
    // 021 FR-004: the elevated table container gives its header row the muted band instead of a transparent one.
    expect(head[2]).toBe(await token(page, "--muted", "color"));
  });
}

test("020 AC-10 at 375 px Auditoría shows only the primary columns, 40 px rows and fits its named region without a page scroll; at 1440 px the id is monospace with its full title", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await open(page, "/activity", { theme: "dark", extra: [{ path: AUDIT, body: list(EVENTS) }] });
  await expect(page.getByRole("columnheader", { name: "Actor" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "ID de correlación" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Fecha" })).toBeVisible();
  const region = page.getByRole("region", { name: "Tabla de Actividad" });
  await expect(region).toHaveAttribute("tabindex", "0");
  const scroll = await region.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
  expect(scroll.scroll).toBeLessThanOrEqual(scroll.client + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(MOBILE.width);
  for (const row of await page.locator("tbody tr").all()) expect((await box(row)).height).toBe(40);
  await page.setViewportSize(DESKTOP);
  const id = page.locator("tbody code").first();
  expect(await id.evaluate((element) => getComputedStyle(element).fontFamily)).toMatch(/mono/iu);
  expect(await id.getAttribute("title")).toBe("7d0e6c1a-2222-4222-8222-222222222222");
  expect((await id.textContent())?.length).toBeLessThanOrEqual(13);
});


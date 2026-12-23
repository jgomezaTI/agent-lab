import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, DEFAULT_CUSTOMER_MCP, list, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
import { AUDIT, CONNECTIONS, DESKTOP, EVENTS, MOBILE, open, STATE, THEMES, VAULT } from "./layout-helpers.ts";
import { CONNECTION, REPOSITORY, SECRET, SECRETS } from "./pattern-fixtures.ts";
import { PROPOSAL } from "./proposal-fixtures.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 021 FR-006 / FR-024 / AC-18: axe on every view with data in both themes and sizes, keyboard order and focus ring, toast Escape. */
const DATA: readonly MockRoute[] = [
  { path: SECRETS, body: list([SECRET]) },
  { path: "/api/v1/change-proposals", body: list([PROPOSAL]) },
  { path: "/api/v1/repositories", body: list([REPOSITORY]) },
  { path: CONNECTIONS, body: list([CONNECTION]) },
  { path: AUDIT, body: list(EVENTS.slice(0, 5)) },
];
const SIZES = [DESKTOP, MOBILE] as const;
const UNAUTHORIZED = { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "e2e" };
const RING_WIDTH = "2px";
const MAX_STOPS = 10;
const NEXT = "Siguiente";
const T0 = new Date(STAMP);
const PAUSE_MS = 10_000;
const CREATE = "Crear cliente";
const TOAST = "li[data-tone='success']";
const CUSTOMER = { id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };

async function violations(page: Page): Promise<readonly string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.map((violation) => violation.id + ": " + violation.nodes.map((node) => node.target.join(" ")).join(" | "));
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    for (const route of ROUTES) {
      test("021 AC-18 " + route.path + " with data has no axe violations in " + theme + " at " + String(size.width) + " px", async ({ page }) => {
        await page.setViewportSize(size);
        await open(page, route.path, { theme, extra: DATA });
        expect(await violations(page)).toEqual([]);
      });
    }
    test("021 AC-18 the login has no axe violations in " + theme + " at " + String(size.width) + " px", async ({ page }) => {
      await page.setViewportSize(size);
      await setThemeCookie(page, theme);
      await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: UNAUTHORIZED }]);
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1, name: "Ingresar" })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });
  }
}

interface Stop { readonly zone: string; readonly label: string; readonly ring: string }

async function focusStop(page: Page): Promise<Stop> {
  return page.evaluate((next) => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) return { zone: "none", label: "", ring: "" };
    const css = getComputedStyle(element);
    const label = element.getAttribute("aria-label") ?? element.textContent.trim();
    const isPager = label.startsWith(next) || label.startsWith("Anterior");
    const zones: readonly (readonly [boolean, string])[] = [[element.tagName === "SELECT", "filter"], [element.closest("[role='region']") !== null, "table"], [isPager, "pager"]];
    const zone = zones.find(([isMatch]) => isMatch)?.[1] ?? "other";
    return { zone, label, ring: css.outlineWidth + " " + css.outlineStyle + " " + css.outlineColor };
  }, NEXT);
}

test("021 AC-18 Tab goes filters, then table, then pager, each with the 2 px --ring focus outline", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT, { extra: [{ path: SECRETS, body: { items: [SECRET], page: 1, pageSize: 1, total: 2 } }] });
  const ring = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "var(--ring)";
    document.querySelector("main")?.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await page.getByLabel(STATE, { exact: true }).filter({ visible: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const stops: Stop[] = [];
  for (let step = 0; step < MAX_STOPS && !stops.some((stop) => stop.label.startsWith(NEXT)); step += 1) {
    stops.push(await focusStop(page));
    await page.keyboard.press("Tab");
  }
  const first = (zone: string): number => stops.findIndex((stop) => stop.zone === zone);
  expect(first("filter")).toBe(0);
  expect(first("table")).toBeGreaterThan(first("filter"));
  expect(first("pager")).toBeGreaterThan(first("table"));
  for (const stop of stops.filter((item) => item.zone !== "other")) expect([stop.label, stop.ring]).toEqual([stop.label, RING_WIDTH + " solid " + ring]);
});

test("021 AC-18 Escape closes a toast only when focus is inside it", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.clock.install({ time: T0 });
  await mockApi(page, [{ method: "POST", path: "/api/v1/clients", status: 201, body: CUSTOMER }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/clients");
  await page.waitForLoadState("networkidle");
  await page.clock.pauseAt(new Date(T0.getTime() + PAUSE_MS));
  await page.locator("main header").getByRole("button", { name: "Nuevo cliente" }).click();
  const form = page.getByRole("form", { name: CREATE });
  await form.getByLabel("Identificador").fill("enaex-esc");
  await form.getByLabel("Nombre").fill("Enaex Esc");
  await form.getByRole("button", { name: CREATE }).click();
  const toast = page.locator(TOAST);
  await expect(toast).toBeVisible();
  await page.keyboard.press("Escape");
  await page.clock.runFor(PAUSE_MS / 100);
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Cerrar aviso" }).focus();
  await page.keyboard.press("Escape");
  await page.clock.runFor(PAUSE_MS / 100);
  await expect(toast).toHaveCount(0);
});

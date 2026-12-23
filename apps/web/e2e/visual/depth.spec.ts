import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, DEFAULT_CUSTOMER_MCP, list, mockApi, STAMP } from "../api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { fixVisualClock, VISUAL_NOW } from "./visual-clock.ts";

// Spec 021 "Baselines visuales": the three new references Javier approved adding on 2026-12-15 22:08 ("Sí, súmalas").
// Spec 022 T062: toast-light regenerated (the form dialog closes on save, so no inline section shows behind the toast);
// approved by Javier 2026-12-17 09:08 ("Aprobar las 3 de los modales y regenerar toast-light").
const SHOT = { animations: "disabled", maxDiffPixelRatio: 0.01 } as const;
const AUDIT = "/api/v1/audit-logs";
const CLIENTS = "/api/v1/clients";
const PAUSE_MS = 60_000;
const CREATE = "Crear cliente";
const CUSTOMER = { id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };
const ACTORS = ["ana.rojas", "javier.gomez", "banco.internacional", "anonymous"] as const;
const RESULTS = ["success", "failure", "success", "denied"] as const;
const EVENTS = ACTORS.map((actorId, index) => ({
  id: "e" + String(index), eventKey: "vault.secret_rotated", entityType: "SecretReference", recordId: "s1", actorId, customerId: null,
  result: RESULTS[index], correlationId: "5f0c9a52-1111-4111-8111-111111111111", metadata: {}, createdAt: STAMP,
}));

test("021 AC-16 AC-19 toast-light baseline: a success toast over the clients page, clock frozen so it cannot close", async ({ page }) => {
  await page.clock.install({ time: VISUAL_NOW });
  await setThemeCookie(page, "light");
  await mockApi(page, [{ method: "POST", path: CLIENTS, status: 201, body: CUSTOMER }, CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== CLIENTS), VAULT_STATUS]);
  await page.goto("/clients");
  await page.waitForLoadState("networkidle");
  await page.clock.pauseAt(new Date(VISUAL_NOW.getTime() + PAUSE_MS));
  await page.locator("main header").getByRole("button", { name: "Nuevo cliente" }).click();
  const form = page.getByRole("form", { name: CREATE });
  await form.getByLabel("Identificador").fill("enaex");
  await form.getByLabel("Nombre").fill("Enaex");
  await form.getByRole("button", { name: CREATE }).click();
  await expect(page.locator("li[data-tone='success']")).toContainText("Cliente creado");
  await page.clock.runFor(100);
  // 021 review N3: move the pointer off "Crear cliente" so the baseline never captures its hover state.
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("toast-light.png", SHOT);
});

test("021 AC-08 AC-19 empty-state-light baseline: the clients list empty state with its icon pill", async ({ page }) => {
  await fixVisualClock(page);
  await setThemeCookie(page, "light");
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/clients");
  await expect(page.getByText("Aún no hay clientes").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("empty-state-light.png", SHOT);
});

test("021 AC-10 AC-19 activity-avatars-dark baseline: Auditoría with actor avatars, relative times and soft badges", async ({ page }) => {
  await fixVisualClock(page);
  await setThemeCookie(page, "dark");
  await mockApi(page, [{ path: AUDIT, body: list(EVENTS) }, CUSTOMERS, ...EMPTY_PAGES.filter((route) => route.path !== AUDIT && route.path !== CLIENTS), VAULT_STATUS]);
  await page.goto("/activity");
  await expect(page.locator("tbody [data-avatar]").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("activity-avatars-dark.png", SHOT);
});

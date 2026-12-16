import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
import { DESKTOP, MOBILE, THEMES } from "./layout-helpers.ts";
import { problemBody } from "./pattern-fixtures.ts";
import { COMPLIANCE, PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 021 FR-022 / FR-023 / AC-16: toasts announce politely (danger assertively), close at 5 s, pause, stack 3 and never take focus. */
const T0 = new Date("2026-12-10T15:00:00.000Z");
const AUTO_CLOSE_MS = 5000;
const FRAME_MS = 50;
const EDGE = 16;
const CLOSE_MIN = 32;
const MAX_OPEN = 3;
const CLIENTS = "/clients";
const CREATE = "Crear cliente";
const CREATED = "Cliente creado";
const APPROVED = "Propuesta aprobada";
const FAILED = "No se pudo guardar";
const SUCCESS = "li[data-tone='success']";
const DANGER = "li[data-tone='danger']";
const CUSTOMER = { id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", createdAt: STAMP, deletedAt: null };
const BASE: readonly MockRoute[] = [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS];

async function tick(page: Page, ms = FRAME_MS): Promise<void> {
  await page.clock.runFor(ms);
}

/** Opens a page with a paused fake clock, so Radix's 5 s timer only moves when the test moves it (axe needs it resumed). */
async function openPaused(page: Page, path: string, routes: readonly MockRoute[]): Promise<void> {
  await page.clock.install({ time: T0 });
  await mockApi(page, routes);
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await page.clock.pauseAt(new Date(T0.getTime() + AUTO_CLOSE_MS * 2));
}

async function openClientForm(page: Page, status = 201): Promise<Locator> {
  const routes: readonly MockRoute[] = [{ method: "POST", path: "/api/v1/clients", status, body: status === 201 ? CUSTOMER : problemBody(status) }, ...BASE];
  await openPaused(page, CLIENTS, routes);
  await page.locator("main header").getByRole("button", { name: "Nuevo cliente" }).click();
  return page.getByRole("form", { name: CREATE });
}

async function createClient(form: Locator, slug: string): Promise<void> {
  await form.getByLabel("Identificador").fill(slug);
  await form.getByLabel("Nombre").fill(slug);
  await form.getByRole("button", { name: CREATE }).click();
}

async function raiseCreated(page: Page, form: Locator, slug: string): Promise<Locator> {
  const count = await page.locator(SUCCESS).count();
  await createClient(form, slug);
  await expect(page.locator(SUCCESS)).toHaveCount(count + 1);
  await tick(page);
  return page.locator(SUCCESS).last();
}

test("021 AC-16 approving a proposal raises a polite success toast with the popover shadow that closes at 5 s", async ({ page }) => {
  const pending = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
  await openPaused(page, "/approvals?proposalId=" + PROPOSAL_ID, [
    CUSTOMERS,
    { path: "/api/v1/products", body: list([]) },
    { path: "/api/v1/repositories", body: list([]) },
    { method: "POST", path: "/api/v1/change-proposals/" + PROPOSAL_ID + "/approve", body: { ...PROPOSAL, status: "approved", reason: "ok" } },
    { path: "/api/v1/change-proposals/" + PROPOSAL_ID, body: pending },
    { path: "/api/v1/change-proposals", body: list([{ ...PROPOSAL, status: "pending_approval" }]) },
  ]);
  await page.getByLabel("Motivo").fill("Revisado por segundo par");
  await page.getByRole("button", { name: "Aprobar propuesta" }).click();
  const toast = page.locator(SUCCESS);
  await expect(toast).toContainText(APPROVED);
  await tick(page);
  await expect(page.locator("[role='status'][aria-live='polite']", { hasText: APPROVED })).toHaveCount(1);
  await expect(toast).toHaveClass(/shadow-popover/);
  expect(await toast.evaluate((element) => getComputedStyle(element).boxShadow)).not.toBe("none");
  await tick(page, AUTO_CLOSE_MS - FRAME_MS * 4);
  await expect(toast).toBeVisible();
  await tick(page, FRAME_MS * 8);
  await expect(toast).toHaveCount(0);
});

test("021 AC-16 creating a client raises its toast; hovering or keyboard focus pauses the 5 s timer", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const form = await openClientForm(page);
  const hovered = await raiseCreated(page, form, "enaex-a");
  await expect(hovered).toContainText(CREATED);
  await hovered.hover();
  await tick(page, AUTO_CLOSE_MS * 2);
  await expect(hovered).toBeVisible();
  await page.mouse.move(0, 0);
  await tick(page, AUTO_CLOSE_MS + FRAME_MS * 4);
  await expect(page.locator(SUCCESS)).toHaveCount(0);
  const focused = await raiseCreated(page, form, "enaex-b");
  await focused.getByRole("button", { name: "Cerrar aviso" }).focus();
  await tick(page, AUTO_CLOSE_MS * 2);
  await expect(focused).toBeVisible();
});

test("021 AC-16 a 500 on save keeps a danger toast that is announced assertively and does not auto-close", async ({ page }) => {
  const form = await openClientForm(page, 500);
  await createClient(form, "enaex-x");
  const toast = page.locator(DANGER);
  await expect(toast).toContainText(FAILED);
  await expect(toast).toContainText("Ocurrió un problema en el servidor. Intenta de nuevo.");
  await tick(page);
  await expect(page.locator("[role='status'][aria-live='assertive']", { hasText: FAILED })).toHaveCount(1);
  await tick(page, AUTO_CLOSE_MS * 3);
  await expect(toast).toBeVisible();
});

test("021 AC-16 AC-18 four toasts leave three, the close button is at least 32 px and focus never moves to a toast", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const form = await openClientForm(page);
  for (const slug of ["t-1", "t-2", "t-3", "t-4"]) {
    await createClient(form, slug);
    await tick(page);
    await expect(form.getByRole("button", { name: CREATE })).toBeFocused();
  }
  await expect(page.locator(SUCCESS + "[data-state='open']")).toHaveCount(MAX_OPEN);
  const close = await page.locator(SUCCESS).last().getByRole("button", { name: "Cerrar aviso" }).boundingBox();
  expect(close?.width ?? 0).toBeGreaterThanOrEqual(CLOSE_MIN);
  expect(close?.height ?? 0).toBeGreaterThanOrEqual(CLOSE_MIN);
  await page.keyboard.press("Tab");
  await expect(form.getByRole("button", { name: "Cancelar" })).toBeFocused();
});

test("021 AC-02 AC-16 with reduced motion the toast does not slide, and at 375 px it spans the viewport minus 32 px", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(MOBILE);
  const form = await openClientForm(page);
  const toast = await raiseCreated(page, form, "enaex-m");
  const translate = await toast.evaluate((element) => getComputedStyle(element).getPropertyValue("--tw-enter-translate-y").trim());
  expect(["", "0", "0px"]).toContain(translate);
  const rect = await toast.boundingBox();
  expect(Math.abs((rect?.width ?? 0) - (MOBILE.width - EDGE * 2))).toBeLessThanOrEqual(1);
});

for (const theme of THEMES) {
  test("021 AC-16 AC-18 no axe violations with a danger toast on screen, " + theme, async ({ page }) => {
    await setThemeCookie(page, theme);
    await page.setViewportSize(DESKTOP);
    const form = await openClientForm(page, 500);
    await createClient(form, "enaex-" + theme);
    await expect(page.locator(DANGER)).toBeVisible();
    await tick(page);
    await page.clock.resume();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, DEFAULT_CUSTOMER_MCP, list, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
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
const PROPOSALS = "/api/v1/change-proposals";
const PROPOSAL_DETAIL_PATH = PROPOSALS + "/" + PROPOSAL_ID;
const CUSTOMER = { id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };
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

async function openClients(page: Page): Promise<void> {
  await openPaused(page, CLIENTS, [{ method: "POST", path: "/api/v1/clients", status: 201, body: CUSTOMER }, ...BASE]);
}

function clientTrigger(page: Page): Locator {
  return page.locator("main header").getByRole("button", { name: "Nuevo cliente" });
}

/** Spec 022: every creation re-opens the "Nuevo cliente" dialog; a save closes it and the toast follows the close. */
async function createClient(page: Page, slug: string): Promise<void> {
  await clientTrigger(page).click();
  const form = page.getByRole("dialog").getByRole("form", { name: CREATE });
  await form.getByLabel("Identificador").fill(slug);
  await form.getByLabel("Nombre").fill(slug);
  await form.getByRole("button", { name: CREATE }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

async function raiseCreated(page: Page, slug: string): Promise<Locator> {
  const count = await page.locator(SUCCESS).count();
  await createClient(page, slug);
  await expect(page.locator(SUCCESS)).toHaveCount(count + 1);
  await tick(page);
  return page.locator(SUCCESS).last();
}

/** 021 AC-16 danger toasts now come from a failing action outside a modal (spec 022 DV-4): approving a proposal answers 500. */
async function revokeFails(page: Page): Promise<void> {
  const pending = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
  await openPaused(page, "/approvals?proposalId=" + PROPOSAL_ID, [
    CUSTOMERS,
    { path: "/api/v1/products", body: list([]) },
    { path: "/api/v1/repositories", body: list([]) },
    { method: "POST", path: PROPOSAL_DETAIL_PATH + "/approve", status: 500, body: problemBody(500) },
    { path: PROPOSAL_DETAIL_PATH, body: pending },
    { path: PROPOSALS, body: list([{ ...PROPOSAL, status: "pending_approval" }]) },
  ]);
  await page.getByLabel("Motivo").fill("Intento fallido");
  await page.getByRole("button", { name: "Aprobar propuesta" }).click();
}

test("021 AC-16 approving a proposal raises a polite success toast with the popover shadow that closes at 5 s", async ({ page }) => {
  const pending = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
  await openPaused(page, "/approvals?proposalId=" + PROPOSAL_ID, [
    CUSTOMERS,
    { path: "/api/v1/products", body: list([]) },
    { path: "/api/v1/repositories", body: list([]) },
    { method: "POST", path: PROPOSAL_DETAIL_PATH + "/approve", body: { ...PROPOSAL, status: "approved", reason: "ok" } },
    { path: PROPOSAL_DETAIL_PATH, body: pending },
    { path: PROPOSALS, body: list([{ ...PROPOSAL, status: "pending_approval" }]) },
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
  await openClients(page);
  const hovered = await raiseCreated(page, "enaex-a");
  await expect(hovered).toContainText(CREATED);
  await hovered.hover();
  await tick(page, AUTO_CLOSE_MS * 2);
  await expect(hovered).toBeVisible();
  await page.mouse.move(0, 0);
  await tick(page, AUTO_CLOSE_MS + FRAME_MS * 4);
  await expect(page.locator(SUCCESS)).toHaveCount(0);
  const focused = await raiseCreated(page, "enaex-b");
  await focused.getByRole("button", { name: "Cerrar aviso" }).focus();
  await tick(page, AUTO_CLOSE_MS * 2);
  await expect(focused).toBeVisible();
});

test("021 AC-16 a 500 on a non-modal action keeps a danger toast that is announced assertively and does not auto-close", async ({ page }) => {
  await revokeFails(page);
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
  await openClients(page);
  for (const slug of ["t-1", "t-2", "t-3", "t-4"]) {
    await createClient(page, slug);
    await tick(page);
    await expect(clientTrigger(page)).toBeFocused();
  }
  await expect(page.locator(SUCCESS + "[data-state='open']")).toHaveCount(MAX_OPEN);
  const close = await page.locator(SUCCESS).last().getByRole("button", { name: "Cerrar aviso" }).boundingBox();
  expect(close?.width ?? 0).toBeGreaterThanOrEqual(CLOSE_MIN);
  expect(close?.height ?? 0).toBeGreaterThanOrEqual(CLOSE_MIN);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest("li[data-tone]") ?? null)).toBeNull();
});

test("021 AC-02 AC-16 with reduced motion the toast does not slide, and at 375 px it spans the viewport minus 32 px", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(MOBILE);
  await openClients(page);
  const toast = await raiseCreated(page, "enaex-m");
  const translate = await toast.evaluate((element) => getComputedStyle(element).getPropertyValue("--tw-enter-translate-y").trim());
  expect(["", "0", "0px"]).toContain(translate);
  const rect = await toast.boundingBox();
  expect(Math.abs((rect?.width ?? 0) - (MOBILE.width - EDGE * 2))).toBeLessThanOrEqual(1);
});

for (const theme of THEMES) {
  test("021 AC-16 AC-18 no axe violations with a danger toast on screen, " + theme, async ({ page }) => {
    await setThemeCookie(page, theme);
    await page.setViewportSize(DESKTOP);
    await revokeFails(page);
    await expect(page.locator(DANGER)).toBeVisible();
    await tick(page);
    await page.clock.resume();
    // The confirmation fades out before it unmounts; audit the toast once it is gone.
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

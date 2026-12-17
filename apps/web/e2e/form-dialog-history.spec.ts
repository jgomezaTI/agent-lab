import { expect, test, type Dialog, type Locator, type Page } from "@playwright/test";
import { CUSTOMER_ID, STAMP } from "./api-mock.ts";
import { DESKTOP } from "./layout-helpers.ts";
import { formCase, historyMove, navTo, openForm, PROPOSALS, visit } from "./form-dialog-fixtures.ts";
import { list } from "./api-mock.ts";
import { PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";

/**
 * Spec 022 T055 (D-10, FR-010, AC-07, SC-003): a browser Back/Forward with a dirty form dialog asks with the same
 * discard confirmation; a clean one lets the move through. Run with --workers=1. Saving and reload: form-dialog-history-save.spec.ts.
 */
const F1 = formCase("F1");
const DISCARD = "¿Descartar los cambios?";
const KEEP = "Seguir editando";
const CLIENTS = /\/clients$/u;
const VAULT = /\/vault$/u;
const FIELD = "Identificador";

function confirmation(page: Page): Locator {
  return page.getByRole("alertdialog", { name: DISCARD });
}

/** /vault (or `from`) then /clients by the sidebar, then "Nuevo cliente" with a typed value when `isDirty`. */
async function dirtyClients(page: Page, isDirty = true, from: readonly string[] = ["/vault"]): Promise<Locator> {
  await visit(page, [...from, "/clients"]);
  const dialog = await openForm(page, F1);
  if (isDirty) await dialog.getByLabel(FIELD, { exact: true }).fill("habitat");
  return dialog;
}

async function keep(page: Page): Promise<void> {
  await confirmation(page).getByRole("button", { name: KEEP }).first().click();
  await expect(confirmation(page)).toHaveCount(0);
}

async function discard(page: Page): Promise<void> {
  await confirmation(page).getByRole("button", { name: "Descartar" }).click();
}

async function focusInside(dialog: Locator): Promise<void> {
  await expect.poll(() => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
}

test.describe("022 T055 Back/Forward guard", () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize(DESKTOP); });

  test("022 D-10 022 AC-07 dirty + Back asks; Seguir editando restores /clients with the values and focus in the form", async ({ page }) => {
    const dialog = await dirtyClients(page);
    await historyMove(page, "back");
    await expect(confirmation(page)).toBeVisible();
    await expect(confirmation(page).getByRole("button", { name: KEEP }).first()).toBeFocused();
    await keep(page);
    await expect(page).toHaveURL(CLIENTS);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(FIELD, { exact: true })).toHaveValue("habitat");
    await focusInside(dialog);
  });

  test("022 D-10 022 AC-07 dirty + Back, Descartar lands on /vault; reopening on /clients is empty", async ({ page }) => {
    await dirtyClients(page);
    await historyMove(page, "back");
    await discard(page);
    await expect(page).toHaveURL(VAULT);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await navTo(page, "/clients");
    const dialog = await openForm(page, F1);
    await expect(dialog.getByLabel(FIELD, { exact: true })).toHaveValue("");
  });

  test("022 D-10 022 AC-07 dirty + Forward asks; Seguir editando keeps the values, Descartar lands on /vault", async ({ page }) => {
    await visit(page, ["/clients", "/vault"]);
    await historyMove(page, "back");
    await expect(page).toHaveURL(CLIENTS);
    const dialog = await openForm(page, F1);
    await dialog.getByLabel(FIELD, { exact: true }).fill("habitat");
    await historyMove(page, "forward");
    await keep(page);
    await expect(page).toHaveURL(CLIENTS);
    await expect(dialog.getByLabel(FIELD, { exact: true })).toHaveValue("habitat");
    await historyMove(page, "forward");
    await discard(page);
    await expect(page).toHaveURL(VAULT);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("022 D-10 clean + Back and clean + Forward move without asking and the dialog goes", async ({ page }) => {
    await dirtyClients(page, false);
    await historyMove(page, "back");
    await expect(page).toHaveURL(VAULT);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(confirmation(page)).toHaveCount(0);
    await historyMove(page, "forward");
    await expect(page).toHaveURL(CLIENTS);
    await openForm(page, F1);
    await historyMove(page, "back");
    await expect(page).toHaveURL(VAULT);
    await historyMove(page, "forward");
    await expect(page).toHaveURL(CLIENTS);
    await openForm(page, F1);
    await page.evaluate(() => { history.go(-1); });
    await expect(page).toHaveURL(VAULT);
    await historyMove(page, "forward");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(confirmation(page)).toHaveCount(0);
  });

  test("022 D-10 same page: Back from ?proposalId closes a clean Nueva propuesta and asks for a dirty one", async ({ page }) => {
    const f8 = formCase("F8");
    await visit(page, ["/mcp-factory"], [{ path: PROPOSALS + "/" + PROPOSAL_ID, body: PROPOSAL_DETAIL }, { path: PROPOSALS, body: list([PROPOSAL]) }]);
    await page.getByRole("button", { name: "Ver detalle" }).click();
    await expect(page).toHaveURL(/proposalId=/u);
    await openForm(page, f8);
    await historyMove(page, "back");
    await expect(page).not.toHaveURL(/proposalId=/u);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(confirmation(page)).toHaveCount(0);
    await historyMove(page, "forward");
    await expect(page).toHaveURL(/proposalId=/u);
    const dialog = await openForm(page, f8);
    await dialog.getByLabel(f8.typed, { exact: true }).fill("Listar usuarios");
    await historyMove(page, "back");
    await expect(confirmation(page)).toBeVisible();
    await keep(page);
    await expect(page).toHaveURL(/proposalId=/u);
    await expect(dialog).toBeVisible();
  });

  test("022 D-10 Escape then Back shows a single confirmation and Descartar navigates", async ({ page }) => {
    await dirtyClients(page);
    await page.keyboard.press("Escape");
    await expect(confirmation(page)).toBeVisible();
    await historyMove(page, "back");
    await expect(confirmation(page)).toHaveCount(1);
    await discard(page);
    await expect(page).toHaveURL(VAULT);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("022 D-10 Back twice while the confirmation is open, then Seguir editando restores /clients", async ({ page }) => {
    const dialog = await dirtyClients(page, true, ["/integrations", "/vault"]);
    await historyMove(page, "back");
    await expect(confirmation(page)).toBeVisible();
    await historyMove(page, "back");
    await expect(confirmation(page)).toHaveCount(1);
    await keep(page);
    await expect(page).toHaveURL(CLIENTS);
    await expect(dialog.getByLabel(FIELD, { exact: true })).toHaveValue("habitat");
  });

  test("022 D-10 a 401 shows the login page with no confirmation and no native prompt", async ({ page }) => {
    const prompts: Dialog[] = [];
    page.on("dialog", (dialog) => { prompts.push(dialog); void dialog.dismiss(); });
    await page.clock.install({ time: new Date(STAMP) });
    await dirtyClients(page);
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ type: "about:blank", title: "Unauthorized", status: 401, instance: "/", correlationId: CUSTOMER_ID }) }));
    await page.clock.fastForward("02:00");
    await page.evaluate(() => { window.dispatchEvent(new Event("visibilitychange")); });
    await expect(page.getByRole("heading", { level: 1, name: "Ingresar" })).toBeVisible();
    await expect(confirmation(page)).toHaveCount(0);
    expect(prompts).toHaveLength(0);
  });
});

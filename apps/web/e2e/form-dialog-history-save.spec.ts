import { expect, test, type Dialog, type Locator, type Page } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, STAMP } from "./api-mock.ts";
import { DESKTOP } from "./layout-helpers.ts";
import { delayPost, F8_DATA, gate, fillProposal, formCase, historyMove, openForm, PROPOSALS, visit } from "./form-dialog-fixtures.ts";
import { apiCalls, problemBody } from "./pattern-fixtures.ts";
import { PROPOSAL } from "./proposal-fixtures.ts";

/**
 * Spec 022 T055 (D-10, FR-012, FR-013, AC-10; Javier 2026-12-16 16:56): Back/Forward while saving waits for the save;
 * success shows the toast and then moves, failure stays with the values and the inline error. Reload or tab close with a
 * dirty or saving dialog shows the native beforeunload prompt. Run with --workers=1.
 */
const F1 = formCase("F1");
const CLIENTS_API = "/api/v1/clients";
const CLIENTS = /\/clients$/u;
const CREATED = { id: CUSTOMER_ID, slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };
const SAVE_MS = 800;
const BUSY = "Guardando…";
const TOAST = "li[data-tone='success']";
const CLIENTS_TITLE = "Clientes y Repositorios";
const CLIENT_CREATED = "Cliente creado";

/** Types like a person (click + keyboard), so the page has the user activation beforeunload needs. */
async function typeCustomer(dialog: Locator): Promise<void> {
  await dialog.getByLabel("Identificador", { exact: true }).click();
  await dialog.page().keyboard.type("habitat");
  await dialog.getByLabel("Nombre", { exact: true }).fill("Habitat");
}

/** Submits "Nuevo cliente" with a POST held until `release` is called (after an 800 ms floor), so each step runs while saving. */
async function savingClients(page: Page, from: readonly string[], status: number): Promise<{ readonly dialog: Locator; readonly release: () => void }> {
  await visit(page, [...from, "/clients"]);
  const held = gate();
  await delayPost(page, CLIENTS_API, { status, body: status === 201 ? CREATED : problemBody(status), delayMs: SAVE_MS, until: held.opened });
  const dialog = await openForm(page, F1);
  await typeCustomer(dialog);
  await dialog.getByRole("button", { name: "Crear cliente" }).click();
  await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
  return { dialog, release: held.open };
}

function prompts(page: Page): Dialog[] {
  const seen: Dialog[] = [];
  page.on("dialog", (dialog) => { seen.push(dialog); void dialog.dismiss(); });
  return seen;
}

test.describe("022 T055 Back/Forward while saving and reload", () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize(DESKTOP); });

  test("022 D-10 Back while saving waits; after the 201 the toast shows and it lands on /vault with one POST", async ({ page }) => {
    const calls = apiCalls(page, CLIENTS_API);
    const { dialog, release } = await savingClients(page, ["/vault"], 201);
    await historyMove(page, "back");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
    await expect(page.locator("main h1")).toHaveText(CLIENTS_TITLE);
    release();
    await expect(page.locator(TOAST)).toContainText(CLIENT_CREATED);
    await expect(page).toHaveURL(/\/vault$/u);
    await expect(page.getByRole("heading", { level: 1, name: "Bóveda de Secretos" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
  });

  test("022 D-10 F8 Back while saving lands on the previous entry and pushes no ?proposalId entry", async ({ page }) => {
    const f8 = formCase("F8");
    await visit(page, ["/vault", "/mcp-factory"], F8_DATA);
    const held = gate();
    await delayPost(page, PROPOSALS, { status: 202, body: PROPOSAL, delayMs: SAVE_MS, until: held.opened });
    const dialog = await openForm(page, f8);
    await fillProposal(dialog);
    const entries = await page.evaluate(() => history.length);
    await dialog.getByRole("button", { name: "Generar propuesta" }).click();
    await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
    await historyMove(page, "back");
    await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
    held.open();
    await expect(page.locator(TOAST)).toContainText("Propuesta creada");
    await expect(page).toHaveURL(/\/vault$/u);
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await historyMove(page, "forward");
    await expect(page).toHaveURL(/\/mcp-factory$/u);
  });

  test("022 D-10 022 AC-10 Back while saving, failure: stays on /clients with the values, the inline error and no danger toast", async ({ page }) => {
    const { dialog, release } = await savingClients(page, ["/vault"], 422);
    await historyMove(page, "back");
    await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
    release();
    await expect(dialog.getByText("Revisa los datos ingresados.")).toBeVisible();
    await expect(page).toHaveURL(CLIENTS);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Identificador", { exact: true })).toHaveValue("habitat");
    await expect(page.locator("li[data-tone='danger']")).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  for (const status of [201, 500] as const) {
    test("022 D-10 Back twice while saving, " + String(status) + ": " + (status === 201 ? "lands two entries back" : "stays on /clients"), async ({ page }) => {
      const { dialog, release } = await savingClients(page, ["/integrations", "/vault"], status);
      await historyMove(page, "back");
      await historyMove(page, "back");
      await expect(dialog.getByRole("button", { name: BUSY })).toBeVisible();
      release();
      if (status === 201) {
        await expect(page.locator(TOAST)).toContainText(CLIENT_CREATED);
        await expect(page).toHaveURL(/\/integrations$/u);
        await expect(page.getByRole("dialog")).toHaveCount(0);
      } else {
        await expect(dialog.getByText("Ocurrió un problema en el servidor. Intenta de nuevo.")).toBeVisible();
        await expect(page).toHaveURL(CLIENTS);
        await expect(dialog.getByLabel("Identificador", { exact: true })).toHaveValue("habitat");
      }
    });
  }

  test("022 D-10 reload with a dirty dialog shows the native prompt; dismissing keeps the dialog and values", async ({ page }) => {
    const seen = prompts(page);
    await visit(page, ["/clients"]);
    const dialog = await openForm(page, F1);
    await typeCustomer(dialog);
    await page.evaluate(() => { location.reload(); });
    await expect.poll(() => seen.map((prompt) => prompt.type())).toEqual(["beforeunload"]);
    await expect(page).toHaveURL(CLIENTS);
    await expect(dialog.getByLabel("Identificador", { exact: true })).toHaveValue("habitat");
  });

  test("022 D-10 reload with a clean open dialog, or with no dialog, shows no prompt", async ({ page }) => {
    const seen = prompts(page);
    await visit(page, ["/clients"]);
    const dialog = await openForm(page, F1);
    await dialog.getByLabel("Identificador", { exact: true }).click();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: CLIENTS_TITLE })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("heading", { level: 1 }).click();
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: CLIENTS_TITLE })).toBeVisible();
    expect(seen).toHaveLength(0);
  });

  test("022 D-10 reload while saving shows the native prompt", async ({ page }) => {
    const seen = prompts(page);
    const { dialog, release } = await savingClients(page, [], 201);
    await page.evaluate(() => { location.reload(); });
    await expect.poll(() => seen.map((prompt) => prompt.type())).toEqual(["beforeunload"]);
    release();
    await expect(page.locator(TOAST)).toContainText(CLIENT_CREATED);
    await expect(dialog).toHaveCount(0);
  });

  test("022 D-10 AC-19 F8 success with no held move opens ?proposalId without any confirmation", async ({ page }) => {
    const seen = prompts(page);
    const f8 = formCase("F8");
    await visit(page, ["/mcp-factory"], F8_DATA);
    const dialog = await openForm(page, f8);
    await fillProposal(dialog);
    await dialog.getByRole("button", { name: "Generar propuesta" }).click();
    await expect(page).toHaveURL(/proposalId=/u);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(seen).toHaveLength(0);
  });
});

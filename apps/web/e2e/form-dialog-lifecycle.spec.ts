import { expect, test, type Locator, type Page } from "@playwright/test";
import { CUSTOMER_ID, STAMP } from "./api-mock.ts";
import { DESKTOP } from "./layout-helpers.ts";
import { F8_DATA, fillProposal, formCase, openForm, openPage, triggerOf } from "./form-dialog-fixtures.ts";
import { apiCalls, problemBody, REPOSITORY, SECRET, SECRETS } from "./pattern-fixtures.ts";
import { PROPOSAL_ID } from "./proposal-fixtures.ts";

/** Spec 022 T052: pending state, failures kept inline, success toast after the close and focus return (split from form-dialog.spec.ts for the 300-line cap). */
const CLIENTS_API = "/api/v1/clients";
const CREATE_CLIENT = "Crear cliente";
const CUSTOMER_BODY = { id: CUSTOMER_ID, slug: "habitat", displayName: "Habitat", status: "active", createdAt: STAMP, deletedAt: null };
const TOASTS = /^Avisos/u;
const DANGER_TOAST = "li[data-tone='danger']";

/** Answers the form's POST after `delayMs` with `status` (registered after mockApi, so it runs first). */
async function delayPost(page: Page, path: string, response: { readonly status: number; readonly body: unknown; readonly delayMs?: number }): Promise<void> {
  await page.route("**" + path, async (route) => {
    if (route.request().method() !== "POST") {
      await route.fallback();
      return;
    }
    await new Promise((resolve) => { setTimeout(resolve, response.delayMs ?? 0); });
    await route.fulfill({ status: response.status, contentType: "application/json", body: JSON.stringify(response.body) });
  });
}

async function fillCustomer(dialog: Locator): Promise<void> {
  await dialog.getByLabel("Identificador", { exact: true }).fill("habitat");
  await dialog.getByLabel("Nombre", { exact: true }).fill("Habitat");
}

test.describe("022 T052 submit lifecycle", () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize(DESKTOP); });

  test("022 AC-09 AC-16 while saving the submit is aria-disabled with Guardando…, a second click, Enter and Escape do nothing; then it closes and the toast follows", async ({ page }) => {
    const form = formCase("F1");
    const calls = apiCalls(page, CLIENTS_API);
    await openPage(page, form);
    await delayPost(page, CLIENTS_API, { status: 201, body: CUSTOMER_BODY, delayMs: 800 });
    const dialog = await openForm(page, form);
    await fillCustomer(dialog);
    await dialog.getByRole("button", { name: CREATE_CLIENT }).click();
    const busy = dialog.getByRole("button", { name: "Guardando…" });
    await expect(busy).toHaveAttribute("aria-disabled", "true");
    await busy.click();
    await dialog.getByLabel("Nombre", { exact: true }).press("Enter");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: TOASTS }).getByText("Cliente creado")).toBeVisible();
    await expect(triggerOf(page, form)).toBeFocused();
    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
  });

  const FAILURES = [
    { status: 422, text: "Revisa los datos ingresados." },
    { status: 409, text: "Ya existe un registro con esos datos." },
    { status: 500, text: "Ocurrió un problema en el servidor. Intenta de nuevo." },
  ] as const;

  for (const failure of FAILURES) {
    test("022 AC-10 AC-11 DV-4 a " + String(failure.status) + " keeps the dialog open with the values and the inline text, and raises no danger toast", async ({ page }) => {
      const form = formCase("F1");
      const calls = apiCalls(page, CLIENTS_API);
      await openPage(page, form, { extra: [{ method: "POST", path: CLIENTS_API, status: failure.status, body: problemBody(failure.status) }] });
      const dialog = await openForm(page, form);
      await fillCustomer(dialog);
      await dialog.getByRole("button", { name: CREATE_CLIENT }).click();
      await expect(dialog.getByRole("alert")).toHaveText(failure.text);
      await expect(dialog.getByLabel("Identificador", { exact: true })).toHaveValue("habitat");
      await expect(dialog.getByLabel("Nombre", { exact: true })).toHaveValue("Habitat");
      await expect(page.locator(DANGER_TOAST)).toHaveCount(0);
      expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
    });
  }

  test("022 AC-11 AC-16 after a failure a successful retry closes the dialog and the next open shows no error", async ({ page }) => {
    const form = formCase("F1");
    await openPage(page, form);
    let attempts = 0;
    await page.route("**" + CLIENTS_API, async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      attempts += 1;
      const status = attempts === 1 ? 500 : 201;
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status === 201 ? CUSTOMER_BODY : problemBody(500)) });
    });
    let dialog = await openForm(page, form);
    await fillCustomer(dialog);
    await dialog.getByRole("button", { name: CREATE_CLIENT }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await dialog.getByRole("button", { name: CREATE_CLIENT }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    dialog = await openForm(page, form);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByLabel("Identificador", { exact: true })).toHaveValue("");
  });

  test("022 AC-17 F2 saves from the row menu and focus returns to that row's Acciones button", async ({ page }) => {
    const form = formCase("F2");
    const product = { id: REPOSITORY.productId, customerId: CUSTOMER_ID, slug: "lms", displayName: "LMS", stackType: "moodle5-portal", createdAt: STAMP, deletedAt: null };
    await openPage(page, form);
    await delayPost(page, "/api/v1/products", { status: 201, body: product });
    const dialog = await openForm(page, form);
    await expect(dialog.getByLabel("Cliente", { exact: true })).toHaveValue(CUSTOMER_ID);
    await dialog.getByLabel("Identificador", { exact: true }).fill("lms");
    await dialog.getByLabel("Nombre", { exact: true }).fill("LMS");
    await dialog.getByRole("button", { name: "Crear producto" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: TOASTS }).getByText("Producto creado")).toBeVisible();
    await expect(triggerOf(page, form)).toBeFocused();
  });

  test("022 AC-18 F5 rotates from the row menu, closes, raises Secreto rotado and focus returns to the row", async ({ page }) => {
    const form = formCase("F5");
    await openPage(page, form, { extra: [{ method: "POST", path: SECRETS + "/" + SECRET.id + "/rotate", body: { ...SECRET, version: 2 } }] });
    const dialog = await openForm(page, form);
    await dialog.getByLabel("Nuevo valor", { exact: true }).fill("ghp_rotated_value_for_e2e");
    await dialog.getByRole("button", { name: "Rotar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: TOASTS }).getByText("Secreto rotado")).toBeVisible();
    await expect(triggerOf(page, form)).toBeFocused();
  });

  test("022 AC-19 F8 a saved proposal closes the dialog, then its detail opens and focus returns to the trigger", async ({ page }) => {
    const form = formCase("F8");
    await openPage(page, form, { extra: F8_DATA });
    const dialog = await openForm(page, form);
    await fillProposal(dialog);
    await dialog.getByRole("button", { name: "Generar propuesta" }).click();
    await expect(page.getByRole("dialog", { name: form.title })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp("proposalId=" + PROPOSAL_ID, "u"));
    await expect(page.getByRole("region", { name: TOASTS }).getByText("Propuesta creada")).toBeVisible();
    await expect(triggerOf(page, form)).toBeFocused();
  });

  test("022 AC-05 AC-16 F4 opens from the empty state, saves and hands focus back to that button", async ({ page }) => {
    const form = formCase("F4");
    await openPage(page, form);
    // Mocked with page.route: an extra route on the same path would replace the helper's empty GET list.
    await delayPost(page, SECRETS, { status: 201, body: SECRET });
    const cta = page.locator("main").getByRole("button", { name: form.title, exact: true }).nth(1);
    await cta.click();
    const dialog = page.getByRole("dialog", { name: form.title });
    await dialog.getByLabel("Cliente", { exact: true }).selectOption(CUSTOMER_ID);
    await dialog.getByLabel("Nombre", { exact: true }).fill(SECRET.name);
    await dialog.getByLabel("Valor", { exact: true }).fill("ghp_value_for_e2e");
    await dialog.getByRole("button", { name: "Guardar secreto" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: TOASTS }).getByText("Secreto creado")).toBeVisible();
    await expect(cta).toBeFocused();
  });
});

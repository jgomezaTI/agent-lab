import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMERS, list, mockApi } from "./api-mock.ts";
import { apiCalls, REPOSITORY, SECRET, SECRET_NAME, SECRETS } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 019 T016: tables of Bóveda and Clientes (rows, sort, filters, counts, pager, row menu, axe). */
const MENU = "Acciones para " + SECRET_NAME;
const REVOKE = "Revocar";
const CLEAR = "Limpiar filtros";
const ROTATE = "Rotar";
const NEW_VALUE = "Nuevo valor";
const ROTATED = "ghp_rotated_value_for_e2e";
const REPOSITORIES = "/api/v1/repositories";

test("019 AC-02 AC-03 sorting and filtering the vault send only accepted parameters", async ({ page }) => {
  const calls = apiCalls(page, SECRETS);
  await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText(SECRET_NAME)).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Nombre/u })).toHaveAttribute("aria-sort", "ascending");
  await expect(page.getByText("ascendente")).toHaveClass(/sr-only/u);
  await page.getByRole("button", { name: /Nombre/u }).click();
  await expect.poll(() => calls.filter((call) => call.includes("order=desc")).length).toBe(1);
  await expect(page.getByRole("columnheader", { name: /Nombre/u })).toHaveAttribute("aria-sort", "descending");
  await expect(page.getByRole("button", { name: CLEAR })).toHaveCount(0);
  await page.getByLabel("Estado").selectOption("revoked");
  await expect.poll(() => calls.some((call) => call.includes("status=revoked"))).toBe(true);
  await page.getByRole("button", { name: CLEAR }).click();
  await expect(page.getByRole("button", { name: CLEAR })).toHaveCount(0);
  await expect(page.getByText(/Mostrando 1-1 de 1/u)).toBeVisible();
});

test("019 AC-05 AC-09 AC-11 keyboard only: row menu, confirm revoke once, cancel sends nothing", async ({ page }) => {
  const calls = apiCalls(page, SECRETS);
  await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, { method: "DELETE", path: SECRETS + "/" + SECRET.id, body: { ...SECRET, status: "revoked" } }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  const trigger = page.getByRole("button", { name: MENU });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText([ROTATE, "Probar conexión", REVOKE]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: REVOKE }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancelar" }).first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(calls.filter((call) => call.startsWith("DELETE"))).toEqual([]);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitem", { name: REVOKE }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("alertdialog").getByRole("button", { name: REVOKE }).click();
  await expect.poll(() => calls.filter((call) => call.startsWith("DELETE")).length).toBe(1);
});

test("019 AC-05 by mouse: Rotar opens an inline section with the label above the field and posts once", async ({ page }) => {
  const calls = apiCalls(page, SECRETS);
  await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, { method: "POST", path: SECRETS + "/" + SECRET.id + "/rotate", body: { ...SECRET, version: 2 } }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText(SECRET_NAME)).toBeVisible();
  await expect(page.getByLabel(NEW_VALUE)).toHaveCount(0);
  await page.getByRole("button", { name: MENU }).click();
  await page.getByRole("menuitem", { name: ROTATE }).click();
  const section = page.getByRole("region", { name: "Rotar " + SECRET_NAME });
  await expect(section).toBeVisible();
  const label = await section.getByText(NEW_VALUE).boundingBox();
  const field = await section.getByLabel(NEW_VALUE).boundingBox();
  expect(label !== null && field !== null && label.y + label.height <= field.y).toBe(true);
  // The closing menu hides the rest of the page with aria-hidden until its exit finishes; audit after it is gone.
  await expect(page.locator("[data-aria-hidden='true']")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await section.getByLabel(NEW_VALUE).fill(ROTATED);
  await section.getByRole("button", { name: ROTATE }).click();
  await expect.poll(() => calls.filter((call) => call.endsWith("/rotate")).length).toBe(1);
  await expect(section).toHaveCount(0);
  await expect(page.getByText(ROTATED)).toHaveCount(0);
});

test("019 AC-01 AC-03 AC-04 Clientes: rows, debounced search, counts and pager without axe violations", async ({ page }) => {
  const repositories = apiCalls(page, REPOSITORIES);
  const customers = apiCalls(page, "/api/v1/clients");
  await mockApi(page, [{ path: REPOSITORIES, body: { items: [REPOSITORY], page: 1, pageSize: 20, total: 45 } }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/clients");
  await expect(page.getByRole("cell", { name: REPOSITORY.gitUrl })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Enaex", exact: true })).toBeVisible();
  await expect(page.getByText(/Mostrando 1-20 de 45/u)).toBeVisible();
  await expect(page.getByText(/Página 1 de 3/u)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect.poll(() => repositories.some((call) => call.includes("page=2"))).toBe(true);
  await page.getByLabel("Buscar cliente").fill("ena");
  await expect.poll(() => customers.filter((call) => call.includes("q=ena")).length).toBe(1);
  expect(customers.some((call) => /q=e(?:&|$)/u.test(call))).toBe(false);
});

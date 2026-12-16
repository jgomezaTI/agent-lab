import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, type MockRoute } from "./api-mock.ts";
import { apiCalls, CONNECTION, problemBody, RULE, SECRET, SECRET_NAME, SECRETS } from "./pattern-fixtures.ts";
import { COMPLIANCE, PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 019 T044: the eight inline creation sections, vault form errors, 409 and refresh, four confirmations. */
const CLIENTS = "/clients";
const INTEGRATIONS = "/integrations";
const REJECT = "Rechazar propuesta";
const FORMS = [
  { path: CLIENTS, label: "Nuevo cliente", id: "create-customer" },
  { path: CLIENTS, label: "Nuevo repositorio", id: "create-repository" },
  { path: "/vault", label: "Nuevo secreto", id: "create-secret" },
  { path: INTEGRATIONS, label: "Nueva conexión Jira", id: "create-jira-connection" },
  { path: INTEGRATIONS, label: "Nueva regla de enrutamiento", id: "create-routing-rule" },
  { path: "/mcp-tools", label: "Registrar servidor de conocimiento", id: "create-knowledge-server" },
  { path: "/mcp-factory", label: "Nueva propuesta", id: "create-proposal" },
] as const;
const FIELD = "input, select, textarea";
const HIDE = "Ocultar";
const SAVE = "Guardar secreto";
const BASE: readonly MockRoute[] = [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS];

for (const form of FORMS) {
  test("019 AC-08 " + form.label + " expands inline from every trigger, focuses its first field and collapses", async ({ page }) => {
    await mockApi(page, BASE);
    await page.goto(form.path);
    const section = page.locator("#" + form.id);
    await expect(section).toBeHidden();
    const triggers = page.locator("[aria-controls='" + form.id + "']");
    await expect(triggers.first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    const count = await triggers.count();
    for (let index = 0; index < count; index += 1) {
      const trigger = triggers.nth(index);
      await trigger.click();
      await expect(section).toBeVisible();
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      await expect(section.locator(FIELD).first()).toBeFocused();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await section.getByRole("button", { name: HIDE }).click();
      await expect(section).toBeHidden();
      await expect(trigger).toBeFocused();
    }
  });
}

test("019 AC-08 020 AC-13 Nuevo producto opens from the client's row menu, focuses its first field and hands focus back to the row button", async ({ page }) => {
  await mockApi(page, BASE);
  await page.goto(CLIENTS);
  const section = page.locator("#create-product");
  await expect(section).toBeHidden();
  const trigger = page.getByRole("button", { name: "Acciones para Enaex" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Nuevo producto" }).click();
  await expect(section).toBeVisible();
  await expect(section.locator(FIELD).first()).toBeFocused();
  await section.getByRole("button", { name: HIDE }).click();
  await expect(section).toBeHidden();
  await expect(trigger).toBeFocused();
});

async function openSecretForm(page: Page): Promise<ReturnType<Page["locator"]>> {
  await page.goto("/vault");
  await page.locator("main header").getByRole("button", { name: "Nuevo secreto" }).click();
  const section = page.locator("#create-secret");
  await expect(section).toBeVisible();
  return section;
}

async function fillSecret(section: ReturnType<Page["locator"]>): Promise<void> {
  await section.getByLabel("Cliente").selectOption(CUSTOMER_ID);
  await section.getByLabel("Nombre").fill(SECRET_NAME);
  await section.getByLabel("Valor", { exact: true }).fill("ghp_value_for_e2e");
}

test("019 AC-08 the secret form shows es-CL errors inline, focuses the first invalid field and reports a 409", async ({ page }) => {
  await mockApi(page, [{ method: "POST", path: SECRETS, status: 409, body: problemBody(409) }, ...BASE]);
  const section = await openSecretForm(page);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(section.getByRole("alert")).toHaveText("Revisa los campos marcados.");
  await expect(section.getByLabel("Cliente")).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await fillSecret(section);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(section.getByRole("alert")).toHaveText("No se pudo guardar. Revisa los datos o tus permisos.");
  await expect(page.getByText("Conflict", { exact: true })).toHaveCount(0);
});

test("019 AC-08 021 AC-16 a saved secret raises the success toast and the list refreshes", async ({ page }) => {
  const calls = apiCalls(page, SECRETS);
  await mockApi(page, [{ method: "POST", path: SECRETS, status: 201, body: SECRET }, ...BASE]);
  const section = await openSecretForm(page);
  const listed = calls.filter((call) => call.startsWith("GET")).length;
  await fillSecret(section);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(page.getByRole("region", { name: /^Avisos/ }).getByText("Secreto creado")).toBeVisible();
  await expect(section.getByRole("status")).toHaveCount(0);
  await expect.poll(() => calls.filter((call) => call.startsWith("GET")).length).toBeGreaterThan(listed);
  expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
});

const CONFIRMATIONS = [
  { name: "delete connection", path: INTEGRATIONS, menu: "Acciones para " + CONNECTION.siteUrl, trigger: "Eliminar conexión", confirm: "Eliminar conexión", method: "DELETE", url: "/api/v1/integrations/jira/connections/" + CONNECTION.id, body: CONNECTION },
  { name: "delete rule", path: INTEGRATIONS, menu: "Acciones para LMS · agentlab", trigger: "Eliminar regla", confirm: "Eliminar regla", method: "DELETE", url: "/api/v1/integrations/jira/routing-rules/" + RULE.id, body: RULE },
] as const;

for (const item of CONFIRMATIONS) {
  test("019 AC-09 " + item.name + " asks once: Cancelar sends nothing, confirming sends one request", async ({ page }) => {
    const calls = apiCalls(page, item.url);
    await mockApi(page, [
      { method: item.method, path: item.url, body: item.body },
      { path: "/api/v1/integrations/jira/connections", body: list([CONNECTION]) },
      { path: "/api/v1/integrations/jira/routing-rules", body: list([RULE]) },
      ...BASE,
    ]);
    await page.goto(item.path);
    await page.getByRole("button", { name: item.menu }).click();
    await page.getByRole("menuitem", { name: item.trigger }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancelar" }).first().click();
    await expect(dialog).toHaveCount(0);
    expect(calls).toEqual([]);
    await page.getByRole("button", { name: item.menu }).click();
    await page.getByRole("menuitem", { name: item.trigger }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: item.confirm }).click();
    await expect.poll(() => calls.filter((call) => call.startsWith(item.method)).length).toBe(1);
  });
}

test("019 AC-09 rejecting a proposal keeps the reason, asks once and posts it once", async ({ page }) => {
  const reject = "/api/v1/change-proposals/" + PROPOSAL_ID + "/reject";
  const calls = apiCalls(page, reject);
  const pending = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
  await mockApi(page, [
    { method: "POST", path: reject, body: { ...PROPOSAL, status: "rejected", reason: "No cumple" } },
    { path: "/api/v1/change-proposals/" + PROPOSAL_ID, body: pending },
    { path: "/api/v1/change-proposals", body: list([{ ...PROPOSAL, status: "pending_approval" }]) },
    ...BASE,
  ]);
  await page.goto("/approvals?proposalId=" + PROPOSAL_ID);
  await page.getByLabel("Motivo").fill("No cumple");
  await page.getByRole("button", { name: REJECT }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(calls).toEqual([]);
  await expect(page.getByLabel("Motivo")).toHaveValue("No cumple");
  await page.getByRole("button", { name: REJECT }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: REJECT }).click();
  await expect.poll(() => calls.length).toBe(1);
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, type MockRoute } from "./api-mock.ts";
import { apiCalls, CONNECTION, problemBody, RULE, SECRET, SECRET_NAME, SECRETS } from "./pattern-fixtures.ts";
import { COMPLIANCE, PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

/**
 * Spec 019 T044 and spec 022: creation forms open in a modal dialog ("DIALOG_FORMS"); the ones not migrated yet are
 * still inline sections ("SECTION_FORMS"). Vault form errors, 409 and refresh, four confirmations.
 */
const CLIENTS = "/clients";
const INTEGRATIONS = "/integrations";
const REJECT = "Rechazar propuesta";
const SECTION_FORMS = [
  { path: INTEGRATIONS, label: "Nueva conexión Jira", id: "create-jira-connection" },
  { path: INTEGRATIONS, label: "Nueva regla de enrutamiento", id: "create-routing-rule" },
  { path: "/mcp-tools", label: "Registrar servidor de conocimiento", id: "create-knowledge-server" },
  { path: "/mcp-factory", label: "Nueva propuesta", id: "create-proposal" },
] as const;
const FIELD = "input, select, textarea";
const NEW_REPOSITORY = "Nuevo repositorio";
const NEW_SECRET = "Nuevo secreto";
const HIDE = "Ocultar";
const SAVE = "Guardar secreto";
const BASE: readonly MockRoute[] = [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS];

for (const form of SECTION_FORMS) {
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

interface DialogForm {
  readonly path: string;
  readonly label: string;
  readonly submit: string;
  readonly post: string;
  readonly body: unknown;
  readonly toast: string;
  readonly fill: readonly (readonly [string, string])[];
}

/** Opened and closed from every trigger; saving is covered by the unit tests (the selects need product mocks). */
const OPEN_ONLY_DIALOGS: readonly Pick<DialogForm, "path" | "label">[] = [{ path: CLIENTS, label: NEW_REPOSITORY }, { path: "/vault", label: NEW_SECRET }];

const DIALOG_FORMS: readonly DialogForm[] = [
  {
    path: CLIENTS,
    label: "Nuevo cliente",
    submit: "Crear cliente",
    post: "/api/v1/clients",
    body: { id: CUSTOMER_ID, slug: "habitat", displayName: "Habitat", status: "active", createdAt: "2026-12-10T15:00:00.000Z", deletedAt: null },
    toast: "Cliente creado",
    fill: [["Identificador", "habitat"], ["Nombre", "Habitat"]],
  },
];

for (const form of [...DIALOG_FORMS, ...OPEN_ONLY_DIALOGS]) {
  test("022 AC-01 AC-05 AC-12 " + form.label + " opens a modal from every trigger, focuses its first field and gives focus back on close", async ({ page }) => {
    await mockApi(page, BASE);
    await page.goto(form.path);
    await page.waitForLoadState("networkidle");
    const triggers = page.locator("main").getByRole("button", { name: form.label, exact: true });
    const count = await triggers.count();
    expect(count).toBeGreaterThan(0);
    for (let index = 0; index < count; index += 1) {
      const trigger = triggers.nth(index);
      await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
      await expect(trigger).not.toHaveAttribute("aria-expanded", /.*/u);
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: form.label });
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog.locator(FIELD).first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(triggers.nth(index)).toBeFocused();
    }
  });
}

for (const form of DIALOG_FORMS) {
  test("022 AC-16 " + form.label + " saves from the modal: one request, the dialog closes, the toast follows and focus returns", async ({ page }) => {
    const calls = apiCalls(page, form.post);
    await mockApi(page, [{ method: "POST", path: form.post, status: 201, body: form.body }, ...BASE]);
    await page.goto(form.path);
    await page.waitForLoadState("networkidle");
    const trigger = page.locator("main").getByRole("button", { name: form.label, exact: true }).first();
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: form.label });
    for (const [label, value] of form.fill) await dialog.getByLabel(label, { exact: true }).fill(value);
    await dialog.getByRole("button", { name: form.submit }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: /^Avisos/u }).getByText(form.toast)).toBeVisible();
    await expect(page.locator("main").getByRole("button", { name: form.label, exact: true }).first()).toBeFocused();
    expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
  });
}

test("022 AC-02 Nuevo repositorio at 1280x720: at most 656 px tall, the body scrolls, header and footer stay in view and the last field is reachable by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await mockApi(page, BASE);
  await page.goto(CLIENTS);
  await page.waitForLoadState("networkidle");
  await page.locator("main").getByRole("button", { name: NEW_REPOSITORY, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: NEW_REPOSITORY });
  const body = dialog.locator(".form-dialog-body");
  await expect.poll(() => dialog.evaluate((node) => node.getBoundingClientRect().height)).toBeLessThanOrEqual(656);
  const sizes = await body.evaluate((node) => ({ scroll: node.scrollHeight, client: node.clientHeight }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client);
  const submit = dialog.getByRole("button", { name: "Registrar repositorio" });
  await expect(submit).toBeInViewport();
  const last = dialog.getByLabel("Rutas prohibidas (separadas por coma)");
  await dialog.getByLabel("Rama de integración").focus();
  await page.keyboard.press("Tab");
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await body.evaluate((node) => { node.scrollTo({ top: node.scrollHeight }); });
  await expect(dialog.getByRole("heading", { name: NEW_REPOSITORY })).toBeInViewport();
  await expect(submit).toBeInViewport();
});

test("020 AC-13 022 AC-17 Nuevo producto opens a modal from the client's row menu with that client chosen and hands focus back to the row button", async ({ page }) => {
  await mockApi(page, BASE);
  await page.goto(CLIENTS);
  const trigger = page.getByRole("button", { name: "Acciones para Enaex" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Nuevo producto" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo producto" });
  await expect(dialog.getByLabel("Cliente")).toHaveValue(CUSTOMER_ID);
  await expect(dialog.getByLabel("Identificador")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

async function openSecretForm(page: Page): Promise<ReturnType<Page["locator"]>> {
  await page.goto("/vault");
  await page.locator("main header").getByRole("button", { name: NEW_SECRET }).click();
  const dialog = page.getByRole("dialog", { name: NEW_SECRET });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function fillSecret(section: ReturnType<Page["locator"]>): Promise<void> {
  await section.getByLabel("Cliente").selectOption(CUSTOMER_ID);
  await section.getByLabel("Nombre").fill(SECRET_NAME);
  await section.getByLabel("Valor", { exact: true }).fill("ghp_value_for_e2e");
}

test("019 AC-08 022 AC-10 the secret dialog shows es-CL errors inline, focuses the first invalid field and reports a 409 without closing", async ({ page }) => {
  await mockApi(page, [{ method: "POST", path: SECRETS, status: 409, body: problemBody(409) }, ...BASE]);
  const section = await openSecretForm(page);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(section.getByRole("alert")).toHaveText("Revisa los campos marcados.");
  await expect(section.getByLabel("Cliente")).toBeFocused();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await fillSecret(section);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(section.getByRole("alert")).toHaveText("Ya existe un registro con esos datos.");
  await expect(section.getByLabel("Valor", { exact: true })).toHaveValue("ghp_value_for_e2e");
  await expect(page.getByText("Conflict", { exact: true })).toHaveCount(0);
});

test("019 AC-08 021 AC-16 022 AC-16 a saved secret closes the dialog, raises the success toast and the list refreshes", async ({ page }) => {
  const calls = apiCalls(page, SECRETS);
  await mockApi(page, [{ method: "POST", path: SECRETS, status: 201, body: SECRET }, ...BASE]);
  const section = await openSecretForm(page);
  const listed = calls.filter((call) => call.startsWith("GET")).length;
  await fillSecret(section);
  await section.getByRole("button", { name: SAVE }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Avisos/ }).getByText("Secreto creado")).toBeVisible();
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

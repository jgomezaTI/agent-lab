import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

const SECRET_NAME = "enaex-github";
const SECRETS = "/api/v1/secrets";
const SECRET = {
  id: "44444444-4444-4444-8444-444444444444",
  customerId: "11111111-1111-4111-8111-111111111111",
  name: SECRET_NAME,
  providerType: "github_pat",
  secretKeyPath: "local/enaex/enaex-github",
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: STAMP,
};
const MENU = "Acciones para " + SECRET_NAME;
const REVOKE = "Revocar";
const CLEAR = "Limpiar filtros";
const NO_SECRETS = "No hay secretos registrados.";

function secretCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith(SECRETS)) calls.push(request.method() + " " + url.pathname + url.search);
  });
  return calls;
}

for (const theme of ["light", "dark"] as const) {
  test(`019 AC-11 every page and the login have no axe violations in ${theme}`, async ({ page }) => {
    await setThemeCookie(page, theme);
    await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
    for (const route of ROUTES) {
      await page.goto(route.path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations, route.path).toEqual([]);
    }
    await page.unrouteAll();
    await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/", correlationId: "e2e" } }]);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test("019 AC-02 AC-03 sorting and filtering the vault send only accepted parameters", async ({ page }) => {
  const calls = secretCalls(page);
  await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText(SECRET_NAME)).toBeVisible();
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
  const calls = secretCalls(page);
  await mockApi(page, [{ path: SECRETS, body: list([SECRET]) }, { method: "DELETE", path: SECRETS + "/" + SECRET.id, body: { ...SECRET, status: "revoked" } }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  const trigger = page.getByRole("button", { name: MENU });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText(["Rotar", "Probar conexión", REVOKE]);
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

const MATRIX = [
  { path: "/clients", api: "/api/v1/repositories", empty: "Aún no hay repositorios registrados." },
  { path: "/vault", api: SECRETS, empty: NO_SECRETS },
  { path: "/integrations", api: "/api/v1/integrations/jira/connections", empty: "Aún no hay conexiones." },
  { path: "/mcp-tools", api: "/api/v1/mcp-tools", empty: "Este cliente aún no tiene herramientas MCP catalogadas. Ejecuta un escaneo o genera la primera herramienta." },
  { path: "/mcp-factory", api: "/api/v1/change-proposals", empty: "Aún no hay propuestas." },
  { path: "/approvals", api: "/api/v1/change-proposals", empty: "No hay propuestas por revisar." },
  { path: "/activity", api: "/api/v1/audit-logs", empty: "No hay actividad para estos filtros." },
] as const;
const UNAVAILABLE = "No pudimos cargar la información. Intenta de nuevo.";
const FORBIDDEN = "No tienes permiso para ver esta información.";
const SERVER_WAIT = 20_000;
const problemBody = (status: number): Record<string, unknown> => ({ type: "about:blank", title: status === 403 ? "Forbidden" : "Internal Server Error", status, instance: "/", correlationId: "e2e-corr" });

for (const theme of ["light", "dark"] as const) {
  for (const row of MATRIX) {
    test(`019 AC-07 AC-11 ${row.path} in ${theme}: empty, 500 and 403 states in es-CL without axe violations`, async ({ page }) => {
      test.setTimeout(60_000);
      await setThemeCookie(page, theme);
      await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
      await page.goto(row.path);
      await expect(page.getByText(row.empty).first()).toBeVisible();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.unrouteAll();
      await mockApi(page, [{ path: row.api, status: 500, body: problemBody(500) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
      await page.goto(row.path);
      await expect(page.getByText(UNAVAILABLE).first()).toBeVisible({ timeout: SERVER_WAIT });
      await expect(page.getByText("e2e-corr").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Reintentar" }).first()).toBeVisible();
      await expect(page.getByText("Internal Server Error")).toHaveCount(0);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.unrouteAll();
      await mockApi(page, [{ path: row.api, status: 403, body: problemBody(403) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
      await page.goto(row.path);
      await expect(page.getByText(FORBIDDEN).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Reintentar" })).toHaveCount(0);
      await expect(page.getByText("Forbidden", { exact: true })).toHaveCount(0);
    });
  }
}

test("019 AC-07 a filtered vault with no match says so and clears the filters", async ({ page }) => {
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText(NO_SECRETS)).toBeVisible();
  await page.getByLabel("Estado").selectOption("revoked");
  await expect(page.getByText("Ningún secreto coincide con estos filtros.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: CLEAR }).last().click();
  await expect(page.getByText(NO_SECRETS)).toBeVisible();
});

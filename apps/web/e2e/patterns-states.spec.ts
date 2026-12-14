import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMERS, mockApi } from "./api-mock.ts";
import { problemBody, SECRETS, VIEWER } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 019 T026: empty with and without the ability, filtered empty, 500, 403; the English title never shows. */
const NO_SECRETS = "No hay secretos registrados.";
const CLEAR = "Limpiar filtros";
const NEW_SECRET = "Nuevo secreto";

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

test("019 AC-07 an empty list offers its create action only with the ability", async ({ page }) => {
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  const empty = page.getByText(NO_SECRETS).locator("..");
  await expect(empty.getByRole("button", { name: NEW_SECRET })).toBeVisible();
  await page.unrouteAll();
  await mockApi(page, [{ path: "/api/v1/auth/me", body: VIEWER }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText(NO_SECRETS)).toBeVisible();
  await expect(page.getByRole("button", { name: NEW_SECRET })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

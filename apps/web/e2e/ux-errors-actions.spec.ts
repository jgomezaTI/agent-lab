import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN, CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
import { open } from "./layout-helpers.ts";
import { apiCalls, REPOSITORY, SECRET, SECRET_NAME, SECRETS } from "./pattern-fixtures.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "./shell-fixtures.ts";

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag22aa"] as const;
const REPOSITORIES = "/api/v1/repositories";
const SAVE_SECRET = "Guardar secreto";
const ALLOWED_HOST = "Host Git permitido (opcional)";
const BASE: readonly MockRoute[] = [
  CUSTOMERS,
  { path: SECRETS, body: list([SECRET]) },
  { path: REPOSITORIES, body: list([REPOSITORY]) },
  ...EMPTY_PAGES.filter((r) => r.path !== CUSTOMERS.path && r.path !== SECRETS && r.path !== REPOSITORIES),
  VAULT_STATUS,
];

test("026 AC-01 026 AC-02 026 AC-03 026 AC-04 @critical MFA enrollment renders crisp local QR SVG with zero inline style and manual key", async ({ page }) => {
  await mockApi(page, [
    { path: "/api/v1/auth/me", body: { ...ADMIN, shouldEnrollTotp: true } },
    {
      method: "POST",
      path: "/api/v1/auth/mfa/enroll",
      body: {
        secret: "JBSWY3DPEHPK3PXP",
        otpauthUri: "otpauth://totp/AgentLab:admin@mas.cl?secret=JBSWY3DPEHPK3PXP&issuer=AgentLab",
      },
    },
    ...BASE,
  ]);
  await page.goto("/");
  await page.getByRole("button", { name: "Generar clave TOTP" }).click();
  const svg = page.getByRole("img", { name: /Código QR/u });
  await expect(svg).toBeVisible();
  await expect(svg).toHaveAttribute("width", "176");
  await expect(svg).toHaveAttribute("height", "176");
  expect(await svg.evaluate((el) => el.getAttribute("style"))).toBeNull();
  await page.locator("details summary").click();
  await expect(page.locator("details code").first()).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
});

test("026 AC-05 026 AC-06 026 AC-07 026 AC-08 026 AC-09 026 AC-10 modal forms validate fields in es-CL and map 422 errors without generic banner", async ({ page }) => {
  await mockApi(page, [
    {
      method: "POST",
      path: SECRETS,
      status: 422,
      body: {
        type: "https://agentlab.grupomasconsultores.cl/problems/422",
        title: "Unprocessable Content",
        status: 422,
        instance: SECRETS,
        correlationId: "corr-422-1",
        errors: [{ path: "allowedHost", code: "invalid_string", message: "Host no permitido" }],
      },
    },
    ...BASE,
  ]);
  await page.goto("/vault");
  await page.locator("main header").getByRole("button", { name: "Nuevo secreto" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo secreto" });
  await dialog.getByRole("button", { name: SAVE_SECRET }).click();
  await expect(dialog.getByLabel("Cliente")).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByText("Revisa los campos marcados.")).toHaveCount(0);

  await dialog.getByLabel("Cliente").selectOption(CUSTOMER_ID);
  await dialog.getByLabel("Nombre").fill("github-pat");
  await dialog.getByLabel("Valor", { exact: true }).fill("ghp_1234567890");
  await dialog.getByLabel(ALLOWED_HOST).fill("github.com");
  await dialog.getByRole("button", { name: SAVE_SECRET }).click();
  await expect(dialog.getByLabel(ALLOWED_HOST)).toBeFocused();
  await expect(dialog.getByLabel(ALLOWED_HOST)).toHaveAttribute("aria-invalid", "true");
});

test("026 AC-12 026 AC-13 026 AC-23 026 AC-24 026 AC-25 026 AC-26 failed scan opens ActionResultDialog and chains to EditRepositoryForm", async ({ page }) => {
  const patchCalls = apiCalls(page, REPOSITORIES + "/" + REPOSITORY.id);
  await mockApi(page, [
    ...BASE,
    {
      method: "POST",
      path: REPOSITORIES + "/" + REPOSITORY.id + "/scans",
      body: {
        id: "55555555-5555-4555-8555-555555555555",
        customerId: CUSTOMER_ID,
        repositoryId: REPOSITORY.id,
        commitSha: null,
        branch: "master",
        scannedFileCount: 0,
        discoveredEndpoints: [],
        discoveredToolsCount: 0,
        status: "failed",
        diagnostics: { code: "repo_auth_required", skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 0, skippedLarge: 0 },
        createdAt: STAMP,
      },
    },
    {
      method: "PATCH",
      path: REPOSITORIES + "/" + REPOSITORY.id,
      body: { ...REPOSITORY, secretRefId: SECRET.id },
    },
  ]);
  await page.goto("/clients");
  await page.getByRole("button", { name: "Escanear " + REPOSITORY.gitUrl }).click();
  const alert = page.getByRole("alertdialog");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("repo_auth_required");
  await alert.getByRole("button", { name: "Asignar secreto" }).click();

  const editDialog = page.getByRole("dialog", { name: "Editar repositorio" });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("Secreto para clonar (opcional)").selectOption(SECRET.id);
  await editDialog.getByRole("button", { name: "Guardar cambios" }).click();
  await expect.poll(() => patchCalls.filter((c) => c.startsWith("PATCH")).length).toBe(1);
});

test("026 AC-18 026 AC-19 026 AC-20 026 AC-21 026 AC-22 026 AC-27 026 AC-30 direct row icons, tooltips and axe light/dark 1440/375", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    for (const width of [1440, 375] as const) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, "/vault", { theme, extra: [{ path: SECRETS, body: list([SECRET]) }] });
      const group = page.getByRole("group", { name: "Acciones para " + SECRET_NAME });
      await expect(group).toBeVisible();
      const rotate = page.getByRole("button", { name: "Rotar " + SECRET_NAME });
      await rotate.focus();
      await expect(page.getByRole("tooltip")).toHaveText("Rotar");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("tooltip")).toHaveCount(0);
      await expect(rotate).toBeFocused();
      expect((await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze()).violations).toEqual([]);
    }
  }
});

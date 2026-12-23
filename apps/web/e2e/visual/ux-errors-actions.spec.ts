import { expect, test } from "@playwright/test";
import { ADMIN, CUSTOMERS, list, mockApi, STAMP, type MockRoute } from "../api-mock.ts";
import { REPOSITORY, SECRET, SECRET_NAME, SECRETS } from "../pattern-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { fixVisualClock } from "./visual-clock.ts";

/** Spec 026 T070 (026 AC-31): visual regression cases for direct row icons, ActionResultDialog, TOTP QR and field errors. */
test.beforeEach(async ({ page }) => { await fixVisualClock(page); });

const REPOSITORIES = "/api/v1/repositories";
const BASE: readonly MockRoute[] = [
  CUSTOMERS,
  { path: SECRETS, body: list([SECRET]) },
  { path: REPOSITORIES, body: list([REPOSITORY]) },
  ...EMPTY_PAGES.filter((r) => r.path !== CUSTOMERS.path && r.path !== SECRETS && r.path !== REPOSITORIES),
  VAULT_STATUS,
];

test("026 AC-31 row-actions-icons-dark", async ({ page }) => {
  await setThemeCookie(page, "dark");
  await mockApi(page, BASE);
  await page.goto("/vault");
  const rotateButton = page.getByRole("button", { name: "Rotar " + SECRET_NAME });
  await expect(rotateButton).toBeVisible();
  await rotateButton.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await expect(page).toHaveScreenshot("row-actions-icons-dark.png");
});

test("026 AC-31 action-result-dialog-light", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [
    ...BASE,
    {
      method: "POST",
      path: REPOSITORIES + "/" + REPOSITORY.id + "/scans",
      body: {
        id: "55555555-5555-4555-8555-555555555555",
        customerId: REPOSITORY.customerId,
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
  ]);
  await page.goto("/clients");
  await page.getByRole("button", { name: "Escanear " + REPOSITORY.gitUrl }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page).toHaveScreenshot("action-result-dialog-light.png");
});

test("026 AC-31 mfa-qr-light", async ({ page }) => {
  await setThemeCookie(page, "light");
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
  await expect(page.getByRole("img", { name: /Código QR/u })).toBeVisible();
  await expect(page).toHaveScreenshot("mfa-qr-light.png");
});

test("026 AC-31 form-field-error-light", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, BASE);
  await page.goto("/vault");
  await page.locator("main header").getByRole("button", { name: "Nuevo secreto" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo secreto" });
  await dialog.getByLabel("Cliente").selectOption({ index: 1 });
  await dialog.getByLabel("Nombre").fill("personal acces token");
  await dialog.getByLabel("Valor").fill("ghp_demo_value_123456");
  await dialog.getByRole("button", { name: "Guardar secreto" }).click();
  await expect(dialog.getByLabel("Nombre")).toHaveAttribute("aria-invalid", "true");
  await expect(dialog.getByLabel("Cliente")).not.toHaveAttribute("aria-invalid", "true");
  await expect(page).toHaveScreenshot("form-field-error-light.png");
});

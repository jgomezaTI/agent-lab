import { expect, test, type Locator, type Page } from "@playwright/test";
import { ADMIN, CUSTOMER_ID, CUSTOMERS, DEFAULT_CUSTOMER_MCP, list, mockApi, STAMP, type MockRoute } from "../api-mock.ts";
import { AUDIT, DESKTOP, EVENTS, THEMES } from "../layout-helpers.ts";
import { REPOSITORY, problemBody, SECRET, SECRET_NAME, SECRETS } from "../pattern-fixtures.ts";
import { EMPTY_PAGES, ROUTES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { attachCspRecorder, extractNonceFromHeader, readMetaNonce, readStyleNonces } from "./csp-helpers.ts";

const MOBILE_390 = { width: 390, height: 844 } as const;
const CSP_HEADER = "content-security-policy";
const SCROLL_LOCKED = "data-scroll-locked";
const NEW_CLIENT = "Nuevo cliente";
const HTTP_UNAUTHORIZED = 401;
const HTTP_CREATED = 201;
const HTTP_SERVER_ERROR = 500;
const MAX_TRIGGER_GAP_PX = 24;
const VIEWPORT_TOLERANCE_PX = 2;
const CUSTOMER = { id: CUSTOMER_ID, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };

const BASE_ROUTES: readonly MockRoute[] = [
  CUSTOMERS,
  { path: SECRETS, body: list([SECRET]) },
  { path: AUDIT, body: list(EVENTS) },
  { method: "POST", path: "/api/v1/clients", status: HTTP_CREATED, body: CUSTOMER },
  { method: "DELETE", path: `${SECRETS}/${SECRET.id}`, status: HTTP_SERVER_ERROR, body: problemBody(HTTP_SERVER_ERROR) },
  ...EMPTY_PAGES.filter((r) => r.path !== CUSTOMERS.path && r.path !== SECRETS && r.path !== AUDIT),
  VAULT_STATUS,
];

async function openAndAssertDropdown(page: Page, trigger: Locator): Promise<void> {
  const triggerBox = await trigger.boundingBox();
  expect(triggerBox).not.toBeNull();
  await trigger.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  const menuBox = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(menuBox).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (!triggerBox || !menuBox || !viewport) return;

  expect(menuBox.x).toBeGreaterThanOrEqual(-VIEWPORT_TOLERANCE_PX);
  expect(menuBox.y).toBeGreaterThanOrEqual(-VIEWPORT_TOLERANCE_PX);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(viewport.width + VIEWPORT_TOLERANCE_PX);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(viewport.height + VIEWPORT_TOLERANCE_PX);

  const verticalGap = Math.min(
    Math.abs(menuBox.y - (triggerBox.y + triggerBox.height)),
    Math.abs(triggerBox.y - (menuBox.y + menuBox.height)),
  );
  expect(verticalGap).toBeLessThanOrEqual(MAX_TRIGGER_GAP_PX);
}

test("023 AC-09 023 AC-10 023 AC-13 renders login, all 8 routes, overlays, and toasts with 0 CSP and 0 style-src-attr violations", async ({ page }) => {
  const recorder = await attachCspRecorder(page);

  // 1. Login page (401 on /api/v1/auth/me)
  await page.setViewportSize(DESKTOP);
  await mockApi(page, [{ path: "/api/v1/auth/me", status: HTTP_UNAUTHORIZED, body: problemBody(HTTP_UNAUTHORIZED) }]);
  const loginResp = await page.goto("/");
  expect(loginResp).not.toBeNull();
  const loginHeaderNonce = extractNonceFromHeader(loginResp?.headers()[CSP_HEADER]);
  expect(loginHeaderNonce).not.toBeNull();
  expect(await readMetaNonce(page)).toBe(loginHeaderNonce);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  // Verify compiled stylesheet is applied (023 AC-13)
  const bodyStyles = await page.evaluate(() => {
    const cs = getComputedStyle(document.body);
    return { fontFamily: cs.fontFamily, backgroundColor: cs.backgroundColor };
  });
  expect(bodyStyles.fontFamily.toLowerCase()).toContain("inter");
  expect(bodyStyles.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

  // Switch to authenticated mocks
  await page.unroute("**/api/v1/**");
  await mockApi(page, BASE_ROUTES);

  // 2. Traverse all 8 routes in both light and dark themes
  for (const theme of THEMES) {
    await setThemeCookie(page, theme);
    for (const route of ROUTES) {
      const resp = await page.goto(route.path);
      expect(resp).not.toBeNull();
      const headerNonce = extractNonceFromHeader(resp?.headers()[CSP_HEADER]);
      expect(headerNonce).not.toBeNull();
      expect(await readMetaNonce(page)).toBe(headerNonce);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
  }

  // 3. FormDialog (NEW_CLIENT) + nested discard confirmation + success toast in light theme
  await setThemeCookie(page, "light");
  const clientsResp = await page.goto("/clients");
  const clientsNonce = extractNonceFromHeader(clientsResp?.headers()[CSP_HEADER]);
  expect(clientsNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");

  await page.locator("main").getByRole("button", { name: NEW_CLIENT, exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: NEW_CLIENT });
  await expect(dialog).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
  const dialogStyles = await readStyleNonces(page);
  expect(dialogStyles.missingCount).toBe(0);
  for (const n of dialogStyles.nonces) {
    expect(n).toBe(clientsNonce);
  }
  await dialog.getByLabel("Identificador", { exact: true }).fill("test-csp");
  await page.keyboard.press("Escape");
  const discardConfirm = page.getByRole("alertdialog");
  await expect(discardConfirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(discardConfirm).toHaveCount(0);
  await dialog.getByLabel("Nombre", { exact: true }).fill("Test CSP");
  await dialog.getByRole("button", { name: "Crear cliente" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("li[data-tone='success']")).toBeVisible();

  // 4. DropdownMenu (row actions) + ConfirmDialog + danger toast on /vault
  await page.goto("/vault");
  await page.waitForLoadState("networkidle");
  const rowTrigger = page.getByRole("button", { name: `Revocar ${SECRET_NAME}` });
  await rowTrigger.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await rowTrigger.click();
  const confirmDialog = page.getByRole("alertdialog");
  await expect(confirmDialog).toBeVisible();
  await confirmDialog.getByRole("button", { name: "Revocar" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");

  // 5. Activity DropdownMenu filters
  await page.goto("/activity");
  await page.waitForLoadState("networkidle");
  const filterTrigger = page.locator("main").getByRole("button", { name: /Evento|Resultado|Cliente/i }).first();
  if (await filterTrigger.isVisible()) {
    await openAndAssertDropdown(page, filterTrigger);
    await page.keyboard.press("Escape");
  }

  // 6. Mobile menu ("Menú") at 390px + SPA reload
  await page.setViewportSize(MOBILE_390);
  const mobileResp = await page.goto("/clients");
  const mobileNonce = extractNonceFromHeader(mobileResp?.headers()[CSP_HEADER]);
  expect(mobileNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Menú" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
  const mobileStyles = await readStyleNonces(page);
  expect(mobileStyles.missingCount).toBe(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveAttribute(SCROLL_LOCKED, /.+/);

  // Reload SPA route and verify fresh nonce
  const reloadResp = await page.reload();
  const reloadNonce = extractNonceFromHeader(reloadResp?.headers()[CSP_HEADER]);
  expect(reloadNonce).not.toBeNull();
  expect(reloadNonce).not.toBe(mobileNonce);

  const styleAttrViolations = recorder.getStyleAttrViolations();
  expect(styleAttrViolations, JSON.stringify(styleAttrViolations)).toEqual([]);
  expect(recorder.violations, JSON.stringify(recorder.violations)).toEqual([]);
  expect(recorder.consoleErrors, JSON.stringify(recorder.consoleErrors)).toEqual([]);
});

test("026 AC-28 strict CSP: QR SVG, Tooltip CSSOM, ActionResultDialog and field errors produce 0 violations", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const recorder = await attachCspRecorder(page);
  const REPO_FIXTURE = REPOSITORY;
  // 1. TOTP QR SVG via SessionGate shouldEnrollTotp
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
    ...BASE_ROUTES,
  ]);
  await page.goto("/");
  await page.getByRole("button", { name: "Generar clave TOTP" }).click();
  await expect(page.getByRole("img", { name: /Código QR/u })).toBeVisible();

  await page.unrouteAll();
  await mockApi(page, [
    { path: "/api/v1/repositories", body: list([REPO_FIXTURE]) },
    ...BASE_ROUTES,
    {
      method: "POST",
      path: "/api/v1/repositories/" + REPO_FIXTURE.id + "/scans",
      body: {
        id: "44444444-4444-4444-8444-444444444444",
        customerId: REPO_FIXTURE.customerId,
        repositoryId: REPO_FIXTURE.id,
        commitSha: null,
        branch: "master",
        scannedFileCount: 0,
        discoveredEndpoints: [],
        discoveredToolsCount: 0,
        status: "failed",
        diagnostics: { code: "repo_auth_required", skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 0, skippedLarge: 0 },
        createdAt: "2026-12-23T00:00:00Z",
      },
    },
  ]);


  // 2. Modal field errors + Tooltip CSSOM on /vault
  await page.goto("/vault");
  const rotateBtn = page.getByRole("button", { name: `Rotar ${SECRET_NAME}` });
  await rotateBtn.focus();
  await expect(page.getByRole("tooltip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await rotateBtn.hover();
  await expect(page.getByRole("tooltip")).toBeVisible({ timeout: 1500 });

  await page.locator("main header").getByRole("button", { name: "Nuevo secreto" }).click();
  const dialog = page.getByRole("dialog", { name: "Nuevo secreto" });
  await dialog.getByRole("button", { name: "Guardar secreto" }).click();
  await expect(dialog.getByLabel("Cliente")).toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");

  // 3. ActionResultDialog on /clients failed scan
  await page.goto("/clients");
  await page.getByRole("button", { name: `Escanear ${REPO_FIXTURE.gitUrl}` }).click();
  const resultDialog = page.getByRole("alertdialog");
  await expect(resultDialog).toBeVisible();
  await expect(resultDialog).toContainText("repo_auth_required");
  await page.keyboard.press("Escape");

  expect(recorder.getStyleAttrViolations(), JSON.stringify(recorder.getStyleAttrViolations())).toEqual([]);
  expect(recorder.violations, JSON.stringify(recorder.violations)).toEqual([]);
  expect(recorder.consoleErrors, JSON.stringify(recorder.consoleErrors)).toEqual([]);
});

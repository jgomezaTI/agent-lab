import { expect, test, type Page } from "@playwright/test";
import { CUSTOMERS, list, mockApi, type MockRoute } from "../api-mock.ts";
import { AUDIT, DESKTOP, EVENTS } from "../layout-helpers.ts";
import { SECRET, SECRET_NAME, SECRETS } from "../pattern-fixtures.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "../shell-fixtures.ts";
import { attachCspRecorder, extractNonceFromHeader, readMetaNonce, readStyleNonces } from "./csp-helpers.ts";

const MIN_NONCE_BYTES = 16;
const MOBILE_390 = { width: 390, height: 844 } as const;
const CSP_HEADER = "content-security-policy";
const SCROLL_LOCKED = "data-scroll-locked";
const CLIENTS_PATH = "/clients";

const BASE_ROUTES: readonly MockRoute[] = [
  CUSTOMERS,
  { path: SECRETS, body: list([SECRET]) },
  { path: AUDIT, body: list(EVENTS) },
  ...EMPTY_PAGES.filter((r) => r.path !== CUSTOMERS.path && r.path !== SECRETS && r.path !== AUDIT),
  VAULT_STATUS,
];

const REACHABLE_FORM_DIALOGS = [
  { path: CLIENTS_PATH, title: "Nuevo cliente" },
  { path: CLIENTS_PATH, title: "Nuevo repositorio" },
  { path: "/vault", title: "Nuevo secreto" },
  { path: "/integrations", title: "Nueva conexión Jira" },
  { path: "/integrations", title: "Nueva regla de enrutamiento" },
  { path: "/mcp-factory", title: "Nueva propuesta" },
  { path: "/mcp-tools", title: "Registrar servidor de conocimiento" },
] as const;

async function assertAllStyleNoncesMatch(page: Page, expectedNonce: string): Promise<void> {
  const styles = await readStyleNonces(page);
  expect(styles.count).toBeGreaterThan(0);
  expect(styles.missingCount).toBe(0);
  for (const styleNonce of styles.nonces) {
    expect(styleNonce).toBe(expectedNonce);
  }
}

async function verifyFormDialogs(page: Page): Promise<void> {
  for (const form of REACHABLE_FORM_DIALOGS) {
    const resp = await page.goto(form.path);
    const nonce = extractNonceFromHeader(resp?.headers()[CSP_HEADER]);
    expect(nonce).not.toBeNull();
    await page.waitForLoadState("networkidle");

    await page.locator("main").getByRole("button", { name: form.title, exact: true }).first().click();
    const dialog = page.getByRole("dialog", { name: form.title });
    await expect(dialog).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
    await assertAllStyleNoncesMatch(page, nonce ?? "");

    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute(SCROLL_LOCKED, /.+/);
  }
}

async function verifyVaultAndActivityMenus(page: Page): Promise<void> {
  const vaultResp = await page.goto("/vault");
  const vaultNonce = extractNonceFromHeader(vaultResp?.headers()[CSP_HEADER]);
  expect(vaultNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: `Acciones para ${SECRET_NAME}` }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
  await assertAllStyleNoncesMatch(page, vaultNonce ?? "");

  await page.getByRole("menuitem", { name: "Revocar" }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveAttribute(SCROLL_LOCKED, /.+/);

  const activityResp = await page.goto("/activity");
  const activityNonce = extractNonceFromHeader(activityResp?.headers()[CSP_HEADER]);
  expect(activityNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");
  const filterBtn = page.locator("main").getByRole("button", { name: /Evento|Resultado|Cliente/i }).first();
  if (await filterBtn.isVisible()) {
    await filterBtn.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await assertAllStyleNoncesMatch(page, activityNonce ?? "");
    await page.keyboard.press("Escape");
  }
}

async function verifyMobileMenu(page: Page): Promise<void> {
  await page.setViewportSize(MOBILE_390);
  const mobileResp = await page.goto(CLIENTS_PATH);
  const mobileNonce = extractNonceFromHeader(mobileResp?.headers()[CSP_HEADER]);
  expect(mobileNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Menú" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute(SCROLL_LOCKED, /.+/);
  await assertAllStyleNoncesMatch(page, mobileNonce ?? "");
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveAttribute(SCROLL_LOCKED, /.+/);
}

test("023 AC-01 issues distinct >=128-bit nonces matching header and meta across consecutive loads", async ({ page }) => {
  await mockApi(page, BASE_ROUTES);

  const firstResp = await page.goto("/");
  const firstHeaderNonce = extractNonceFromHeader(firstResp?.headers()[CSP_HEADER]);
  expect(firstHeaderNonce).not.toBeNull();
  expect(await readMetaNonce(page)).toBe(firstHeaderNonce);
  expect(Buffer.from(firstHeaderNonce ?? "", "base64").byteLength).toBeGreaterThanOrEqual(MIN_NONCE_BYTES);

  const secondResp = await page.goto("/");
  const secondHeaderNonce = extractNonceFromHeader(secondResp?.headers()[CSP_HEADER]);
  expect(secondHeaderNonce).not.toBeNull();
  expect(await readMetaNonce(page)).toBe(secondHeaderNonce);
  expect(secondHeaderNonce).not.toBe(firstHeaderNonce);
});

test("023 AC-06 propagates nonce to every runtime <style> and locks scroll for FormDialogs, ConfirmDialog, mobile menu, and DropdownMenus", async ({ page }) => {
  const recorder = await attachCspRecorder(page);
  await page.setViewportSize(DESKTOP);
  await mockApi(page, BASE_ROUTES);

  await verifyFormDialogs(page);
  await verifyVaultAndActivityMenus(page);
  await verifyMobileMenu(page);

  expect(recorder.violations, JSON.stringify(recorder.violations)).toEqual([]);
  expect(recorder.consoleErrors, JSON.stringify(recorder.consoleErrors)).toEqual([]);
});

test("023 AC-08 blocks injected <style> without nonce or with wrong nonce and allows <style> with matching nonce", async ({ page }) => {
  const recorder = await attachCspRecorder(page);
  await mockApi(page, BASE_ROUTES);

  const resp = await page.goto("/");
  const validNonce = extractNonceFromHeader(resp?.headers()[CSP_HEADER]);
  expect(validNonce).not.toBeNull();
  await page.waitForLoadState("networkidle");

  const noNonceColor = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.id = "csp-probe-none";
    document.body.appendChild(probe);
    const style = document.createElement("style");
    style.textContent = "#csp-probe-none { color: rgb(255, 0, 0); }";
    document.head.appendChild(style);
    return getComputedStyle(probe).color;
  });
  expect(noNonceColor).not.toBe("rgb(255, 0, 0)");

  const wrongNonceColor = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.id = "csp-probe-wrong";
    document.body.appendChild(probe);
    const style = document.createElement("style");
    style.setAttribute("nonce", "WRONG_NONCE_0000000000==");
    style.textContent = "#csp-probe-wrong { color: rgb(0, 128, 0); }";
    document.head.appendChild(style);
    return getComputedStyle(probe).color;
  });
  expect(wrongNonceColor).not.toBe("rgb(0, 128, 0)");

  await expect.poll(() => recorder.violations.length).toBeGreaterThanOrEqual(2);
  const styleViolations = recorder.violations.filter(
    (v) => v.effectiveDirective === "style-src-elem" || v.effectiveDirective === "style-src",
  );
  expect(styleViolations.length).toBeGreaterThanOrEqual(2);

  const violationsBeforeValid = recorder.violations.length;
  const validNonceColor = await page.evaluate((nonce) => {
    const probe = document.createElement("div");
    probe.id = "csp-probe-valid";
    document.body.appendChild(probe);
    const style = document.createElement("style");
    style.setAttribute("nonce", nonce);
    style.textContent = "#csp-probe-valid { color: rgb(0, 0, 255); }";
    document.head.appendChild(style);
    return getComputedStyle(probe).color;
  }, validNonce ?? "");
  expect(validNonceColor).toBe("rgb(0, 0, 255)");
  expect(recorder.violations.length).toBe(violationsBeforeValid);
});

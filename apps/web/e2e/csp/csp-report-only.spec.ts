import { expect, test } from "@playwright/test";
import { CUSTOMERS, mockApi, type MockRoute } from "../api-mock.ts";
import { DESKTOP } from "../layout-helpers.ts";
import { EMPTY_PAGES, VAULT_STATUS } from "../shell-fixtures.ts";
import { attachCspRecorder, extractNonceFromHeader, readMetaNonce, readStyleNonces } from "./csp-helpers.ts";

const LEGACY_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

const BASE_ROUTES: readonly MockRoute[] = [
  CUSTOMERS,
  ...EMPTY_PAGES.filter((r) => r.path !== CUSTOMERS.path),
  VAULT_STATUS,
];

test("023 AC-05 023 AC-12 serves legacy CSP enforced and strict nonce CSP in Report-Only while app loads and opens Dialog", async ({ page }) => {
  const recorder = await attachCspRecorder(page);
  await page.setViewportSize(DESKTOP);
  await mockApi(page, BASE_ROUTES);

  const resp = await page.goto("/clients");
  expect(resp).not.toBeNull();
  const headers = resp?.headers() ?? {};
  expect(headers["content-security-policy"]).toBe(LEGACY_CSP);

  const reportOnlyCsp = headers["content-security-policy-report-only"];
  expect(reportOnlyCsp).toBeDefined();
  expect(reportOnlyCsp).not.toContain("unsafe-inline");

  const headerNonce = extractNonceFromHeader(reportOnlyCsp);
  expect(headerNonce).not.toBeNull();
  expect(await readMetaNonce(page)).toBe(headerNonce);

  await page.waitForLoadState("networkidle");
  await page.locator("main").getByRole("button", { name: "Nuevo cliente", exact: true }).first().click();
  await expect(page.getByRole("dialog", { name: "Nuevo cliente" })).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-scroll-locked", /.+/);

  const styles = await readStyleNonces(page);
  expect(styles.count).toBeGreaterThan(0);
  expect(styles.missingCount).toBe(0);
  for (const styleNonce of styles.nonces) {
    expect(styleNonce).toBe(headerNonce);
  }

  expect(recorder.violations, JSON.stringify(recorder.violations)).toEqual([]);
  expect(recorder.consoleErrors, JSON.stringify(recorder.consoleErrors)).toEqual([]);
});

import { expect, test } from "@playwright/test";
import { CUSTOMERS, list, mockApi, STAMP } from "../api-mock.ts";
import { COMPLIANCE, PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "../proposal-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "../shell-fixtures.ts";
import { fixVisualClock } from "./visual-clock.ts";

// Spec 021 T120: every visual screen renders at one fixed moment (relative times, seven-day series).
test.beforeEach(async ({ page }) => { await fixVisualClock(page); });

// Spec 019 T071: approved by Javier 2026-12-14 09:54 (D-12); regenerated after the review fixes and re-approved 2026-12-14 11:04 ("re aprobadas chat").
// Spec 020: table-light, create-section-light and approvals-master-detail-dark regenerated 2026-12-14 and approved by Javier 2026-12-15 21:47 ("Apruebo las 9 capturas de referencia").
// Spec 020 review B3 (2026-12-15): create-section-light regenerated again (Cancelar next to the submit button); approved by Javier 2026-12-16 12:01 ("dale la apruebo").
const PENDING = { ...PROPOSAL, status: "pending_approval" };
const PENDING_DETAIL = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
const SHOT = { animations: "disabled", maxDiffPixelRatio: 0.01 } as const;
const secret = (index: number, name: string, status: string): Record<string, unknown> => ({
  id: "5555555" + String(index) + "-5555-4555-8555-555555555555", customerId: "11111111-1111-4111-8111-111111111111", name, providerType: "github_pat",
  secretKeyPath: "local/enaex/" + name, allowedHost: "github.com", version: 1, status, lastRotatedAt: null, createdAt: STAMP,
});
const SECRETS = [secret(1, "enaex-github", "active"), secret(2, "habitat-jira", "active"), secret(3, "bi-moodle", "revoked")] as const;

test("019 AC-01 table-light baseline", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [{ path: "/api/v1/secrets", body: list(SECRETS) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/vault");
  await expect(page.getByText("bi-moodle")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("table-light.png", SHOT);
});

test("019 AC-10 approvals-master-detail-dark baseline", async ({ page }) => {
  await setThemeCookie(page, "dark");
  await mockApi(page, [{ path: "/api/v1/change-proposals/" + PROPOSAL_ID, body: PENDING_DETAIL }, { path: "/api/v1/change-proposals", body: list([PENDING]) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/approvals?proposalId=" + PROPOSAL_ID);
  await expect(page.getByRole("button", { name: "Aprobar propuesta" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("approvals-master-detail-dark.png", SHOT);
});

test("019 AC-08 create-section-light baseline", async ({ page }) => {
  await setThemeCookie(page, "light");
  await mockApi(page, [CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  await page.goto("/clients");
  await page.locator("main header").getByRole("button", { name: "Nuevo cliente" }).click();
  await expect(page.locator("#create-customer input").first()).toBeFocused();
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot("create-section-light.png", SHOT);
});

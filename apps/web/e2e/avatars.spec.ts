import { expect, test } from "@playwright/test";
import { box, DESKTOP, open } from "./layout-helpers.ts";

/** Spec 021 FR-014/FR-015: decorative avatars sit beside names that stay visible, and rows keep 40 px. */
const CLIENTS = "/clients";
const ENAEX = "Enaex";

test("021 AC-10 the client list shows a hidden 24 px avatar beside the visible name and keeps 40 px rows", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, CLIENTS);
  const row = page.locator("tbody tr").filter({ hasText: ENAEX }).first();
  await expect(row).toBeVisible();
  expect((await box(row)).height).toBe(40);
  const avatar = row.locator("[data-avatar]");
  await expect(avatar).toHaveText("EN");
  await expect(avatar).toHaveAttribute("aria-hidden", "true");
  const size = await box(avatar);
  expect([size.width, size.height]).toEqual([24, 24]);
  await expect(row.getByText(ENAEX, { exact: true })).toBeVisible();
});


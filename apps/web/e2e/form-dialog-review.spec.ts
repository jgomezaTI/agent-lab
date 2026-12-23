import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, DEFAULT_CUSTOMER_MCP, STAMP } from "./api-mock.ts";
import { DESKTOP, MOBILE } from "./layout-helpers.ts";
import { delayPost, formCase, gate, openForm, openPage, settled } from "./form-dialog-fixtures.ts";

/** Spec 022 review fixes (Revisor Front B1, B3, B4): busy state that reads as busy, scroll padding above, a discard question narrower than its form. */
const F1 = formCase("F1");
const CUSTOMER_BODY = { id: CUSTOMER_ID, slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null };
const DISCARD = "¿Descartar los cambios?";

test.describe("022 review B1 saving state", () => {
  test("022 AC-09 B1 while saving Cancelar is aria-disabled, the close button is dimmed and the primary stays legible with a spinner", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openPage(page, F1);
    const held = gate();
    await delayPost(page, "/api/v1/clients", { status: 201, body: CUSTOMER_BODY, until: held.opened });
    const dialog = await openForm(page, F1);
    await dialog.getByLabel("Identificador", { exact: true }).fill("habitat");
    await dialog.getByLabel("Nombre", { exact: true }).fill("Habitat");
    await dialog.getByRole("button", { name: "Crear cliente" }).click();
    const busy = dialog.getByRole("button", { name: "Guardando…" });
    await expect(busy).toHaveAttribute("aria-disabled", "true");
    await expect(dialog).toHaveAttribute("data-busy", "true");
    await expect(dialog.getByRole("button", { name: "Cancelar" })).toHaveAttribute("aria-disabled", "true");
    await expect(dialog.getByRole("button", { name: "Cancelar" })).toHaveCSS("cursor", "not-allowed");
    await expect(busy).toHaveCSS("opacity", "1");
    await expect(busy.locator("svg")).toHaveClass(/animate-spin/u);
    await expect(dialog.getByRole("button", { name: "Cerrar" })).toHaveCSS("opacity", "0.5");
    await dialog.getByRole("button", { name: "Cerrar" }).hover();
    await expect(dialog.getByRole("button", { name: "Cerrar" })).toHaveCSS("opacity", "0.5");
    held.open();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("022 B1 with reduced motion the spinner does not animate", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPage(page, F1);
    const held = gate();
    await delayPost(page, "/api/v1/clients", { status: 201, body: CUSTOMER_BODY, until: held.opened });
    const dialog = await openForm(page, F1);
    await dialog.getByLabel("Identificador", { exact: true }).fill("habitat");
    await dialog.getByLabel("Nombre", { exact: true }).fill("Habitat");
    await dialog.getByRole("button", { name: "Crear cliente" }).click();
    await expect(dialog.getByRole("button", { name: "Guardando…" }).locator("svg")).toHaveCSS("animation-name", "none");
    held.open();
  });
});

test.describe("022 review B3 and B4", () => {
  test("022 FR-005 B3 the scrolling body keeps 8 px above and 80 px below for the focus ring", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openPage(page, F1);
    const dialog = await openForm(page, F1);
    const body = dialog.locator(".form-dialog-body");
    await expect(body).toHaveCSS("scroll-padding-top", "8px");
    await expect(body).toHaveCSS("scroll-padding-bottom", "80px");
  });

  for (const size of [DESKTOP, MOBILE] as const) {
    test("022 AC-07 B4 the discard question is at most 400 px and never wider than its form at " + String(size.width) + " px", async ({ page }) => {
      await page.setViewportSize(size);
      await openPage(page, F1);
      const dialog = await openForm(page, F1);
      await dialog.getByLabel("Identificador", { exact: true }).fill("habitat");
      const form = await dialog.boundingBox();
      await page.keyboard.press("Escape");
      const confirm = page.getByRole("alertdialog", { name: DISCARD });
      await expect(confirm).toBeVisible();
      await settled(confirm);
      const question = await confirm.boundingBox();
      expect(question?.width ?? Infinity).toBeLessThanOrEqual(400);
      expect(question?.width ?? Infinity).toBeLessThanOrEqual(form?.width ?? 0);
      if (size.width === MOBILE.width) expect(question?.width).toBeCloseTo(size.width - 32, 0);
    });
  }
});

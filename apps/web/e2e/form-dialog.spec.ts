import { expect, test, type Locator, type Page } from "@playwright/test";
import { box, DESKTOP, MOBILE, near } from "./layout-helpers.ts";
import { formCase, FORMS, openForm, openPage, settled, triggerOf } from "./form-dialog-fixtures.ts";

/** Spec 022 phase 5 (T050-T052, T054): the shared form dialog measured in the browser for the nine forms F1-F9. */
const SMALL = { width: 1280, height: 720 } as const;
const CLOSE = "Cerrar";
const FOOTER = ".form-dialog-footer";
const BODY = ".form-dialog-body";

async function css(locator: Locator, property: string): Promise<string> {
  return locator.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
}

/** The computed box-shadow of the shared `shadow-dialog` utility, read from a probe in the current theme. */
async function dialogShadow(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "shadow-dialog";
    document.body.append(probe);
    const value = getComputedStyle(probe).boxShadow;
    probe.remove();
    return value;
  });
}

test.describe("022 T050 geometry and structure", () => {
  for (const form of FORMS) {
    test("022 AC-01 AC-03 AC-12 AC-13 " + form.id + " " + form.title + " is a labelled modal of " + String(form.width) + " px with the dialog shadow, 8 px radius, 56 px header and 36 px footer buttons", async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await openPage(page, form);
      const trigger = triggerOf(page, form);
      if (form.menu === undefined) {
        await expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
        await expect(trigger).not.toHaveAttribute("aria-expanded", /.*/u);
        await expect(trigger).not.toHaveAttribute("aria-controls", /.*/u);
      }
      const dialog = await openForm(page, form);
      await settled(dialog);
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      near((await box(dialog)).width, form.width);
      expect(await css(dialog, "max-height")).toBe(String(DESKTOP.height - 64) + "px");
      expect(await css(dialog, "box-shadow")).toBe(await dialogShadow(page));
      expect(await css(dialog, "backdrop-filter")).toBe("none");
      expect(await css(dialog, "border-top-left-radius")).toBe("8px");
      expect(await css(dialog, "border-top-width")).toBe("0px");
      const header = dialog.getByRole("heading", { name: form.title }).locator("xpath=..");
      near((await box(header)).height, 56);
      const buttons = dialog.locator(FOOTER).getByRole("button");
      await expect(buttons).toHaveCount(2);
      await expect(buttons.first()).toHaveText("Cancelar");
      const cancel = await box(buttons.nth(0));
      const submit = await box(buttons.nth(1));
      near(cancel.height, 36);
      near(submit.height, 36);
      near(submit.x - cancel.right, 8);
      const close = await box(dialog.getByRole("button", { name: CLOSE }));
      near(close.width, 32);
      near(close.height, 32);
      expect(await dialog.evaluate((node) => node.lastElementChild?.getAttribute("aria-label") ?? node.lastElementChild?.textContent ?? "")).toContain(CLOSE);
      expect(await css(dialog.locator(BODY), "max-width")).toBe("none");
    });
  }

  for (const id of ["F3", "F8"]) {
    const form = formCase(id);
    test("022 AC-02 " + id + " " + form.title + " at 1280x720 is at most 656 px tall, its body scrolls and header and footer stay in view", async ({ page }) => {
      await page.setViewportSize(SMALL);
      await openPage(page, form);
      const dialog = await openForm(page, form);
      await settled(dialog);
      expect((await box(dialog)).height).toBeLessThanOrEqual(656);
      const body = dialog.locator(BODY);
      const sizes = await body.evaluate((node) => ({ scroll: node.scrollHeight, client: node.clientHeight }));
      expect(sizes.scroll).toBeGreaterThan(sizes.client);
      // FR-005: the body scrolls instead of squeezing its 36 px controls.
      for (const control of await body.locator("input, select, textarea").all()) expect((await box(control)).height).toBeGreaterThanOrEqual(36);
      await body.evaluate((node) => { node.scrollTo({ top: node.scrollHeight }); });
      await expect(dialog.getByRole("heading", { name: form.title })).toBeInViewport();
      await expect(dialog.locator(FOOTER)).toBeInViewport({ ratio: 1 });
    });
  }

  test("022 AC-02 every form at 1280x720 fits in 656 px", async ({ page }) => {
    await page.setViewportSize(SMALL);
    for (const form of FORMS) {
      await openPage(page, form);
      const dialog = await openForm(page, form);
      await settled(dialog);
      expect((await box(dialog)).height, form.id).toBeLessThanOrEqual(656);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });

  test("022 AC-13 at 375x812 the dialog is a bottom sheet with top corners rounded and the long submit wraps full width", async ({ page }) => {
    await page.setViewportSize(MOBILE);
    const form = formCase("F7");
    await openPage(page, form);
    const dialog = await openForm(page, form);
    await settled(dialog);
    const sheet = await box(dialog);
    near(sheet.x, 0);
    near(sheet.width, MOBILE.width);
    near(sheet.bottom, MOBILE.height);
    expect(await css(dialog, "border-top-left-radius")).toBe("8px");
    expect(await css(dialog, "border-bottom-left-radius")).toBe("0px");
    const footer = dialog.locator(FOOTER);
    const inner = await footer.evaluate((node) => node.clientWidth - parseFloat(getComputedStyle(node).paddingLeft) - parseFloat(getComputedStyle(node).paddingRight));
    const buttons = footer.getByRole("button");
    for (const index of [0, 1]) near((await box(buttons.nth(index))).width, inner);
    // wrap-reverse keeps the primary action on top and Cancelar under it.
    expect((await box(buttons.nth(1))).y).toBeLessThan((await box(buttons.nth(0))).y);
  });
});

test.describe("022 T050 reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("022 AC-15 with reduced motion the dialog content runs no animation", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const form = formCase("F1");
    await openPage(page, form);
    await triggerOf(page, form).click();
    const dialog = page.getByRole("dialog", { name: form.title });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((node) => node.getAnimations().length)).toBe(0);
  });
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { formCase, FORMS, openForm, openPage, settled } from "./form-dialog-fixtures.ts";
import { DESKTOP, MOBILE, THEMES } from "./layout-helpers.ts";

/** Spec 022 T053 (FR-018, AC-14): axe on every form dialog and on the discard confirmation, both themes, 1440 and 375 px. */
const SIZES = [DESKTOP, MOBILE] as const;

async function violations(page: Page): Promise<readonly string[]> {
  const results = await new AxeBuilder({ page }).analyze();
  return results.violations.map((violation) => violation.id + ": " + violation.nodes.map((node) => node.target.join(" ")).join(" | "));
}

for (const theme of THEMES) {
  for (const size of SIZES) {
    const where = " in " + theme + " at " + String(size.width) + " px";
    for (const form of FORMS) {
      test("022 AC-14 " + form.id + " " + form.title + " has no axe violations" + where, async ({ page }) => {
        await page.setViewportSize(size);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await openPage(page, form, { theme });
        const dialog = await openForm(page, form);
        await settled(dialog);
        expect(await violations(page)).toEqual([]);
      });
    }
    test("022 AC-14 the discard confirmation has no axe violations" + where, async ({ page }) => {
      const form = formCase("F1");
      await page.setViewportSize(size);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openPage(page, form, { theme });
      const dialog = await openForm(page, form);
      await dialog.getByLabel(form.typed, { exact: true }).fill("enaex");
      await page.keyboard.press("Escape");
      const confirm = page.getByRole("alertdialog", { name: "¿Descartar los cambios?" });
      await expect(confirm).toBeVisible();
      await settled(confirm);
      expect(await violations(page)).toEqual([]);
    });
  }
}

import { expect, test, type Locator, type Page } from "@playwright/test";
import { box, DESKTOP, MOBILE, near } from "./layout-helpers.ts";
import { F8_DATA, fillProposal, formCase, FORMS, openForm, openPage, PROPOSALS, settled, triggerOf } from "./form-dialog-fixtures.ts";
import { apiCalls } from "./pattern-fixtures.ts";
import { CUSTOMERS, list, mockApi } from "./api-mock.ts";
import { COMPLIANCE, PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";

/** Spec 022 phase 5 (T050, T051, T054): the shared form dialog measured in the browser for the nine forms F1-F9; T052 lives in form-dialog-lifecycle.spec.ts. */
const SMALL = { width: 1280, height: 720 } as const;
const CLOSE = "Cerrar";
const FOOTER = ".form-dialog-footer";
const BODY = ".form-dialog-body";
const DISCARD = "¿Descartar los cambios?";
const KEEP = "Seguir editando";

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

async function focusInside(dialog: Locator): Promise<boolean> {
  return dialog.evaluate((node) => node.contains(document.activeElement));
}

test.describe("022 T051 focus, keyboard and discard", () => {
  test.beforeEach(async ({ page }) => { await page.setViewportSize(DESKTOP); });

  for (const form of FORMS) {
    test("022 AC-05 " + form.id + " " + form.title + " hands focus back to the element that opened it", async ({ page }) => {
      await openPage(page, form);
      await openForm(page, form);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(triggerOf(page, form)).toBeFocused();
    });
  }

  test("022 AC-04 Tab and Shift+Tab stay inside the dialog; the page behind is unreachable", async ({ page }) => {
    const form = formCase("F1");
    await openPage(page, form);
    const dialog = await openForm(page, form);
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInside(dialog)).toBe(true);
    }
    await dialog.getByLabel(form.first, { exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    expect(await focusInside(dialog)).toBe(true);
    await expect(dialog.getByLabel(form.first, { exact: true })).not.toBeFocused();
  });

  const WAYS = [
    { name: "Escape", close: async (page: Page): Promise<void> => { await page.keyboard.press("Escape"); } },
    { name: "the overlay", close: async (page: Page): Promise<void> => { await page.mouse.click(8, 8); } },
    { name: "the X", close: async (page: Page): Promise<void> => { await page.getByRole("dialog").getByRole("button", { name: CLOSE }).click(); } },
    { name: "Cancelar", close: async (page: Page): Promise<void> => { await page.getByRole("dialog").locator(FOOTER).getByRole("button", { name: "Cancelar" }).click(); } },
  ] as const;

  for (const way of WAYS) {
    test("022 AC-06 AC-07 " + way.name + " closes a clean dialog at once and asks first on a dirty one", async ({ page }) => {
      const form = formCase("F1");
      await openPage(page, form);
      await openForm(page, form);
      await way.close(page);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      const dialog = await openForm(page, form);
      const field = dialog.getByLabel(form.typed, { exact: true });
      await field.fill("habitat");
      await way.close(page);
      const confirm = page.getByRole("alertdialog", { name: DISCARD });
      await expect(confirm).toBeVisible();
      // The confirmation's own X carries the same label; the footer button comes first in the DOM.
      const keep = confirm.getByRole("button", { name: KEEP }).first();
      await expect(keep).toBeFocused();
      await keep.click();
      await expect(confirm).toHaveCount(0);
      await expect(field).toHaveValue("habitat");
      expect(await focusInside(dialog)).toBe(true);
    });
  }

  test("022 AC-07 D-3 Escape in the confirmation keeps editing; Descartar closes and the next open is empty", async ({ page }) => {
    const form = formCase("F1");
    await openPage(page, form);
    let dialog = await openForm(page, form);
    await dialog.getByLabel(form.typed, { exact: true }).fill("habitat");
    await page.keyboard.press("Escape");
    const confirm = page.getByRole("alertdialog", { name: DISCARD });
    await expect(confirm).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(confirm).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel(form.typed, { exact: true })).toHaveValue("habitat");
    await page.keyboard.press("Escape");
    await page.getByRole("alertdialog", { name: DISCARD }).getByRole("button", { name: "Descartar" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(triggerOf(page, form)).toBeFocused();
    dialog = await openForm(page, form);
    await expect(dialog.getByLabel(form.typed, { exact: true })).toHaveValue("");
  });

  for (const id of ["F2", "F5"]) {
    const form = formCase(id);
    test("022 AC-05 AC-17 AC-18 " + id + " " + form.title + " opens from the row menu by keyboard and focus returns to the row button", async ({ page }) => {
      await openPage(page, form);
      const trigger = triggerOf(page, form);
      await trigger.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("menuitem", { name: form.menu?.item ?? "" })).toBeFocused();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: form.title });
      await expect(dialog.getByLabel(form.first, { exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(trigger).toBeFocused();
    });
  }

  for (const chord of ["Control+Enter", "Meta+Enter"]) {
    test("022 AC-08 F8 " + chord + " in the prompt sends once; plain Enter adds a line", async ({ page }) => {
      const calls = apiCalls(page, PROPOSALS);
      const form = formCase("F8");
      await openPage(page, form, { extra: F8_DATA });
      const dialog = await openForm(page, form);
      const prompt = await fillProposal(dialog);
      await prompt.press("End");
      await prompt.press("Enter");
      await expect(prompt).toHaveValue(/\n$/u);
      expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(0);
      await prompt.press(chord);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(calls.filter((call) => call.startsWith("POST"))).toHaveLength(1);
    });
  }
});


test.describe("022 T054 decision panel stays inline", () => {
  const pending = { ...PROPOSAL_DETAIL, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...COMPLIANCE, maxRecordsWithinLimit: true } } };
  const decided = (status: string): Record<string, unknown> => ({ ...PROPOSAL, status, reason: "Revisado" });
  const REASON = "Motivo";

  async function openDecision(page: Page): Promise<void> {
    await page.setViewportSize(DESKTOP);
    await mockApi(page, [
      CUSTOMERS,
      { path: "/api/v1/products", body: list([]) },
      { path: "/api/v1/repositories", body: list([]) },
      { method: "POST", path: PROPOSALS + "/" + PROPOSAL_ID + "/approve", body: decided("approved") },
      { method: "POST", path: PROPOSALS + "/" + PROPOSAL_ID + "/reject", body: decided("rejected") },
      { path: PROPOSALS + "/" + PROPOSAL_ID, body: pending },
      { path: PROPOSALS, body: list([{ ...PROPOSAL, status: "pending_approval" }]) },
    ]);
    await page.goto("/approvals?proposalId=" + PROPOSAL_ID);
    await expect(page.getByRole("button", { name: "Aprobar propuesta" })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }

  test("022 AC-20 D-2 approving happens in the detail panel without a modal", async ({ page }) => {
    await openDecision(page);
    const approve = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith(PROPOSAL_ID + "/approve"));
    await page.getByLabel(REASON).fill("Revisado");
    await page.getByRole("button", { name: "Aprobar propuesta" }).click();
    expect((await approve).postDataJSON()).toEqual({ reason: "Revisado" });
    await expect(page.locator("li[data-tone='success']")).toContainText("Propuesta aprobada");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("022 AC-20 D-2 rejecting with a reason asks in an alertdialog only, never a form dialog", async ({ page }) => {
    await openDecision(page);
    await page.getByLabel(REASON).fill("Revisado");
    await page.getByRole("button", { name: "Rechazar propuesta" }).click();
    const confirm = page.getByRole("alertdialog", { name: "¿Rechazar esta propuesta?" });
    await expect(confirm).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const reject = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith(PROPOSAL_ID + "/reject"));
    await confirm.getByRole("button", { name: "Rechazar propuesta" }).click();
    expect((await reject).postDataJSON()).toEqual({ reason: "Revisado" });
    await expect(page.locator("li[data-tone='success']")).toContainText("Propuesta rechazada");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});

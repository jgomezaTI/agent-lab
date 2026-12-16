import { expect, test, type Page } from "@playwright/test";
import { list } from "./api-mock.ts";
import { DESKTOP, open } from "./layout-helpers.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";

/** Spec 021 FR-019 / FR-023: one 150 ms transition on the five paint properties, and none at all with reduced motion. */
const VAULT = "/vault";
const PROPERTIES = "color, background-color, border-color, box-shadow, opacity";
const TARGETS = {
  button: "main header button.bg-primary",
  navLink: "nav[aria-label='Navegación principal'] a",
  row: "tbody tr",
  control: "main select, main input",
} as const;

async function transitions(page: Page): Promise<Record<string, readonly [string, string]>> {
  const entries = await Promise.all(
    Object.entries(TARGETS).map(async ([name, selector]) => {
      const values = await page.locator(selector).first().evaluate((element) => [getComputedStyle(element).transitionDuration, getComputedStyle(element).transitionProperty] as const);
      return [name, values] as const;
    }),
  );
  return Object.fromEntries(entries);
}

test("021 AC-13 buttons, nav links, table rows and form controls share the 150 ms transition on the five paint properties only", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT, { extra: [{ path: SECRETS, body: list([SECRET]) }] });
  const values = await transitions(page);
  for (const [name, [duration, properties]] of Object.entries(values)) {
    expect([name, duration], name).toEqual([name, "0.15s"]);
    expect([name, properties], name).toEqual([name, PROPERTIES]);
  }
});

test("021 AC-13 with reduced motion every transition is at most 0.01 ms and no pulse animation keeps running", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT, { extra: [{ path: SECRETS, body: list([SECRET]) }] });
  const values = await transitions(page);
  for (const [name, [duration]] of Object.entries(values)) expect(Number.parseFloat(duration) * 1000, name).toBeLessThanOrEqual(0.01);
  const running = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && Number(animation.effect?.getTiming().duration ?? 0) > 0.01).length);
  expect(running).toBe(0);
});

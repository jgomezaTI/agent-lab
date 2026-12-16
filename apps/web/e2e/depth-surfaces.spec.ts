import { expect, test, type Page } from "@playwright/test";
import { list, mockApi } from "./api-mock.ts";
import { DESKTOP, open } from "./layout-helpers.ts";
import { EMPTY_PAGES, ROUTES, VAULT_STATUS } from "./shell-fixtures.ts";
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

test("021 AC-15 while the session loads the page shows a busy shell skeleton and never a visible Cargando…", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await mockApi(page, [...EMPTY_PAGES, VAULT_STATUS]);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/auth/me", async (route) => {
    await gate;
    await route.fallback();
  });
  await page.goto(VAULT);
  const skeleton = page.locator("[data-shell-skeleton][aria-busy='true']");
  await expect(skeleton).toBeVisible();
  await expect(skeleton.locator(".sr-only")).toHaveText("Cargando");
  await expect(page.getByText("Cargando…")).toHaveCount(0);
  release();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
  await expect(page.getByText("Cargando…")).toHaveCount(0);
});

interface TypeSample { readonly tag: string; readonly size: number; readonly weight: string; readonly tracking: string; readonly isSemibold: boolean }

/** Every visible element that renders its own text, with its computed type (spec 021 FR-024). */
async function typeSamples(page: Page): Promise<readonly TypeSample[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((element) => element.checkVisibility() && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== ""))
      .map((element) => {
        const style = getComputedStyle(element);
        return { tag: element.tagName, size: Number.parseFloat(style.fontSize), weight: style.fontWeight, tracking: style.letterSpacing, isSemibold: style.fontWeight === "600" };
      }),
  );
}

const WEIGHTS: readonly string[] = ["400", "500", "600"];
const SIZES: readonly number[] = [12, 13, 14, 16, 24];
const BODY_MAX = 14;

for (const route of ROUTES) {
  test("021 AC-17 " + route.path + " uses weights 400/500/600, sizes 12/13/14/16/24 px, titles with -0.02em tracking and none on small text", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, route.path);
    const samples = await typeSamples(page);
    expect(samples.length).toBeGreaterThan(0);
    expect([...new Set(samples.map((sample) => sample.weight))].filter((weight) => !WEIGHTS.includes(weight))).toEqual([]);
    expect([...new Set(samples.map((sample) => sample.size))].filter((size) => !SIZES.includes(size))).toEqual([]);
    expect(samples.filter((sample) => sample.size <= BODY_MAX && sample.tracking !== "normal")).toEqual([]);
    const h1 = samples.filter((sample) => sample.tag === "H1");
    expect(h1.map((sample) => [sample.size, sample.tracking])).toEqual([[24, "-0.48px"]]);
    const sectionTitles = samples.filter((sample) => sample.tag === "H2" && sample.isSemibold);
    for (const title of sectionTitles) expect([title.size, title.tracking]).toEqual([16, "-0.32px"]);
  });
}

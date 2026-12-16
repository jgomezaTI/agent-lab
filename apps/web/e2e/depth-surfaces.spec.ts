import { expect, test, type Page } from "@playwright/test";
import { list, mockApi } from "./api-mock.ts";
import { AUDIT, DESKTOP, EVENTS, open, THEMES, type Theme } from "./layout-helpers.ts";
import { PROPOSAL, PROPOSAL_DETAIL, PROPOSAL_ID } from "./proposal-fixtures.ts";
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

/** FR-001 literal surface values; the browser resolves them through a probe so the comparison is exact. */
const SURFACES: Readonly<Record<Theme, Readonly<Record<"canvas" | "sidebar" | "card", string>>>> = {
  light: { canvas: "oklch(0.965 0.005 265)", sidebar: "oklch(0.94 0.006 265)", card: "oklch(1 0 0)" },
  dark: { canvas: "oklch(0.16 0.006 265)", sidebar: "oklch(0.13 0.006 265)", card: "oklch(0.21 0.007 265)" },
};
const SURFACE_SELECTORS = { canvas: "div.min-h-screen.bg-background", sidebar: "aside", card: "main .shadow-card" } as const;
const SURFACE_VIEWS = [
  { path: "/", extra: [] },
  { path: "/mcp-tools", extra: [] },
  { path: "/activity", extra: [{ path: AUDIT, body: list(EVENTS) }] },
] as const;
const MAX_BLUR = 32;
const DETAIL_ROUTES = [{ path: "/api/v1/change-proposals/" + PROPOSAL_ID, body: PROPOSAL_DETAIL }, { path: "/api/v1/change-proposals", body: list([PROPOSAL]) }] as const;

/** What the browser computes for a CSS value on a throwaway element inside main (same theme scope). */
async function resolved(page: Page, property: "backgroundColor" | "boxShadow", value: string): Promise<string> {
  return page.evaluate(({ name, css }) => {
    const probe = document.createElement("div");
    probe.style[name] = css;
    document.querySelector("main")?.append(probe);
    const computed = getComputedStyle(probe)[name];
    probe.remove();
    return computed;
  }, { name: property, css: value });
}

const EMPTY_LAYER = "rgba(0, 0, 0, 0) 0px 0px 0px 0px";

/** Tailwind v4 prefixes every box-shadow with four transparent ring/inset layers; drop them before comparing. */
function visibleShadow(shadow: string): string {
  return shadow.split(/,\s*(?![^(]*\))/u).filter((layer) => layer.trim() !== EMPTY_LAYER).join(", ");
}

async function computed(page: Page, selector: string, property: "backgroundColor" | "boxShadow" | "borderTopWidth"): Promise<string> {
  const value = await page.locator(selector).first().evaluate((element, name) => getComputedStyle(element)[name], property);
  return property === "boxShadow" ? visibleShadow(value) : value;
}

/** Blur radius (third length) of every layer of a box-shadow. */
function blurs(shadow: string): number[] {
  return shadow.split(/,(?![^(]*\))/u).map((layer) => Number.parseFloat([...layer.matchAll(/(-?[\d.]+)px/gu)][2]?.[1] ?? "0"));
}

for (const theme of THEMES) {
  for (const view of SURFACE_VIEWS) {
    test("021 AC-01 " + view.path + " in " + theme + ": canvas, sidebar and card use the FR-001 surfaces, differ pairwise, and the card has no border but the card shadow", async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await open(page, view.path, { theme, extra: [...view.extra] });
      const actual = await Promise.all((["canvas", "sidebar", "card"] as const).map((name) => computed(page, SURFACE_SELECTORS[name], "backgroundColor")));
      const expected = await Promise.all((["canvas", "sidebar", "card"] as const).map((name) => resolved(page, "backgroundColor", SURFACES[theme][name])));
      expect(actual).toEqual(expected);
      expect(new Set(actual).size).toBe(3);
      expect(await computed(page, SURFACE_SELECTORS.card, "borderTopWidth")).toBe("0px");
      expect(await computed(page, SURFACE_SELECTORS.card, "boxShadow")).toBe(await resolved(page, "boxShadow", "var(--shadow-card-value)"));
    });
  }

  test("021 AC-02 row menu and master-detail panel use the popover shadow, the confirm dialog the dialog shadow, no blur above 32 px, " + theme, async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await open(page, VAULT, { theme, extra: [{ path: SECRETS, body: list([SECRET]) }] });
    const popover = await resolved(page, "boxShadow", "var(--shadow-popover-value)");
    const dialog = await resolved(page, "boxShadow", "var(--shadow-dialog-value)");
    await page.getByRole("button", { name: "Acciones para " + SECRET.name }).click();
    const menu = await computed(page, "[role='menu']", "boxShadow");
    expect(menu).toBe(popover);
    await page.getByRole("menuitem", { name: "Revocar" }).click();
    const confirm = await computed(page, "[role='alertdialog']", "boxShadow");
    expect(confirm).toBe(dialog);
    await page.keyboard.press("Escape");
    await open(page, "/mcp-factory", { theme, extra: [...DETAIL_ROUTES] });
    await page.getByRole("button", { name: "Ver detalle" }).click();
    const panel = visibleShadow(await page.getByRole("region", { name: "Detalle de la propuesta" }).evaluate((element) => getComputedStyle(element).boxShadow));
    expect(panel).toBe(popover);
    expect(Math.max(...[menu, confirm, panel].flatMap(blurs))).toBeLessThanOrEqual(MAX_BLUR);
  });
}

test("021 AC-02 in forced colors the card, the row menu and the dialog get a 1 px solid border", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT, { extra: [{ path: SECRETS, body: list([SECRET]) }] });
  const border = (selector: string): Promise<string> => page.locator(selector).first().evaluate((element) => getComputedStyle(element).borderTopWidth + " " + getComputedStyle(element).borderTopStyle);
  expect(await border("main .shadow-card")).toBe("1px solid");
  await page.getByRole("button", { name: "Acciones para " + SECRET.name }).click();
  expect(await border("[role='menu']")).toBe("1px solid");
  await page.getByRole("menuitem", { name: "Revocar" }).click();
  expect(await border("[role='alertdialog']")).toBe("1px solid");
});

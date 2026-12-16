import { expect, test } from "@playwright/test";
import { list } from "./api-mock.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";
import { ROUTES } from "./shell-fixtures.ts";
import { AUDIT, box, CONTROL, DESKTOP, EVENTS, HEADER, MOBILE, near, NEW_SECRET, open, SIDEBAR, THEMES, token, TRANSPARENT, VAULT } from "./layout-helpers.ts";

/** Spec 020 page frame: borders, main, header, sections, shell (AC-01 to AC-04, AC-11). */
test("020 AC-01 every drawn border except controls, focus and errors is the --border token, in both themes", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  for (const theme of THEMES) {
    for (const path of ["/", VAULT, "/clients", "/integrations", "/mcp-tools", "/activity"]) {
      await open(page, path, { theme, extra: [{ path: SECRETS, body: list([SECRET]) }, { path: AUDIT, body: list(EVENTS.slice(0, 3)) }] });
      const border = await token(page, "--border", "border-color");
      const strays = await page.evaluate(([expected, clear]) => {
        const found: string[] = [];
        for (const element of document.querySelectorAll("body *")) {
          const css = getComputedStyle(element);
          if (css.borderTopStyle === "none" || parseFloat(css.borderTopWidth) === 0) continue;
          if (css.borderTopColor === expected || css.borderTopColor === clear) continue;
          if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(element.tagName)) continue;
          found.push(`${element.tagName.toLowerCase()}.${(element.getAttribute("class") ?? "").slice(0, 60)} ${css.borderTopColor}`);
        }
        return found;
      }, [border, TRANSPARENT] as const);
      expect(strays, `${path} ${theme}`).toEqual([]);
    }
  }
});

test("020 AC-02 main keeps 32 px gutters, 32 px top padding, at most 1280 px, 24 px under the header; 375 px has 16 px gutters and no sideways scroll", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  for (const route of ROUTES) {
    await open(page, route.path);
    const main = await box(page.locator("main"));
    expect(main.x, route.path).toBe(SIDEBAR);
    expect(main.width, route.path).toBeLessThanOrEqual(1280);
    const padding = await page.locator("main").evaluate((element) => { const css = getComputedStyle(element); return [css.paddingLeft, css.paddingRight, css.paddingTop]; });
    expect(padding, route.path).toEqual(["32px", "32px", "32px"]);
    const header = await box(page.locator(HEADER));
    const body = await box(page.locator("main > div").first());
    near(body.y - header.bottom, 24);
  }
  await page.setViewportSize(MOBILE);
  for (const route of ROUTES) {
    await open(page, route.path);
    const padding = await page.locator("main").evaluate((element) => [getComputedStyle(element).paddingLeft, getComputedStyle(element).paddingRight]);
    expect(padding, route.path).toEqual(["16px", "16px"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), route.path).toBe(MOBILE.width);
  }
});

test("020 AC-03 the header is 8 px breadcrumb, 24/32 px title, 4 px description of at most 65ch, and its 36 px action starts at the title's top edge", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await open(page, VAULT);
  const crumb = await box(page.locator("main > header nav"));
  const title = page.getByRole("heading", { level: 1 });
  const heading = await box(title);
  const description = page.locator("main > header p").first();
  near(heading.y - crumb.bottom, 8);
  expect(heading.height).toBe(32);
  expect(await title.evaluate((element) => getComputedStyle(element).fontSize)).toBe("24px");
  near((await box(description)).y - heading.bottom, 4);
  const measure = await description.evaluate((element) => ({ max: parseFloat(getComputedStyle(element).maxWidth), size: parseFloat(getComputedStyle(element).fontSize) }));
  expect(measure.max).toBeLessThanOrEqual(measure.size * 65);
  const action = await box(page.locator(HEADER).getByRole("button", { name: NEW_SECRET }));
  expect(action.height).toBe(CONTROL);
  near(action.y, heading.y, 2);
  await page.setViewportSize(MOBILE);
  const stacked = await box(page.locator(HEADER).getByRole("button", { name: NEW_SECRET }));
  near(stacked.y - (await box(page.locator("main > header p").first())).bottom, 16);
});

test("020 AC-04 sections are 32 px apart, their 16 px semibold title is 12 px from the content", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  for (const path of ["/clients", "/mcp-tools", "/integrations"]) {
    await open(page, path);
    const regions = page.locator("main > div > section").filter({ visible: true });
    const count = await regions.count();
    expect(count, path).toBeGreaterThanOrEqual(2);
    for (let index = 0; index < count - 1; index += 1) {
      const current = await box(regions.nth(index));
      const next = await box(regions.nth(index + 1));
      near(next.y - current.bottom, 32);
    }
    const section = regions.filter({ has: page.locator("h2:not(.sr-only)") }).first();
    const title = section.getByRole("heading", { level: 2 }).first();
    expect(await title.evaluate((element) => [getComputedStyle(element).fontSize, getComputedStyle(element).fontWeight])).toEqual(["16px", "600"]);
    const row = await box(title.locator("xpath=.."));
    const content = await box(section.locator("xpath=./*[2]"));
    near(content.y - row.bottom, 12);
  }
});

test("020 AC-11 021 AC-07 the mobile bar is 56 px with the brand at 16 px and a 32 px Menú; in the sidebar groups are 16 px apart and Salir is a ghost button", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await open(page, VAULT);
  const bar = await box(page.locator("body > div > div > header, header.lg\\:hidden").first());
  expect(bar.height).toBe(56);
  const brand = await box(page.locator("header.lg\\:hidden p").first());
  expect(brand.x).toBe(16);
  // 021 FR-011: the 32 px icon pill now starts the title row at 16 px; the h1 follows 12 px later.
  expect((await box(page.locator("[data-page-icon]"))).x).toBe(16);
  expect((await box(page.getByRole("heading", { level: 1 }))).x).toBe(16 + 32 + 12);
  // 021 review B6: the description starts under the title, not under the icon.
  expect((await box(page.locator("header h1 + p").first())).x).toBe(16 + 32 + 12);
  expect((await box(page.getByRole("button", { name: "Menú" }))).height).toBe(32);
  await page.setViewportSize(DESKTOP);
  const nav = page.getByRole("navigation", { name: "Navegación principal" });
  const groups = nav.locator("> div");
  const count = await groups.count();
  expect(count).toBeGreaterThanOrEqual(2);
  for (let index = 0; index < count - 1; index += 1) near((await box(groups.nth(index + 1))).y - (await box(groups.nth(index))).bottom, 16);
  const title = await box(groups.nth(1).locator("> p"));
  expect(title.height).toBe(24);
  near((await box(groups.nth(1).locator("li").first())).y - title.bottom, 4);
  const exit = page.getByRole("button", { name: "Salir" });
  expect(await exit.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe(TRANSPARENT);
  expect((await box(exit)).height).toBe(32);
  expect((await box(page.locator("aside"))).width).toBe(SIDEBAR);
});


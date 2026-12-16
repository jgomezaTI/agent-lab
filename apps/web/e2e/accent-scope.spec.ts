import { expect, test, type Page } from "@playwright/test";
import { list, mockApi, type MockRoute } from "./api-mock.ts";
import { parseColor } from "./color-helpers.ts";
import { AUDIT, EVENTS, open, THEMES } from "./layout-helpers.ts";
import { CONNECTION, REPOSITORY, SECRET, SECRETS } from "./pattern-fixtures.ts";
import { PROPOSAL } from "./proposal-fixtures.ts";
import { ROUTES, setThemeCookie } from "./shell-fixtures.ts";

/**
 * Spec 021 FR-006 / AC-05: the brand accent (hue 272, chroma > 0.05) appears only on the primary button, the current
 * nav item, the focused element, the open row (aria-current="true") and decorative aria-hidden avatars.
 */
const BRAND_HUE = 272;
const HUE_TOLERANCE = 12;
const MIN_ACCENT_CHROMA = 0.05;

const DATA: readonly MockRoute[] = [
  { path: SECRETS, body: list([SECRET]) },
  { path: "/api/v1/change-proposals", body: list([PROPOSAL]) },
  { path: "/api/v1/repositories", body: list([REPOSITORY]) },
  { path: "/api/v1/integrations/jira/connections", body: list([CONNECTION]) },
  { path: AUDIT, body: list(EVENTS.slice(0, 5)) },
];

async function offenders(page: Page): Promise<readonly string[]> {
  const samples = await page.evaluate(() => {
    const allowed = (element: Element): boolean =>
      element.closest("[aria-current='page'], [aria-current='true'], [aria-hidden='true'][data-avatar]") !== null ||
      element === document.activeElement;
    const isPrimaryButton = (element: Element): boolean => element.closest("button, a")?.className.includes("bg-primary ") === true;
    const out: { tag: string; className: string; property: string; value: string }[] = [];
    for (const element of document.querySelectorAll("body *")) {
      if (allowed(element) || isPrimaryButton(element)) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || style.display === "none") continue;
      const props: [string, string][] = [["color", style.color], ["background-color", style.backgroundColor]];
      if (Number.parseFloat(style.borderTopWidth) > 0) props.push(["border-color", style.borderTopColor]);
      if (style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0) props.push(["outline-color", style.outlineColor]);
      if (element instanceof SVGElement) props.push(["stroke", style.stroke], ["fill", style.fill]);
      for (const [property, value] of props) out.push({ tag: element.tagName.toLowerCase(), className: element.getAttribute("class") ?? "", property, value });
    }
    return out;
  });
  return samples.flatMap((sample) => {
    const color = parseColor(sample.value);
    if (color === null || color.alpha === 0) return [];
    const isBrand = color.c > MIN_ACCENT_CHROMA && Math.abs(color.h - BRAND_HUE) <= HUE_TOLERANCE;
    return isBrand ? [sample.tag + "." + sample.className.split(" ").join(".") + " " + sample.property + "=" + sample.value] : [];
  });
}

for (const theme of THEMES) {
  for (const route of ROUTES) {
    test("021 AC-05 no accent outside its four roles on " + route.path + " in " + theme, async ({ page }) => {
      await open(page, route.path, { theme, extra: DATA });
      await page.locator("body").click({ position: { x: 1, y: 1 } });
      expect(await offenders(page)).toEqual([]);
    });
  }

  test("021 AC-05 no accent outside its four roles on the login page in " + theme, async ({ page }) => {
    await setThemeCookie(page, theme);
    await mockApi(page, [{ path: "/api/v1/auth/me", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/", correlationId: "e2e" } }]);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await offenders(page)).toEqual([]);
  });
}


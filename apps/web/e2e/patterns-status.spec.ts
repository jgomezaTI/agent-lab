import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { CUSTOMERS, list, mockApi } from "./api-mock.ts";
import { SECRET, SECRETS } from "./pattern-fixtures.ts";
import { PROPOSAL } from "./proposal-fixtures.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Spec 019 T022: status badges read as text plus a shape per tone, never color alone, in both themes. */
const SHAPE = "[data-tone-shape]";
const REVOKED = { ...SECRET, id: "45444444-4444-4444-8444-444444444444", name: "enaex-jira", status: "revoked" };
const PROPOSALS = ["pending_approval", "gate_failed", "pr_open", "rejected"].map((status, index) => ({ ...PROPOSAL, id: PROPOSAL.id.slice(0, -1) + String(index), status }));

interface BadgeFacts {
  readonly tone: string;
  readonly text: string;
  readonly shape: string;
  readonly isHidden: boolean;
}

async function badges(page: Page): Promise<readonly BadgeFacts[]> {
  return page.locator("[data-tone]").evaluateAll((nodes, selector) => nodes.map((node) => {
    const shape = node.querySelector(selector);
    return { tone: node.getAttribute("data-tone") ?? "", text: node.textContent.trim(), shape: shape?.className ?? "", isHidden: shape?.getAttribute("aria-hidden") === "true" };
  }), SHAPE);
}

function shapesPerTone(facts: readonly BadgeFacts[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const fact of facts) map.set(fact.tone, (map.get(fact.tone) ?? new Set<string>()).add(fact.shape));
  return map;
}

for (const theme of ["light", "dark"] as const) {
  test("019 AC-06 AC-11 status badges carry text and a distinct shape per tone in " + theme, async ({ page }) => {
    await setThemeCookie(page, theme);
    await mockApi(page, [{ path: SECRETS, body: list([SECRET, REVOKED]) }, { path: "/api/v1/change-proposals", body: list(PROPOSALS) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
    await page.goto("/vault");
    await expect(page.getByRole("cell", { name: "Activo" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Revocado" })).toBeVisible();
    const vault = await badges(page);
    expect(vault.map((fact) => fact.tone)).toEqual(["success", "neutral"]);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.goto("/mcp-factory");
    await expect(page.getByRole("cell", { name: "Pendiente de aprobación" })).toBeVisible();
    const factory = await badges(page);
    const all = [...vault, ...factory];
    expect(all.every((fact) => fact.text.length > 0 && fact.isHidden)).toBe(true);
    const perTone = shapesPerTone(all);
    expect([...perTone.values()].every((shapes) => shapes.size === 1)).toBe(true);
    const shapes = [...perTone.values()].map((set) => [...set][0]);
    expect(new Set(shapes).size).toBe(shapes.length);
    expect(perTone.size).toBeGreaterThanOrEqual(3);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}

test("019 AC-06 forced-colors keeps every badge shape visible against the canvas", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await mockApi(page, [{ path: SECRETS, body: list([SECRET, REVOKED]) }, { path: "/api/v1/change-proposals", body: list(PROPOSALS) }, CUSTOMERS, ...EMPTY_PAGES, VAULT_STATUS]);
  for (const path of ["/vault", "/mcp-factory"]) {
    await page.goto(path);
    await expect(page.locator(SHAPE).first()).toBeVisible();
    const shapes = await page.locator(SHAPE).evaluateAll((nodes) => nodes.map((node) => {
      const style = getComputedStyle(node);
      const canvas = getComputedStyle(document.body).backgroundColor;
      const box = node.getBoundingClientRect();
      const isFilled = style.backgroundColor !== canvas;
      const hasBorder = Number.parseFloat(style.borderTopWidth) >= 1 && style.borderTopColor !== canvas;
      return { tone: node.parentElement?.getAttribute("data-tone") ?? "", size: Math.min(box.width, box.height), isFilled, hasBorder };
    }));
    expect(shapes.length).toBeGreaterThan(0);
    for (const shape of shapes) {
      expect(shape.size, shape.tone).toBeGreaterThanOrEqual(8);
      expect(shape.isFilled || shape.hasBorder, shape.tone).toBe(true);
      if (["success", "danger", "merged"].includes(shape.tone)) expect(shape.isFilled, shape.tone).toBe(true);
    }
  }
});

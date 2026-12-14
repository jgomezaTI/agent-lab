import { expect, type Locator, type Page } from "@playwright/test";
import { CUSTOMERS, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
import { EMPTY_PAGES, setThemeCookie, VAULT_STATUS } from "./shell-fixtures.ts";

/** Shared measuring helpers of the spec 020 layout specs. */
export const DESKTOP = { width: 1440, height: 900 } as const;
export const MOBILE = { width: 375, height: 812 } as const;
export const SIDEBAR = 240;
export const CONTROL = 36;
export const AUDIT = "/api/v1/audit-logs";
export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];
export interface Rect { x: number; y: number; width: number; height: number; right: number; bottom: number }

export const VAULT = "/vault";
export const APPROVALS = "/approvals";
export const STATE = "Estado";
export const CUSTOMER = "Cliente";
export const CLEAR = "Limpiar filtros";
export const NEW_SECRET = "Nuevo secreto";
export const HEADER = "main > header";
export const NO_SECRETS = "Aún no hay secretos";
export const CONNECTIONS = "/api/v1/integrations/jira/connections";
export const TRANSPARENT = "rgba(0, 0, 0, 0)";

export const EVENTS = Array.from({ length: 20 }, (_, index) => ({
  id: `e${String(index)}`, eventKey: "vault.secret_rotated", entityType: "SecretReference", recordId: "s1", actorId: "5f0c9a52-1111-4111-8111-111111111111",
  customerId: null, result: "success", correlationId: "7d0e6c1a-2222-4222-8222-222222222222", metadata: {}, createdAt: STAMP,
}));

export interface OpenOptions {
  readonly theme?: Theme;
  readonly extra?: readonly MockRoute[];
}

export async function open(page: Page, path: string, options: OpenOptions = {}): Promise<void> {
  await setThemeCookie(page, options.theme ?? "light");
  const extra = options.extra ?? [];
  const overridden = new Set(extra.map((route) => route.path));
  await mockApi(page, [...extra, CUSTOMERS, ...EMPTY_PAGES.filter((route) => !overridden.has(route.path) && route.path !== CUSTOMERS.path), VAULT_STATUS]);
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

export async function box(locator: Locator): Promise<Rect> {
  const rect = await locator.boundingBox();
  if (rect === null) throw new Error("element has no box");
  return { ...rect, right: rect.x + rect.width, bottom: rect.y + rect.height };
}

export const near = (actual: number, expected: number, tolerance = 1): void => { expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance); };

/** Resolved value of a design token, read through a probe so it compares with computed colors. */
export async function token(page: Page, name: string, property: "border-color" | "color"): Promise<string> {
  return page.evaluate(([variable, prop]) => {
    const probe = document.createElement("div");
    probe.style.setProperty(prop === "color" ? "color" : "border", prop === "color" ? `var(${variable})` : `1px solid var(${variable})`);
    document.body.append(probe);
    const value = prop === "color" ? getComputedStyle(probe).color : getComputedStyle(probe).borderTopColor;
    probe.remove();
    return value;
  }, [name, property] as const);
}

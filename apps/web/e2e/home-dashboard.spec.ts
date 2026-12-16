import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { list, mockApi, STAMP, type MockRoute } from "./api-mock.ts";
import { setThemeCookie } from "./shell-fixtures.ts";

const SECRETS = "/api/v1/secrets";
const CARD = "[data-card]";
const total = (count: number): unknown => ({ items: [], page: 1, pageSize: 1, total: count });
const EVENTS = Array.from({ length: 5 }, (_, index) => ({
  id: `e${String(index)}`,
  eventKey: "auth.login_succeeded",
  entityType: "user",
  recordId: "u1",
  actorId: "ana",
  customerId: null,
  result: "success",
  correlationId: null,
  metadata: {},
  createdAt: STAMP,
}));
const COUNTS: readonly MockRoute[] = [
  { path: "/api/v1/clients", body: total(12) },
  { path: SECRETS, body: total(7) },
  { path: "/api/v1/change-proposals", body: total(3) },
  { path: "/api/v1/integrations/jira/connections", body: total(2) },
  { path: "/api/v1/integrations/jira/deliveries", body: total(0) },
  { path: "/api/v1/audit-logs", body: list(EVENTS) },
];
const EXPECTED = [
  "/api/v1/audit-logs?pageSize=5",
  "/api/v1/change-proposals?status=pending_approval&sort=createdAt&order=desc&pageSize=100",
  "/api/v1/clients?status=active&sort=createdAt&order=desc&pageSize=100",
  "/api/v1/integrations/jira/connections?sort=createdAt&order=desc&pageSize=100",
  "/api/v1/integrations/jira/deliveries?status=failed&sort=createdAt&order=desc&pageSize=100",
  "/api/v1/secrets?status=active&sort=createdAt&order=desc&pageSize=100",
] as const;

/** Path plus its query parameters in a fixed order, so assertions compare URLSearchParams and not string order (spec 021 T071). */
function normalized(call: string): string {
  const url = new URL(call, "http://e2e.local");
  return url.pathname + "?" + [...url.searchParams].map(([key, value]) => key + "=" + value).sort().join("&");
}

function apiCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/v1/") && url.pathname !== "/api/v1/auth/me") calls.push(url.pathname + url.search);
  });
  return calls;
}

for (const theme of ["light", "dark"] as const) {
  test(`018 AC-05 021 AC-11 the dashboard shows totals from existing endpoints in ${theme}`, async ({ page }) => {
    await setThemeCookie(page, theme);
    const calls = apiCalls(page);
    await mockApi(page, COUNTS);
    await page.goto("/");
    for (const value of ["12", "7", "3", "2", "0"]) await expect(page.locator(CARD).getByText(value, { exact: true })).toBeVisible();
    await expect(page.getByText("Todas las entregas se procesaron bien.")).toBeVisible();
    await expect(page.getByRole("region", { name: "Actividad reciente" }).getByRole("listitem")).toHaveCount(5);
    // 021 FR-016 (DV-3): each card holds exactly its sparkline and no other icon.
    await expect(page.locator(CARD + " svg")).toHaveCount(5);
    await expect(page.locator(CARD + " svg[data-sparkline][aria-hidden='true']")).toHaveCount(5);
    await expect(page.locator(CARD + " [data-trend]")).toHaveCount(5);
    expect([...new Set(calls.map(normalized))].sort()).toEqual(EXPECTED.map(normalized).sort());
    expect(calls.filter((call) => new URL(call, "http://e2e.local").searchParams.get("pageSize") === "1")).toEqual([]);
    await page.getByRole("link", { name: "Revisar aprobaciones" }).click();
    await expect(page).toHaveURL(/\/approvals/);
    await page.goto("/");
    await expect(page.locator(CARD)).toHaveCount(5);
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });
}

test("018 AC-05 one failing endpoint only affects its card and Reintentar asks once more", async ({ page }) => {
  const calls = apiCalls(page);
  await mockApi(page, [{ path: SECRETS, status: 500, body: { type: "about:blank", title: "Error", status: 500, instance: "/", correlationId: "e2e" } }, ...COUNTS]);
  await page.goto("/");
  const card = page.locator("[data-card=active-secrets]");
  await expect(card.getByText("No disponible")).toBeVisible();
  await expect(page.getByText("No disponible")).toHaveCount(1);
  const before = calls.filter((call) => call.startsWith(SECRETS)).length;
  await card.getByRole("button", { name: "Reintentar" }).click();
  await expect.poll(() => calls.filter((call) => call.startsWith(SECRETS)).length).toBe(before + 1);
});

test("018 AC-05 a card without read ability is absent and its endpoint is not called", async ({ page }) => {
  const calls = apiCalls(page);
  await mockApi(page, [{ path: "/api/v1/auth/me", body: { sub: "u2", isGlobal: false, customerIds: [], permissions: ["clients:ver"] } }, ...COUNTS]);
  await page.goto("/");
  await expect(page.locator(CARD)).toHaveCount(1);
  await expect(page.getByText("12", { exact: true })).toBeVisible();
  expect([...new Set(calls.map(normalized))]).toEqual([normalized("/api/v1/clients?status=active&sort=createdAt&order=desc&pageSize=100")]);
});

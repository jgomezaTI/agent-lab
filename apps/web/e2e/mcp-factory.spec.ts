import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";

const ID = "44444444-4444-4444-8444-444444444444";
const compliance = {
  usesGoldenWrapper: true,
  zodSchema: true,
  timeoutWithinLimit: true,
  maxRecordsWithinLimit: false,
  piiMaskedAudit: true,
  dryRunForWrites: true,
  dependencyAllowlist: true,
  sastClean: true,
  secretScanClean: true,
};
const proposal = {
  id: ID,
  customerId: CUSTOMER_ID,
  productId: "p1",
  repositoryId: "r1",
  mode: "mcp_custom_tool",
  toolName: "moodle_usuarios_listar",
  riskTier: "read_only",
  status: "gate_failed",
  baseBranch: "master",
  targetBranch: "testing",
  baseCommitSha: "a".repeat(40),
  featureBranch: null,
  errorCode: null,
  prNumber: null,
  prUrl: null,
  requestedById: "u-author",
  approvedById: null,
  createdAt: STAMP,
};
const detail = {
  ...proposal,
  prompt: "Listar usuarios del LMS paginados",
  diffText: "+++ b/tools/custom/moodle_usuarios_listar.ts\n+export default tool;\n",
  report: { isPassed: false, findings: [{ rule: "MCP-004", category: "contract", path: "tools/custom/moodle_usuarios_listar.ts" }], compliance },
  artifacts: [],
};
const FORM_NAME = "Generar propuesta";
const PROPOSAL_LIST = { path: "/api/v1/change-proposals", body: list([proposal]) } as const;
const BASE_ROUTES = [CUSTOMERS, { path: "/api/v1/products", body: list([]) }, { path: "/api/v1/repositories", body: list([]) }] as const;

test("AC-02 AC-08 019 AC-08 Fábrica MCP shows the blocked proposal with explicit rule codes, without axe violations", { tag: "@critical" }, async ({ page }) => {
  await mockApi(page, [...BASE_ROUTES, { path: `/api/v1/change-proposals/${ID}`, body: detail }, PROPOSAL_LIST]);
  await page.goto("/mcp-factory");
  await expect(page.getByRole("heading", { name: "Fábrica MCP" })).toBeVisible();
  await expect(page.getByRole("form", { name: FORM_NAME })).toBeHidden();
  await page.locator("main header").getByRole("button", { name: "Nueva propuesta" }).click();
  await expect(page.getByRole("form", { name: FORM_NAME })).toBeVisible();
  await page.getByRole("button", { name: "Ocultar" }).click();
  await expect(page.getByRole("form", { name: FORM_NAME })).toBeHidden();
  await expect(page.getByRole("cell", { name: "Bloqueada por controles" })).toBeVisible();
  await page.getByRole("button", { name: "Ver detalle" }).click();
  await expect(page).toHaveURL(new RegExp(`proposalId=${ID}`));
  await expect(page.getByText("Incumple contrato MCP MAS")).toBeVisible();
  await expect(page.getByText("MCP-004")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("AC-03 AC-06 Aprobaciones y PR approves with a reason, then opens the PR to testing", { tag: "@critical" }, async ({ page }) => {
  const pending = { ...detail, status: "pending_approval", report: { isPassed: true, findings: [], compliance: { ...compliance, maxRecordsWithinLimit: true } } };
  await mockApi(page, [
    ...BASE_ROUTES,
    { method: "POST", path: `/api/v1/change-proposals/${ID}/approve`, body: { ...proposal, status: "approved", reason: "ok" } },
    { path: `/api/v1/change-proposals/${ID}`, body: pending },
    { path: "/api/v1/change-proposals", body: list([{ ...proposal, status: "pending_approval" }]) },
  ]);
  await page.goto(`/approvals?proposalId=${ID}`);
  await expect(page.getByRole("heading", { name: "Aprobaciones y PR" })).toBeVisible();
  await expect(page.getByText("master → feature/agentlab-… → PR hacia testing")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aprobar propuesta" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  const approve = page.waitForRequest((request) => request.method() === "POST" && request.url().endsWith(`${ID}/approve`));
  await page.getByLabel("Motivo").fill("Revisado por segundo par");
  await page.getByRole("button", { name: "Aprobar propuesta" }).click();
  expect((await approve).postDataJSON()).toEqual({ reason: "Revisado por segundo par" });
});

for (const width of [1280, 1023, 320] as const) {
  test(`019 AC-10 Fábrica MCP master-detail at ${String(width)} px keeps the place and returns focus to the row`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await mockApi(page, [...BASE_ROUTES, { path: `/api/v1/change-proposals/${ID}`, body: detail }, PROPOSAL_LIST]);
    await page.goto("/mcp-factory");
    const open = page.getByRole("button", { name: "Ver detalle" });
    await open.click();
    const panel = page.getByRole("region", { name: "Detalle de la propuesta" });
    await expect(panel.getByText("MCP-004")).toBeVisible();
    const isWide = width >= 1024;
    await expect(page.getByRole("cell", { name: "Bloqueada por controles" })).toBeVisible({ visible: isWide });
    if (isWide) await expect(page.locator("tbody tr[aria-current='true']")).toHaveCount(1);
    if (!isWide) await expect(panel).toBeFocused();
    await expect(page.locator("main header nav").getByText("Propuesta " + ID)).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await panel.getByRole("button", { name: isWide ? "Cerrar detalle" : "Volver a la lista" }).click();
    await expect(page).not.toHaveURL(/proposalId=/u);
    await expect(open).toBeFocused();
  });
}

test("019 AC-10 a proposal that no longer exists says so in the panel", async ({ page }) => {
  await mockApi(page, [...BASE_ROUTES, { path: `/api/v1/change-proposals/${ID}`, status: 404, body: { type: "about:blank", title: "Not Found", status: 404, instance: "/", correlationId: "e2e" } }, PROPOSAL_LIST]);
  await page.goto(`/approvals?proposalId=${ID}&status=blocked`);
  await expect(page.getByText("Esta propuesta ya no existe.")).toBeVisible();
});

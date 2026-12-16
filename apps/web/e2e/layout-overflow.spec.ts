import { expect, test, type Page } from "@playwright/test";
import { CUSTOMER_ID, list, type MockRoute, STAMP } from "./api-mock.ts";
import { CONNECTION, REPOSITORY, RULE, SECRET, SECRETS } from "./pattern-fixtures.ts";
import { PROPOSAL } from "./proposal-fixtures.ts";
import { AUDIT, box, CONNECTIONS, EVENTS, MOBILE, open } from "./layout-helpers.ts";

/** Review B1, B2 and B5 of spec 020: with real rows no table scrolls on a desktop, and on a phone the key columns stay on screen. */
const UUID = "7d0e6c1a-2222-4222-8222-222222222222";
const CHECKS = ["healthz_ok", "client_id_match", "bearer_required", "tools_listed", "tool_names_valid", "limit_enforced", "corpus_listed"] as const;
const FLAGS = { usesGoldenWrapper: true, zodSchema: true, timeoutWithinLimit: true, maxRecordsWithinLimit: true, piiMaskedAudit: true, dryRunForWrites: true, dependencyAllowlist: true, sastClean: true, secretScanClean: false };
const TOOL = {
  id: "t1", customerId: CUSTOMER_ID, productId: "p1", repositoryId: "r1", toolName: "moodle_users_list", category: "core", riskTier: "read_only", lifecycleStatus: "testing",
  templateVersion: "1.0.0", sourceFilePath: "tools/core/moodle/users/list-enrolled-users-by-course.ts", contractCompliance: { ...FLAGS, isCompliant: false },
  prUrl: null, featureBranch: null, approvedById: null, createdAt: STAMP,
};
/** Review B4 of spec 021: the longest risk and lifecycle labels are what pushed Herramientas MCP past 1280 px. */
const RISKY_TOOLS = [
  { ...TOOL, id: "t2", toolName: "sso_session_revoke", category: "custom", riskTier: "write_high_risk", lifecycleStatus: "deprecated" },
  { ...TOOL, id: "t3", toolName: "jira_ticket_create", category: "custom", riskTier: "write_reversible", lifecycleStatus: "pr_open" },
] as const;
const SERVER = {
  id: "k-enaex", customerId: CUSTOMER_ID, clientId: "sgdhabitat-produccion", baseUrl: "http://knowledge-mcp-enaex:8080", bearerSecretRefId: UUID, status: "non_compliant",
  lastSyncStatus: "failed", lastErrorCode: "contract_failed", corpusVersionHash: null, documentCount: 6, quarantinedCount: 4,
  toolNames: ["knowledge_manual_search"], checks: CHECKS.map((check) => ({ check, isPassing: check !== "bearer_required" })), lastSyncedAt: STAMP, createdAt: STAMP,
};
const DELIVERY = { id: "d1", customerId: CUSTOMER_ID, deliveryId: "rule-77:exec-1", jiraIssueKey: "LMS-42", status: "completed", proposalId: UUID, jiraCommentId: "10001", errorCode: "jira_comment_failed", correlationId: UUID, createdAt: STAMP };
const LONG_REPOSITORY = { ...REPOSITORY, gitUrl: "https://github.com/MAS-Consultores/enaex-lms-mcp-server-produccion.git", lastScannedFileCount: 1284 };

const ROWS: readonly MockRoute[] = [
  { path: "/api/v1/repositories", body: list([LONG_REPOSITORY]) },
  { path: "/api/v1/mcp-tools", body: list([TOOL, ...RISKY_TOOLS]) },
  { path: "/api/v1/knowledge-mcp-servers", body: list([SERVER]) },
  { path: "/api/v1/change-proposals", body: list([PROPOSAL]) },
  { path: CONNECTIONS, body: list([CONNECTION]) },
  { path: "/api/v1/integrations/jira/routing-rules", body: list([RULE]) },
  { path: "/api/v1/integrations/jira/deliveries", body: list([DELIVERY]) },
  { path: SECRETS, body: list([SECRET]) },
  { path: AUDIT, body: list(EVENTS.slice(0, 5)) },
];
const LIST_ROUTES = ["/clients", "/mcp-tools", "/mcp-factory", "/approvals", "/integrations", "/vault", "/activity"] as const;
const ACTIONS = "Acciones";

interface Overflow { readonly name: string; readonly scroll: number; readonly client: number }

async function overflowing(page: Page): Promise<Overflow[]> {
  return page.locator("[role='region'][aria-label^='Tabla de']").evaluateAll((regions) =>
    regions.map((region) => ({ name: region.getAttribute("aria-label") ?? "", scroll: region.scrollWidth, client: region.clientWidth })).filter((item) => item.scroll > item.client + 1));
}

for (const width of [1280, 1440]) {
  test(`020 AC-09 at ${String(width)} px no table with rows scrolls sideways and every Acciones column ends inside its region`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of LIST_ROUTES) {
      await open(page, path, { extra: ROWS });
      await expect(page.locator("[role='region'][aria-label^='Tabla de']").first()).toBeVisible();
      expect(await overflowing(page), `${path} at ${String(width)}`).toEqual([]);
      for (const header of await page.getByRole("columnheader", { name: ACTIONS, exact: true }).all()) {
        const region = await box(header.locator("xpath=ancestor::*[@role='region'][1]"));
        expect((await box(header)).right, path).toBeLessThanOrEqual(region.right + 1);
      }
    }
  });
}

test("020 AC-10 at 375 px Auditoría keeps Fecha, Tipo and Resultado on screen, and Clientes and Repositorios keep their Acciones in view", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await open(page, "/activity", { extra: ROWS });
  const result = await box(page.getByRole("columnheader", { name: "Resultado", exact: true }));
  expect(result.right).toBeLessThanOrEqual(MOBILE.width - 16 + 1);
  expect(await overflowing(page)).toEqual([]);
  expect(await page.getByRole("cell", { name: /^\d{2}-\d{2} \d{2}:\d{2}$/u }).count()).toBeGreaterThan(0);
  await open(page, "/clients", { extra: ROWS });
  for (const header of await page.getByRole("columnheader", { name: ACTIONS, exact: true }).all()) {
    expect((await box(header)).right).toBeLessThanOrEqual(MOBILE.width - 16 + 1);
  }
  await expect(page.getByRole("columnheader", { name: "Productos", exact: true })).toBeHidden();
});

test("020 AC-14 at 375 px the secrets store stacks each label over its value inside the 16 px margins", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await open(page, "/integrations");
  const list = page.locator("main dl").first();
  const outer = await box(list);
  expect(outer.right).toBeLessThanOrEqual(MOBILE.width - 16 + 1);
  for (const value of await list.locator("dd").all()) {
    expect((await box(value)).right).toBeLessThanOrEqual(MOBILE.width - 16 + 1);
  }
  const label = await box(list.locator("dt").first());
  const value = await box(list.locator("dd").first());
  expect(value.y).toBeGreaterThan(label.y);
  expect(value.x).toBe(label.x);
});

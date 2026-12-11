import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";

const flags = {
  usesGoldenWrapper: true,
  zodSchema: true,
  timeoutWithinLimit: true,
  maxRecordsWithinLimit: true,
  piiMaskedAudit: true,
  dryRunForWrites: true,
  dependencyAllowlist: true,
  sastClean: true,
  secretScanClean: false,
};
const tool = {
  id: "t1",
  customerId: CUSTOMER_ID,
  productId: "p1",
  repositoryId: "r1",
  toolName: "moodle_users_list",
  category: "core",
  riskTier: "read_only",
  lifecycleStatus: "testing",
  templateVersion: "1.0.0",
  sourceFilePath: "tools/core/users-list.ts",
  contractCompliance: { ...flags, isCompliant: false },
  prUrl: null,
  featureBranch: null,
  approvedById: null,
  createdAt: STAMP,
};

test("AC-05 MCP inventory shows lifecycle and MAS contract compliance without axe violations", { tag: "@critical" }, async ({ page }) => {
  await mockApi(page, [CUSTOMERS, { path: "/api/v1/mcp-tools", body: list([tool]) }]);
  await page.goto("/mcp-tools");
  await expect(page.getByRole("cell", { name: "moodle_users_list" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "En testing" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "No cumple" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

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
const KNOWLEDGE = "/api/v1/knowledge-mcp-servers";
const CHECKS = ["healthz_ok", "client_id_match", "bearer_required", "tools_listed", "tool_names_valid", "limit_enforced", "corpus_listed"] as const;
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
  await mockApi(page, [CUSTOMERS, { path: "/api/v1/mcp-tools", body: list([tool]) }, { path: KNOWLEDGE, body: list([]) }]);
  await page.goto("/mcp-tools");
  await expect(page.getByRole("cell", { name: "moodle_users_list" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "En testing" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "No cumple" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

function knowledgeServer(clientId: string, failing: string | null): Record<string, unknown> {
  return {
    id: `k-${clientId}`,
    customerId: CUSTOMER_ID,
    clientId,
    baseUrl: `http://knowledge-mcp-${clientId}:8080`,
    bearerSecretRefId: "55555555-5555-4555-8555-555555555555",
    status: failing === null ? "compliant" : "non_compliant",
    lastSyncStatus: failing === null ? "ok" : "failed",
    lastErrorCode: failing === null ? null : "contract_failed",
    corpusVersionHash: failing === null ? "a".repeat(64) : null,
    documentCount: 6,
    quarantinedCount: 4,
    toolNames: ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"],
    checks: CHECKS.map((check) => ({ check, isPassing: check !== failing })),
    lastSyncedAt: STAMP,
    createdAt: STAMP,
  };
}

const REGISTER = "Registrar servidor de conocimiento";

test("017/AC-06 019 AC-08 knowledge MCP servers show Slide 10 compliance, quarantine and the register form without axe violations", { tag: "@critical" }, async ({ page }) => {
  // covers: AC-06
  const servers = [knowledgeServer("sgdhabitat", null), knowledgeServer("enaex", "bearer_required")];
  await mockApi(page, [CUSTOMERS, { path: "/api/v1/mcp-tools", body: list([]) }, { path: KNOWLEDGE, body: list(servers) }, { path: "/api/v1/secrets", body: list([]) }]);
  await page.goto("/mcp-tools");
  const section = page.getByRole("region", { name: "Servidores MCP de conocimiento", exact: true });
  await expect(section).toBeVisible();
  await expect(page.getByText(/Cuarentena anti-inyección activa/u)).toBeVisible();
  await expect(page.getByRole("cell", { name: "sgdhabitat", exact: true })).toBeVisible();
  await expect(page.getByText("Controles fallidos: Exige token Bearer")).toBeVisible();
  await section.getByRole("button", { name: REGISTER }).click();
  await expect(page.getByRole("dialog", { name: REGISTER }).getByRole("form", { name: REGISTER })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";

const REPO_ID = "33333333-3333-4333-8333-333333333333";
const repository = {
  id: REPO_ID,
  customerId: CUSTOMER_ID,
  productId: "22222222-2222-4222-8222-222222222222",
  repoRole: "mcp_server",
  gitUrl: "https://github.com/MAS-Consultores/enaex-mcp.git",
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: ["secrets"],
  secretRefId: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: STAMP,
  deletedAt: null,
};
const snapshot = {
  id: "s1",
  customerId: CUSTOMER_ID,
  repositoryId: REPO_ID,
  commitSha: "c".repeat(40),
  branch: "master",
  scannedFileCount: 12,
  discoveredEndpoints: [{ kind: "nestjs", method: "GET", path: "/users", file: "src/users.controller.ts", line: 4 }],
  discoveredToolsCount: 2,
  status: "succeeded",
  diagnostics: { code: null, skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 1, skippedLarge: 0 },
  createdAt: STAMP,
};

test("AC-02 AC-03 clients and repositories: list, static scan summary, no axe violations", { tag: "@critical" }, async ({ page }) => {
  await mockApi(page, [
    CUSTOMERS,
    { path: "/api/v1/products", body: list([]) },
    { path: "/api/v1/repositories", body: list([repository]) },
    { method: "POST", path: `/api/v1/repositories/${REPO_ID}/scans`, status: 201, body: snapshot },
  ]);
  await page.goto("/clients");
  await expect(page.getByRole("heading", { level: 1, name: "Clientes y Repositorios" })).toBeVisible();
  await expect(page.getByText(repository.gitUrl)).toBeVisible();
  await page.getByRole("button", { name: "Probar escaneo estático" }).click();
  await expect(page.getByRole("status")).toContainText("12 archivos, 1 endpoints y 2 herramientas MCP");
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
});

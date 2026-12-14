import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";

const CONNECTION_ID = "c0000000-0000-4000-8000-000000000001";
const connection = {
  id: CONNECTION_ID,
  customerId: CUSTOMER_ID,
  siteUrl: "https://enaex.atlassian.net",
  apiCredentialRefId: "55555555-5555-4555-8555-555555555555",
  webhookSecretRefId: "66666666-6666-4666-8666-666666666666",
  webhookPath: `/api/v1/integrations/jira/webhook/${CONNECTION_ID}`,
  createdAt: STAMP,
};
const rule = {
  id: "r0000000-0000-4000-8000-000000000001",
  customerId: CUSTOMER_ID,
  jiraProjectKey: "LMS",
  triggerLabel: "agentlab",
  productId: "22222222-2222-4222-8222-222222222222",
  repositoryId: "33333333-3333-4333-8333-333333333333",
  defaultMode: "mcp_custom_tool",
  shouldAutoOpenDraftPr: false,
  createdAt: STAMP,
};
const delivery = {
  id: "d0000000-0000-4000-8000-000000000001",
  customerId: CUSTOMER_ID,
  deliveryId: "rule-77:exec-1",
  jiraIssueKey: "LMS-42",
  status: "completed",
  proposalId: "p0000000-0000-4000-8000-000000000001",
  jiraCommentId: "10001",
  errorCode: null,
  correlationId: null,
  createdAt: STAMP,
};

test("AC-02 AC-03 019 AC-08 Integraciones lists the Jira connection, rules, deliveries and the secret backend", { tag: "@critical" }, async ({ page }) => {
  await mockApi(page, [
    CUSTOMERS,
    { path: "/api/v1/integrations/jira/connections", body: list([connection]) },
    { path: "/api/v1/integrations/jira/routing-rules", body: list([rule]) },
    { path: "/api/v1/integrations/jira/deliveries", body: list([delivery]) },
    { path: "/api/v1/integrations/vault-status", body: { backend: "aws_ssm", environment: "prod", isProduction: true } },
    { path: "/api/v1/secrets", body: list([]) },
  ]);
  await page.goto("/integrations");
  await expect(page.getByRole("heading", { name: "Integraciones", level: 1 })).toBeVisible();
  await expect(page.getByText(connection.webhookPath)).toBeVisible();
  await expect(page.getByRole("cell", { name: "LMS-42" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Completada" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Webhook de Jira Automation", level: 2 })).toBeVisible();
  await expect(page.getByText("Almacén de Secretos (AWS SSM / Secrets Manager)")).toBeVisible();
  await expect(page.getByText("AWS SSM activo (producción)")).toBeVisible();
  await expect(page.getByRole("button", { name: "Agregar regla de enrutamiento Jira" })).toBeHidden();
  await page.getByRole("button", { name: "Nueva regla de enrutamiento" }).click();
  await expect(page.getByRole("button", { name: "Agregar regla de enrutamiento Jira" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Integraciones" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

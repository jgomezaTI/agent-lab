import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";
import { CONNECTION, RULE } from "./pattern-fixtures.ts";

const connection = CONNECTION;
const rule = RULE;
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
  await expect(page.getByRole("heading", { name: "Conexiones Jira", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Almacén de secretos", level: 2 })).toBeVisible();
  await expect(page.getByText("AWS SSM activo (producción)")).toBeVisible();
  await expect(page.getByRole("link", { name: "Integraciones" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Agregar regla de enrutamiento Jira" })).toBeHidden();
  await page.getByRole("button", { name: "Nueva regla de enrutamiento" }).click();
  // 022: the rule form opens in a modal; the rest of the page is inert (aria-hidden) until it closes.
  await expect(page.getByRole("dialog", { name: "Nueva regla de enrutamiento" }).getByRole("button", { name: "Agregar regla de enrutamiento Jira" })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

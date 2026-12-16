import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { CUSTOMER_ID, CUSTOMERS, list, mockApi, STAMP } from "./api-mock.ts";

const secret = {
  id: "44444444-4444-4444-8444-444444444444",
  customerId: CUSTOMER_ID,
  name: "enaex-github",
  providerType: "github_pat",
  secretKeyPath: "local/enaex/enaex-github",
  allowedHost: "github.com",
  version: 2,
  status: "active",
  lastRotatedAt: STAMP,
  createdAt: STAMP,
};
const event = {
  id: "a1",
  eventKey: "vault.secret_rotated",
  entityType: "SecretReference",
  recordId: secret.id,
  actorId: "u1",
  customerId: CUSTOMER_ID,
  result: "success",
  correlationId: "5f0c9a52-1111-4111-8111-111111111111",
  metadata: {},
  createdAt: STAMP,
};

test("AC-04 AC-06 vault never echoes values and Actividad lists the rotation", { tag: "@critical" }, async ({ page }) => {
  await mockApi(page, [
    CUSTOMERS,
    { path: "/api/v1/secrets", body: list([secret]) },
    { path: "/api/v1/audit-logs", body: list([event]) },
  ]);
  await page.goto("/vault");
  await expect(page.getByRole("cell", { name: "enaex-github", exact: true })).toBeVisible();
  await expect(page.getByText("Los valores se guardan cifrados y nunca se vuelven a mostrar.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.goto("/activity");
  await expect(page.getByRole("cell", { name: "Secreto rotado" })).toBeVisible();
  await expect(page.getByTitle(event.correlationId)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

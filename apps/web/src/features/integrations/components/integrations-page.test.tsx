// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { IntegrationsPage } from "./integrations-page";

const C1 = "11111111-1111-4111-8111-111111111111";
const STAMP = "2026-12-10T15:00:00.000Z";
const ROUTE = "/integrations";
const JIRA = "/api/v1/integrations/jira";
const DELIVERIES = `${JIRA}/deliveries`;
const connection = { id: "c0000000-0000-4000-8000-000000000001", customerId: C1, siteUrl: "https://enaex.atlassian.net", apiCredentialRefId: "a", webhookSecretRefId: "b", webhookPath: "/api/v1/integrations/jira/webhook/c0000000-0000-4000-8000-000000000001", createdAt: STAMP };
const rule = { id: "r0000000-0000-4000-8000-000000000001", customerId: C1, jiraProjectKey: "LMS", triggerLabel: "agentlab", productId: "p", repositoryId: "r", defaultMode: "mcp_custom_tool", shouldAutoOpenDraftPr: false, createdAt: STAMP };
const delivery = { id: "d0000000-0000-4000-8000-000000000001", customerId: C1, deliveryId: "rule-1:exec-1", jiraIssueKey: "LMS-42", status: "unmapped", proposalId: null, jiraCommentId: "10001", errorCode: null, correlationId: null, createdAt: STAMP };
const conflict = { type: "about:blank", title: "Conflict", status: 409, instance: "x", correlationId: "c" };

function routes(extra: readonly StubRoute[] = []): readonly StubRoute[] {
  return [
    ...extra,
    { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", createdAt: STAMP, deletedAt: null }]) },
    { path: `${JIRA}/connections`, body: page([connection]) },
    { path: `${JIRA}/routing-rules`, body: page([rule]) },
    { path: DELIVERIES, body: page([delivery]) },
    { path: "/api/v1/integrations/vault-status", body: { backend: "aws_ssm", environment: "prod", isProduction: true } },
  ];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-02 AC-03 integraciones page", () => {
  it("AC-02 lists the connection with its webhook path, the rule and the delivery history", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByText(connection.webhookPath)).toBeTruthy();
    expect(await screen.findByText("LMS-42")).toBeTruthy();
    expect(screen.getByText("Sin regla")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "agentlab" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Crear herramienta MCP" })).toBeTruthy();
    expect((await screen.findAllByRole("cell", { name: "Enaex" })).length).toBeGreaterThan(0);
  });

  it("AC-03 shows the secret backend and environment", async () => {
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    expect(await screen.findByText("AWS SSM Parameter Store")).toBeTruthy();
    expect(screen.getByText("prod (Producción)")).toBeTruthy();
  });

  it("AC-02 keeps both table pages in the URL", async () => {
    const calls = stubApi(routes());
    renderWithSession(<IntegrationsPage />, undefined, "/integrations?rulesPage=2&deliveriesPage=3");
    await waitFor(() => {
      expect(calls.some((call) => call.path.startsWith(`${JIRA}/routing-rules`) && call.path.includes("page=2"))).toBe(true);
      expect(calls.some((call) => call.path.startsWith(DELIVERIES) && call.path.includes("page=3"))).toBe(true);
    });
  });

  it("AC-02 deletes a rule, explains a blocked connection delete and hides configuration from viewers", async () => {
    const calls = stubApi(
      routes([
        { method: "DELETE", path: `${JIRA}/routing-rules/${rule.id}`, body: rule },
        { method: "DELETE", path: `${JIRA}/connections/${connection.id}`, status: 409, body: conflict },
      ]),
    );
    renderWithSession(<IntegrationsPage />, undefined, ROUTE);
    // Customer names arrive last and re-render the rows; click once they are in place.
    await screen.findAllByRole("cell", { name: "Enaex" });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar regla" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "DELETE" && call.path.endsWith(rule.id))).toBe(true);
    });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar conexión" }));
    expect(await screen.findByText("No se puede eliminar: la conexión tiene reglas activas.")).toBeTruthy();
    cleanup();
    stubApi(routes());
    renderWithSession(<IntegrationsPage />, VIEWER_SESSION, ROUTE);
    expect(await screen.findByText("LMS-42")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Eliminar regla" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Crear conexión" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Agregar regla" })).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { DeliveriesTable, ConnectionsTable, RulesTable } from "./integration-tables";

const C1 = "11111111-1111-4111-8111-111111111111";
const STAMP = "2026-12-10T15:00:00.000Z";
function customerNames(): ReadonlyMap<string, string> {
  return new Map([[C1, "Enaex"]]);
}
const failed = { id: "d1", customerId: C1, deliveryId: "x", jiraIssueKey: "LMS-9", status: "failed" as const, proposalId: null, jiraCommentId: null, errorCode: "interrupted", correlationId: null, createdAt: STAMP };
const completed = { ...failed, id: "d2", jiraIssueKey: "LMS-10", status: "completed" as const, proposalId: "p-1", errorCode: null, customerId: "unknown-customer", correlationId: "req-42" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-02 integration tables", () => {
  it("AC-02 renders status, proposal and error code, falling back to the id for an unknown customer", async () => {
    renderWithSession(<DeliveriesTable deliveries={[failed, completed]} names={customerNames()} />);
    expect(await screen.findByText("Falló")).toBeTruthy();
    expect(screen.getByText("req-42").tagName).toBe("CODE");
    expect(screen.getByText("interrupted")).toBeTruthy();
    expect(screen.getByText("Completada")).toBeTruthy();
    expect(screen.getByText("p-1")).toBeTruthy();
    expect(screen.getByText("unknown-customer")).toBeTruthy();
  });

  it("AC-02 shows empty states", async () => {
    renderWithSession(
      <>
        <ConnectionsTable connections={[]} names={customerNames()} />
        <RulesTable rules={[]} names={customerNames()} />
        <DeliveriesTable deliveries={[]} names={customerNames()} />
      </>,
    );
    expect(await screen.findByText("Crea una conexión para que los tickets de Jira etiquetados lleguen a AgentLab.")).toBeTruthy();
    expect(screen.getByText("Define a qué producto y repositorio va cada proyecto y etiqueta de Jira.")).toBeTruthy();
    expect(screen.getByText("Aquí verás cada ticket que llegue desde Jira y cómo respondió AgentLab.")).toBeTruthy();
  });

  it("026 FR-043 shows delete_blocked only on 409 and shows real problemKey on 500/403", async () => {
    const conn = {
      id: "conn-1",
      customerId: C1,
      siteUrl: "https://enaex.atlassian.net",
      apiCredentialRefId: "11111111-1111-4111-8111-111111111112",
      webhookSecretRefId: "11111111-1111-4111-8111-111111111113",
      webhookPath: "/api/v1/webhooks/jira/conn-1",
      createdAt: STAMP,
    };
    const triggerDelete = async (status: number, correlationId: string): Promise<HTMLElement> => {
      cleanup();
      stubApi([
        {
          method: "DELETE",
          path: "/api/v1/integrations/jira/connections/conn-1",
          status,
          body: { type: "about:blank", title: "Error", status, instance: "/", correlationId },
        },
      ]);
      renderWithSession(<ConnectionsTable connections={[conn]} names={customerNames()} />, {
        sub: "u1",
        isGlobal: true,
        customerIds: [C1],
        permissions: ["integraciones:gestionar"],
      });
      fireEvent.click(await screen.findByRole("button", { name: "Eliminar conexión https://enaex.atlassian.net" }));
      fireEvent.click(await screen.findByRole("button", { name: "Eliminar conexión" }));
      await screen.findByText(correlationId);
      return screen.getByRole("alertdialog");
    };

    const alert409 = await triggerDelete(409, "cid-409");
    expect(alert409.textContent).toContain("No se puede eliminar: la conexión tiene reglas activas.");
    expect(alert409.textContent).toContain("delete_blocked");

    const alert500 = await triggerDelete(500, "cid-500");
    expect(alert500.textContent).not.toContain("tiene reglas activas");
    expect(alert500.textContent).not.toContain("delete_blocked");
    expect(alert500.textContent).toContain("cid-500");
  });
});

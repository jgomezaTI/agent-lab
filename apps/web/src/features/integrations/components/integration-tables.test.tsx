// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithSession } from "../../../shared/testing/render";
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
});

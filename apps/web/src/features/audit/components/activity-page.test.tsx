// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { ActivityPage } from "./activity-page";

const log = {
  id: "a1",
  eventKey: "vault.secret_rotated",
  entityType: "SecretReference",
  recordId: "s1",
  actorId: "u1",
  customerId: "c1",
  result: "success",
  correlationId: "5f0c9a52-1111-4111-8111-111111111111",
  metadata: {},
  createdAt: "2026-12-10T15:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-06 Actividad", () => {
  it("AC-06 shows catalog labels in es-CL, filters server-side and links the exports", async () => {
    const calls = stubApi([
      { path: "/api/v1/clients", body: page([]) },
      { path: "/api/v1/audit-logs", body: page([log]) },
    ]);
    renderWithSession(<ActivityPage />, undefined, "/activity");
    expect(await screen.findByRole("cell", { name: "Secreto rotado" })).toBeTruthy();
    expect(screen.getByText(log.correlationId)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Tipo de evento"), { target: { value: "vault.secret_rotated" } });
    await waitFor(() => {
      expect(calls.some((call) => call.path.includes("eventKey=vault.secret_rotated"))).toBe(true);
    });
    expect(screen.getByRole("link", { name: "Exportar CSV" }).getAttribute("href")).toBe("/api/v1/audit-logs/export?format=csv&eventKey=vault.secret_rotated");
  });

  it("AC-06 hides the export without auditoria:exportar", async () => {
    stubApi([
      { path: "/api/v1/clients", body: page([]) },
      { path: "/api/v1/audit-logs", body: page([]) },
    ]);
    renderWithSession(<ActivityPage />, VIEWER_SESSION, "/activity");
    expect(await screen.findByText("No hay actividad para estos filtros.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Exportar CSV" })).toBeNull();
  });
});

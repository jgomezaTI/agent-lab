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

const CLIENTS_ROUTE = { path: "/api/v1/clients", body: page([]) };
const LOGS = "/api/v1/audit-logs";
const LOGS_ROUTE = { path: LOGS, body: page([log]) };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-06 Actividad", () => {
  it("AC-06 shows catalog labels in es-CL, filters server-side and links the exports", async () => {
    const calls = stubApi([
      CLIENTS_ROUTE,
      LOGS_ROUTE,
    ]);
    renderWithSession(<ActivityPage />, undefined, "/activity");
    expect(await screen.findByRole("cell", { name: "Secreto rotado" })).toBeTruthy();
    expect(screen.getByTitle(log.correlationId).textContent).toBe("5f0c9a52-111…");
    fireEvent.change(screen.getByLabelText("Tipo de evento"), { target: { value: "vault.secret_rotated" } });
    await waitFor(() => {
      expect(calls.some((call) => call.path.includes("eventKey=vault.secret_rotated"))).toBe(true);
    });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Exportar" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    const csv = await screen.findByRole("menuitem", { name: "CSV" });
    expect(csv.getAttribute("href")).toBe("/api/v1/audit-logs/export?format=csv&eventKey=vault.secret_rotated");
    expect(screen.getByRole("menuitem", { name: "JSONL" }).getAttribute("href")).toBe("/api/v1/audit-logs/export?format=jsonl&eventKey=vault.secret_rotated");
  });

  it("021 AC-10 the actor column shows an avatar beside the actor text, neutral for an opaque UUID, and stays secondary", async () => {
    stubApi([CLIENTS_ROUTE, { path: LOGS, body: page([{ ...log, actorId: "ana.rojas" }, { ...log, id: "a2", actorId: log.correlationId }]) }]);
    renderWithSession(<ActivityPage />, undefined, "/activity");
    const named = await screen.findByTitle("ana.rojas");
    expect(named.textContent).toBe("ana.rojas");
    expect(named.previousElementSibling?.textContent).toBe("AR");
    const opaque = screen.getAllByTitle(log.correlationId).find((element) => element.previousElementSibling?.hasAttribute("data-avatar") === true);
    expect(opaque?.previousElementSibling?.className).toContain("bg-muted");
    expect(named.closest("td")?.className).toContain("hidden");
  });

  it("020 AC-15 one Exportar button opens a menu with CSV and JSONL, the same links as before", async () => {
    stubApi([
      CLIENTS_ROUTE,
      LOGS_ROUTE,
    ]);
    renderWithSession(<ActivityPage />, undefined, "/activity");
    expect(await screen.findByRole("cell", { name: "Secreto rotado" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Exportar/u })).toHaveLength(1);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Exportar" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual(["CSV", "JSONL"]);
  });

  it("AC-06 hides the export without auditoria:exportar", async () => {
    stubApi([
      CLIENTS_ROUTE,
      { path: "/api/v1/audit-logs", body: page([]) },
    ]);
    renderWithSession(<ActivityPage />, VIEWER_SESSION, "/activity");
    expect(await screen.findByText("Sin actividad registrada")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Exportar" })).toBeNull();
    expect(screen.queryByText(/Mostrando/u)).toBeNull();
  });
});

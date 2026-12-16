// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { HomePage } from "./home-page";

const STAMP = "2026-12-10T15:00:00.000Z";
const EVENT = { id: "e1", eventKey: "auth.login_succeeded", entityType: "user", recordId: "u1", actorId: "ana", customerId: null, result: "success", correlationId: null, metadata: {}, createdAt: STAMP };
const CLIENTS = "/api/v1/clients";
const SECRETS = "/api/v1/secrets";
const PROPOSALS = "/api/v1/change-proposals";
const CONNECTIONS = "/api/v1/integrations/jira/connections";
const DELIVERIES = "/api/v1/integrations/jira/deliveries";
const AUDIT = "/api/v1/audit-logs";
const total = (count: number): { items: readonly never[]; page: number; pageSize: number; total: number } => ({ items: [], page: 1, pageSize: 1, total: count });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("018 AC-05 home dashboard", () => {
  it("018 AC-05 shows each total, a hint for zero, recent activity and quick links, without icons", async () => {
    const calls = stubApi([
      { path: CLIENTS, body: total(1234) },
      { path: SECRETS, body: total(7) },
      { path: PROPOSALS, body: total(0) },
      { path: CONNECTIONS, body: total(2) },
      { path: DELIVERIES, body: total(3) },
      { path: AUDIT, body: page([EVENT]) },
    ]);
    renderWithSession(<HomePage />);
    expect(await screen.findByText("1.234")).toBeTruthy();
    expect(await screen.findByText("No hay propuestas por aprobar.")).toBeTruthy();
    expect(await screen.findByText("Inicio de sesión")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Nuevo cliente" }).getAttribute("href")).toBe("/clients");
    expect(screen.getByRole("link", { name: "Ver toda la actividad" }).getAttribute("href")).toBe("/activity");
    // 021 FR-011 adds the decorative header icon pill and FR-016 (DV-3) the card sparklines; the dashboard has no other icons.
    expect([...document.querySelectorAll("svg")].filter((svg) => svg.closest("[data-page-icon]") === null && !svg.hasAttribute("data-sparkline"))).toEqual([]);
    expect(calls.map((call) => call.path).sort()).toEqual([
      "/api/v1/audit-logs?pageSize=5",
      "/api/v1/change-proposals?status=pending_approval&sort=createdAt&order=desc&pageSize=100",
      "/api/v1/clients?status=active&sort=createdAt&order=desc&pageSize=100",
      "/api/v1/integrations/jira/connections?sort=createdAt&order=desc&pageSize=100",
      "/api/v1/integrations/jira/deliveries?status=failed&sort=createdAt&order=desc&pageSize=100",
      "/api/v1/secrets?status=active&sort=createdAt&order=desc&pageSize=100",
    ]);
  });

  it("018 AC-05 a failing endpoint only affects its card and Reintentar asks again", async () => {
    const calls = stubApi([
      { path: CLIENTS, status: 500, body: { type: "about:blank", title: "Error", status: 500, instance: "/", correlationId: "c" } },
      { path: SECRETS, body: total(7) },
      { path: PROPOSALS, body: total(1) },
      { path: CONNECTIONS, body: total(2) },
      { path: DELIVERIES, body: total(0) },
      { path: AUDIT, body: page([]) },
    ]);
    renderWithSession(<HomePage />);
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    expect(screen.getAllByText("No disponible")).toHaveLength(1);
    expect(await screen.findByText("7")).toBeTruthy();
    expect(await screen.findByText("Todavía no hay actividad registrada.")).toBeTruthy();
    const before = calls.filter((call) => call.path.startsWith(CLIENTS)).length;
    fireEvent.click(retry);
    await waitFor(() => {
      expect(calls.filter((call) => call.path.startsWith(CLIENTS)).length).toBe(before + 1);
    });
  });

  it("018 AC-05 hides cards and links the user cannot read and does not call their endpoints", async () => {
    const calls = stubApi([{ path: CLIENTS, body: total(4) }]);
    renderWithSession(<HomePage />, VIEWER_SESSION);
    expect(await screen.findByText("4")).toBeTruthy();
    expect(screen.queryByText("Secretos activos")).toBeNull();
    expect(screen.queryByText("Actividad reciente")).toBeNull();
    expect(screen.queryByText("Tareas frecuentes")).toBeNull();
    expect(calls.map((call) => call.path)).toEqual(["/api/v1/clients?status=active&sort=createdAt&order=desc&pageSize=100"]);
  });
});

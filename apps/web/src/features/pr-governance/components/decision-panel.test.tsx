// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_ID, proposalDetail } from "../../../shared/testing/proposals";
import { renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { DecisionPanel } from "./decision-panel";

const BASE = `/api/v1/change-proposals/${PROPOSAL_ID}`;
const pending = proposalDetail as never;
const approved = { ...proposalDetail, status: "approved" } as never;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const REJECT = "Rechazar propuesta";

describe("015/AC-06 four-eyes decision and publish", () => {
  it("AC-06 requires a reason, then approves with it", async () => {
    const calls = stubApi([{ method: "POST", path: `${BASE}/approve`, body: { ...proposalDetail, status: "approved", reason: "ok" } }]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.click(await screen.findByRole("button", { name: "Aprobar propuesta" }));
    expect(await screen.findByText("Indica el motivo de la decisión.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Revisado por segundo par" } });
    fireEvent.click(screen.getByRole("button", { name: "Aprobar propuesta" }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === `${BASE}/approve`)?.body).toBe(JSON.stringify({ reason: "Revisado por segundo par" }));
    });
  });

  it("019 AC-09 rejecting asks for confirmation and cancel sends nothing", async () => {
    const calls = stubApi([]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: "No corresponde" } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("¿Rechazar esta propuesta?")).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Cancelar" })[0] as HTMLElement);
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    expect(calls.some((call) => call.path.endsWith("/reject"))).toBe(false);
  });

  it("AC-06 019 AC-09 a refused decision (four eyes) shows an error", async () => {
    stubApi([{ method: "POST", path: `${BASE}/reject`, status: 403, body: { type: "about:blank", title: "Forbidden", status: 403, instance: BASE, correlationId: "c" } }]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: "No corresponde" } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: REJECT }));
    expect(await screen.findByText("No se pudo guardar. Revisa los datos o tus permisos.")).toBeTruthy();
  });

  it("AC-03 an approved proposal offers the PR to testing", async () => {
    const calls = stubApi([{ method: "POST", path: `${BASE}/publish`, status: 502, body: { type: "about:blank", title: "Bad Gateway", status: 502, instance: BASE, correlationId: "c" } }]);
    renderWithSession(<DecisionPanel proposal={approved} />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir PR hacia testing" }));
    expect(await screen.findByText("No se pudo guardar. Revisa los datos o tus permisos.")).toBeTruthy();
    expect(calls.some((call) => call.path === `${BASE}/publish`)).toBe(true);
  });

  it("015/B7 the requester sees who must decide instead of the approval form", async () => {
    renderWithSession(<DecisionPanel proposal={pending} />, { sub: "u-author", isGlobal: true, customerIds: [], permissions: [] });
    expect(await screen.findByText("Creaste esta propuesta: otra persona con permiso de aprobación debe decidir.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByLabelText("Motivo")).toBeNull();
  });

  it("AC-06 a user without mcp_factory:aprobar / publicar sees no actions", () => {
    renderWithSession(<DecisionPanel proposal={pending} />, VIEWER_SESSION);
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    renderWithSession(<DecisionPanel proposal={approved} />, VIEWER_SESSION);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

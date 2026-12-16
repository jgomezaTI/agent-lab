// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_ID, proposalDetail } from "../../../shared/testing/proposals";
import { renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { DecisionPanel } from "./decision-panel";
import { ToastHost } from "../../../shared/components/toast";

const BASE = `/api/v1/change-proposals/${PROPOSAL_ID}`;
const pending = proposalDetail as never;
const approved = { ...proposalDetail, status: "approved" } as never;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const REJECT = "Rechazar propuesta";
const REASON = "Motivo";
const REVIEWED = "Revisado por segundo par";
const APPROVE = "Aprobar propuesta";
const NOT_APPLICABLE = "No corresponde";
const FORBIDDEN = "Forbidden";
const PROBLEM_TYPE = "about:blank";

describe("021 AC-16 decision toasts", () => {
  it("021 AC-16 approving raises the Propuesta aprobada toast", async () => {
    stubApi([{ method: "POST", path: `${BASE}/approve`, body: { ...proposalDetail, status: "approved", reason: "ok" } }]);
    renderWithSession(<ToastHost><DecisionPanel proposal={pending} /></ToastHost>);
    fireEvent.change(await screen.findByLabelText(REASON), { target: { value: REVIEWED } });
    fireEvent.click(screen.getByRole("button", { name: APPROVE }));
    expect(await screen.findByText("Propuesta aprobada")).toBeTruthy();
  });

  it("021 AC-16 the reject toast is raised once the confirm dialog has closed, outside any aria-hidden content", async () => {
    stubApi([{ method: "POST", path: `${BASE}/reject`, body: { ...proposalDetail, status: "rejected", reason: NOT_APPLICABLE } }]);
    renderWithSession(<ToastHost><DecisionPanel proposal={pending} /></ToastHost>);
    fireEvent.change(await screen.findByLabelText(REASON), { target: { value: NOT_APPLICABLE } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: REJECT }));
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    const toast = await screen.findByText("Propuesta rechazada");
    await waitFor(() => { expect(toast.closest("[aria-hidden='true']")).toBeNull(); });
  });

  it("021 AC-16 a refused decision also raises the danger toast after the dialog closes", async () => {
    stubApi([{ method: "POST", path: `${BASE}/reject`, status: 403, body: { type: PROBLEM_TYPE, title: FORBIDDEN, status: 403, instance: BASE, correlationId: "c" } }]);
    renderWithSession(<ToastHost><DecisionPanel proposal={pending} /></ToastHost>);
    fireEvent.change(await screen.findByLabelText(REASON), { target: { value: NOT_APPLICABLE } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: REJECT }));
    expect(await screen.findByText("No se pudo guardar")).toBeTruthy();
    // Review B7: the inline notice and the toast give the same cause.
    expect(screen.getAllByText("No tienes acceso a esta sección.")).toHaveLength(2);
  });
});

describe("015/AC-06 four-eyes decision and publish", () => {
  it("AC-06 requires a reason, then approves with it", async () => {
    const calls = stubApi([{ method: "POST", path: `${BASE}/approve`, body: { ...proposalDetail, status: "approved", reason: "ok" } }]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.click(await screen.findByRole("button", { name: APPROVE }));
    expect(await screen.findByText("Indica el motivo de la decisión.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: REVIEWED } });
    fireEvent.click(screen.getByRole("button", { name: APPROVE }));
    await waitFor(() => {
      expect(calls.find((call) => call.path === `${BASE}/approve`)?.body).toBe(JSON.stringify({ reason: REVIEWED }));
    });
  });

  it("019 AC-09 rejecting asks for confirmation and cancel sends nothing", async () => {
    const calls = stubApi([]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: NOT_APPLICABLE } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("¿Rechazar esta propuesta?")).toBeTruthy();
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Cancelar" })[0] as HTMLElement);
    await waitFor(() => { expect(screen.queryByRole("alertdialog")).toBeNull(); });
    expect(calls.some((call) => call.path.endsWith("/reject"))).toBe(false);
  });

  it("AC-06 019 AC-09 a refused decision (four eyes) shows an error", async () => {
    stubApi([{ method: "POST", path: `${BASE}/reject`, status: 403, body: { type: PROBLEM_TYPE, title: FORBIDDEN, status: 403, instance: BASE, correlationId: "c" } }]);
    renderWithSession(<DecisionPanel proposal={pending} />);
    fireEvent.change(await screen.findByLabelText("Motivo"), { target: { value: NOT_APPLICABLE } });
    fireEvent.click(screen.getByRole("button", { name: REJECT }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: REJECT }));
    expect((await screen.findAllByText("No tienes acceso a esta sección.")).length).toBeGreaterThan(0);
  });

  it("AC-03 an approved proposal offers the PR to testing", async () => {
    const calls = stubApi([{ method: "POST", path: `${BASE}/publish`, status: 502, body: { type: PROBLEM_TYPE, title: "Bad Gateway", status: 502, instance: BASE, correlationId: "c" } }]);
    renderWithSession(<DecisionPanel proposal={approved} />);
    fireEvent.click(await screen.findByRole("button", { name: "Abrir PR hacia testing" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ocurrió un problema en el servidor. Intenta de nuevo.");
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

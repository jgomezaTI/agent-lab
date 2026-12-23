// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROPOSAL_ID, proposalView } from "../../../shared/testing/proposals";
import { page, renderWithSession, stubApi } from "../../../shared/testing/render";
import type { ProposalFilters } from "../api/mcp-factory";
import { ProposalList, statusOf } from "./proposal-list";

const PROPOSALS = "/api/v1/change-proposals";
const FILTERS: ProposalFilters = { page: 1, status: "", proposalId: "" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("015 proposal list", () => {
  it("shows the es-CL empty state", async () => {
    stubApi([{ path: PROPOSALS, body: page([]) }]);
    renderWithSession(<ProposalList filters={FILTERS} onChange={vi.fn()} statuses={["", "pending_approval"]} />);
    expect(await screen.findByText("Aún no hay propuestas")).toBeTruthy();
    expect(screen.getByText("Las propuestas aparecerán aquí cuando generes la primera.")).toBeTruthy();
  });

  it("lists proposals, filters by status server-side and opens one", async () => {
    const calls = stubApi([{ path: PROPOSALS, body: page([proposalView]) }]);
    const onChange = vi.fn();
    renderWithSession(<ProposalList filters={FILTERS} onChange={onChange} statuses={["", "pending_approval"]} />);
    expect(await screen.findByRole("cell", { name: "moodle_usuarios_listar" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Pendiente de aprobación" })).toBeTruthy();
    expect(calls[0]?.path).toContain("order=desc");
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "pending_approval" } });
    expect(onChange).toHaveBeenCalledWith({ page: 1, status: "pending_approval", proposalId: "" });
    fireEvent.click(screen.getByRole("button", { name: "Ver detalle moodle_usuarios_listar" }));
    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith({ ...FILTERS, proposalId: PROPOSAL_ID });
    });
  });

  it("021 AC-05 with the detail open the row name is neutral text, not an accent link, and gets semibold on the open row", async () => {
    stubApi([{ path: PROPOSALS, body: page([proposalView]) }]);
    renderWithSession(<ProposalList filters={{ ...FILTERS, proposalId: PROPOSAL_ID }} onChange={vi.fn()} statuses={["", "pending_approval"]} />);
    const name = await screen.findByRole("button", { name: "moodle_usuarios_listar" });
    expect(name.className).toContain("text-foreground");
    expect(name.className).toContain("group-aria-[current=true]:font-semibold");
    expect(name.className).not.toContain("text-primary");
    expect(name.className).not.toContain("text-selected-foreground");
  });

  it("019 FR-012 021 review B2 with the detail open the list keeps only Herramienta and Estado", async () => {
    stubApi([{ path: PROPOSALS, body: page([proposalView]) }]);
    renderWithSession(<ProposalList filters={{ ...FILTERS, proposalId: PROPOSAL_ID }} onChange={vi.fn()} statuses={["", "pending_approval"]} />);
    await screen.findByRole("button", { name: "moodle_usuarios_listar" });
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Nombre de la herramienta", "Estado"]);
  });

  it("ignores status values outside the offered options", () => {
    expect(statusOf("hacked", ["", "approved"])).toBe("");
    expect(statusOf("approved", ["", "approved"])).toBe("approved");
  });
});

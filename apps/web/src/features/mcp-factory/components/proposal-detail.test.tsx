// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blockedDetail, PROPOSAL_ID, proposalDetail } from "../../../shared/testing/proposals";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { ProposalDetail } from "./proposal-detail";

const DETAIL = `/api/v1/change-proposals/${PROPOSAL_ID}`;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("015/AC-01 proposal detail", () => {
  it("AC-01 shows the verified MAS contract, the master -> testing provenance and the diff", async () => {
    stubApi([{ path: DETAIL, body: proposalDetail }]);
    renderWithSession(<ProposalDetail id={PROPOSAL_ID} />);
    expect(await screen.findByText("Contrato MCP MAS verificado")).toBeTruthy();
    expect(screen.getByText("Pendiente de aprobación")).toBeTruthy();
    expect(screen.getByText("master → feature/agentlab-… → PR hacia testing")).toBeTruthy();
    expect(screen.getByText("Sin hallazgos.")).toBeTruthy();
    expect(screen.getByText(/export default tool/)).toBeTruthy();
  });

  it("AC-02 lists explicit rule codes and the failed checklist item for a blocked proposal", async () => {
    stubApi([{ path: DETAIL, body: blockedDetail }]);
    renderWithSession(<ProposalDetail id={PROPOSAL_ID} />);
    expect(await screen.findByText("Incumple contrato MCP MAS")).toBeTruthy();
    expect(screen.getByText("MCP-004")).toBeTruthy();
    const checklist = screen.getByRole("list", { name: "Checklist contrato MCP MAS" });
    expect(checklist.textContent).toContain("✗Máximo 50 registros");
  });

  it("AC-06 links the opened PR and renders the caller's actions", async () => {
    stubApi([{ path: DETAIL, body: { ...proposalDetail, status: "pr_open", prUrl: "https://github.com/acme/mcp/pull/7", featureBranch: "feature/agentlab-x-44444444" } }]);
    renderWithSession(<ProposalDetail id={PROPOSAL_ID} actions={(proposal) => <p data-testid="actions">{proposal.status}</p>} />);
    expect((await screen.findByRole("link", { name: "Ver PR en GitHub" })).getAttribute("href")).toBe("https://github.com/acme/mcp/pull/7");
    expect(screen.getByTestId("actions").textContent).toBe("pr_open");
  });

  it("019 AC-10 groups the detail in Resumen, Avance, Revisión automática and Cambios propuestos", async () => {
    stubApi([{ path: DETAIL, body: proposalDetail }]);
    renderWithSession(<ProposalDetail id={PROPOSAL_ID} />);
    expect(await screen.findByRole("region", { name: "Resumen" })).toBeTruthy();
    const names = screen.getAllByRole("region").map((region) => region.getAttribute("aria-labelledby") === null ? "" : document.getElementById(region.getAttribute("aria-labelledby") ?? "")?.textContent);
    expect(names).toEqual(["Resumen", "Avance", "Revisión automática", "Cambios propuestos"]);
    expect(screen.getByRole("region", { name: "Cambios propuestos" }).textContent).toMatch(/export default tool/u);
  });
});


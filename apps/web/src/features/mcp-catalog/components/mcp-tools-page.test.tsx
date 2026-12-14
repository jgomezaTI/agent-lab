// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { McpToolsPage } from "./mcp-tools-page";

const flags = {
  usesGoldenWrapper: true,
  zodSchema: true,
  timeoutWithinLimit: true,
  maxRecordsWithinLimit: true,
  piiMaskedAudit: true,
  dryRunForWrites: true,
  dependencyAllowlist: true,
  sastClean: true,
  secretScanClean: true,
};
const tool = {
  id: "t1",
  customerId: "c1",
  productId: "p1",
  repositoryId: "r1",
  toolName: "moodle_users_list",
  category: "core",
  riskTier: "read_only",
  lifecycleStatus: "draft",
  templateVersion: "1.0.0",
  sourceFilePath: "tools/core/users-list.ts",
  contractCompliance: { ...flags, isCompliant: true },
  prUrl: null,
  featureBranch: null,
  approvedById: null,
  createdAt: "2026-12-10T00:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-05 MCP tool inventory", () => {
  it("AC-05 shows the es-CL empty state when the client has no tools", async () => {
    stubApi([
      { path: "/api/v1/clients", body: page([]) },
      { path: "/api/v1/mcp-tools", body: page([]) },
    ]);
    renderWithSession(<McpToolsPage />, undefined, "/mcp-tools");
    expect(await screen.findByText("Aún no hay herramientas MCP")).toBeTruthy();
    expect(screen.getByText(/Este cliente no tiene herramientas catalogadas/)).toBeTruthy();
  });

  it("AC-05 lists tools with lifecycle and compliance and filters server-side", async () => {
    const calls = stubApi([
      { path: "/api/v1/clients", body: page([]) },
      { path: "/api/v1/mcp-tools", body: page([tool]) },
    ]);
    renderWithSession(<McpToolsPage />, undefined, "/mcp-tools");
    expect(await screen.findByText("moodle_users_list")).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Cumple" })).toBeTruthy();
    expect(screen.getByRole("cell", { name: "Borrador" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "testing" } });
    await waitFor(() => {
      expect(calls.some((call) => call.path.includes("lifecycleStatus=testing"))).toBe(true);
    });
    fireEvent.change(screen.getByLabelText("Contrato MAS"), { target: { value: "false" } });
    await waitFor(() => {
      expect(calls.some((call) => call.path.includes("lifecycleStatus=testing") && call.path.includes("compliant=false"))).toBe(true);
    });
  });
});

// @vitest-environment jsdom
import type { RepositoryView } from "@agentlab/contracts/clients";
import type { SecretView } from "@agentlab/contracts/vault";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { EditRepositoryForm } from "./edit-repository-form";

const REPO_VIEW: RepositoryView = {
  id: "r1",
  customerId: "c1",
  productId: "p1",
  repoRole: "mcp_server",
  gitUrl: "https://github.com/org/private.git",
  productionBranch: "master",
  integrationBranch: "testing",
  allowedPaths: [],
  forbiddenPaths: [],
  secretRefId: null,
  deletedAt: null,
  lastScannedCommitSha: null,
  lastScannedFileCount: null,
  createdAt: "2026-12-23T00:00:00Z",
};

const SECRET: SecretView = {
  id: "11111111-1111-4111-8111-111111111111",
  customerId: "c1",
  name: "github-pat",
  providerType: "github_pat",
  secretKeyPath: "local/acme/github-pat",
  allowedHost: "github.com",
  status: "active",
  version: 1,
  lastRotatedAt: null,
  createdAt: "2026-12-23T00:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EditRepositoryForm (026 AC-13)", () => {
  it("026 AC-13 sends PATCH /api/v1/repositories/:id with the selected secretRefId", async () => {
    const calls = stubApi([
      { path: "/api/v1/secrets", body: page([SECRET]) },
      { method: "PATCH", path: "/api/v1/repositories/r1", body: { ...REPO_VIEW, secretRefId: SECRET.id } },
    ]);
    renderWithSession(<EditRepositoryForm repository={REPO_VIEW} />, { sub: "u1", isGlobal: true, customerIds: ["c1"], permissions: ["secretos:ver", "clientes:escribir"] });
    await screen.findByRole("option", { name: "github-pat" });
    fireEvent.change(screen.getByLabelText("Secreto para clonar (opcional)"), { target: { value: SECRET.id } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "PATCH" && call.path === "/api/v1/repositories/r1" && call.body.includes(SECRET.id))).toBe(true);
    });
  });

  it("026 N2 disables secret selector with helper hint and shows Secreto actual when user has repositorios:editar without secretos:ver", async () => {
    stubApi([]);
    renderWithSession(<EditRepositoryForm repository={{ ...REPO_VIEW, secretRefId: SECRET.id }} />, {
      sub: "u1",
      isGlobal: false,
      customerIds: ["c1"],
      permissions: ["repositorios:editar"],
    });
    const select = await screen.findByLabelText<HTMLSelectElement>("Secreto para clonar (opcional)");
    expect(select.disabled).toBe(true);
    expect(screen.getByRole("option", { name: "Secreto actual" })).toBeTruthy();
    expect(screen.getByText("Necesitas permiso para ver secretos para asignar uno.")).toBeTruthy();
  });
});

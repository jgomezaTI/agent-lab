// @vitest-environment jsdom
import type { RepositoryView } from "@agentlab/contracts/clients";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastHost } from "../../../shared/components/toast";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { RepositoryActions } from "./repository-actions";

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
  createdAt: "2026-12-23T00:00:00Z",
  lastScannedFileCount: null,
  lastScannedCommitSha: null,
  secretRefId: null,
  deletedAt: null,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RepositoryActions (026 AC-23, AC-25, AC-26)", () => {
  it("026 AC-23 026 AC-26 opens ActionResultDialog on repo_auth_required and triggers Assign Secret", async () => {
    const onEdit = vi.fn();
    stubApi([
      {
        method: "POST",
        path: "/api/v1/repositories/r1/scans",
        body: {
          id: "s1",
          customerId: "c1",
          repositoryId: "r1",
          commitSha: null,
          branch: "master",
          scannedFileCount: 0,
          discoveredEndpoints: [],
          discoveredToolsCount: 0,
          status: "failed",
          diagnostics: { code: "repo_auth_required", skippedSymlinks: 0, skippedBinaries: 0, skippedForbidden: 0, skippedLarge: 0 },
          createdAt: "2026-12-23T00:00:00Z",
        },
      },
    ]);
    renderWithSession(
      <ToastHost>
        <RepositoryActions repository={REPO_VIEW} onEdit={onEdit} />
      </ToastHost>,
    );
    fireEvent.click(await screen.findByRole("button", { name: `Escanear ${REPO_VIEW.gitUrl}` }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("repo_auth_required");
    expect(dialog.textContent).toContain("El repositorio parece privado");
    fireEvent.click(within(dialog).getByRole("button", { name: "Asignar secreto" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});

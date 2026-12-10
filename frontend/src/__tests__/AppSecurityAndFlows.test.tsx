import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DiffViewer } from "../components/DiffViewer";
import { AuditExplorerPage } from "../pages/AuditExplorerPage";
import { ChangesWorkspacePage } from "../pages/ChangesWorkspacePage";
import { ReposAndProductsPage } from "../pages/ReposAndProductsPage";
import { VaultPage } from "../pages/VaultPage";
import type { EnrichedChangeItem, RepositoryRecord, StructuredAuditRecord, WebSessionContext } from "../types/api";

const approverSelfSession: WebSessionContext = {
  actor_id: "usr_author_1",
  email: "author@agentlab.local",
  roles: ["approver", "operator"],
  tenant_ids: ["enaex_brasil"],
  product_ids: ["masclientadmin"],
  csrf_token: "csrf_test_token_1234567890",
  auth_method: "signed_cookie",
  expires_at: "2030-01-01T00:00:00Z",
};

const sampleChange: EnrichedChangeItem = {
  change_request: {
    request_id: "pcr_1234567890abcdef",
    tenant_id: "enaex_brasil",
    product_id: "masclientadmin",
    repo_id: "repo_mas",
    requested_by: "usr_author_1",
    summary: "Add column to progress report",
    description: "Add column to progress report",
    status: "queued",
    suggested_feature_branch: "feat/add-column",
    updated_at: "2026-12-10T10:00:00Z",
  },
  revisions: [
    {
      revision_id: "rev_1",
      request_id: "pcr_1234567890abcdef",
      revision_number: 1,
      feature_branch: "feat/add-column",
      unified_diff: "+<script>alert(1)</script>\n+const ok = true;",
      changed_files: ["src/report.tsx"],
      total_cost_usd: 0.0021,
      status: "ready_for_pr",
      created_at: "2026-12-10T10:01:00Z",
    },
  ],
  latest_deployment: null,
  latest_verification: null,
  latest_front_review: null,
  pull_requests: [
    {
      pr_record_id: "prr_master_1",
      request_id: "pcr_1234567890abcdef",
      source_branch: "testing",
      target_branch: "master",
      pr_number: 42,
      pr_url: "https://github.com/MAS-Consultores/masclientadmin/pull/42",
      head_sha: "abc123def456",
      status: "open",
      ci_status: "passed",
      updated_at: "2026-12-10T10:02:00Z",
    },
  ],
};

describe("AgentLab SPA Security & Governance Invariants (SC-002, SC-004, SC-005)", () => {
  it("renders XSS script payloads strictly as escaped text inside DiffViewer", () => {
    const { container } = render(
      <DiffViewer unifiedDiff={'+<script>alert("xss")</script>\n+<img src=x onerror=alert(1)>'} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText('+<script>alert("xss")</script>')).toBeInTheDocument();
  });

  it("disables Promote to master button with 4-eyes explanation on self-approval", () => {
    render(<ChangesWorkspacePage session={approverSelfSession} initialItems={[sampleChange]} />);
    const promoteBtn = screen.getByRole("button", { name: /Promover a master/i });
    expect(promoteBtn).toBeDisabled();
    expect(screen.getByText(/Auto-aprobación bloqueada \(4-eyes\)/i)).toBeInTheDocument();
  });

  it("Vault UI clears raw secret immediately and never stores secrets in localStorage or DOM", async () => {
    const rawSecret = "ghp_NEVER_IN_DOM_OR_STORAGE_999999";
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Response(
          JSON.stringify({
            resource_id: "secret://enaex_brasil/github_token",
            version_token: "v1",
            audit_event_id: "aud_1",
            trace_id: "trc_1",
            updated_at: "2026-12-10T10:00:00Z",
            data: {},
          }),
          { status: 201 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              secret_ref: "secret://enaex_brasil/github_token",
              tenant_id: "enaex_brasil",
              product_id: "masclientadmin",
              provider: "github",
              configured: true,
              version: 1,
              value_digest: "sha256:abc",
              status: "active",
              last_rotated_by: "usr_author_1",
              last_rotated_at: "2026-12-10T10:00:00Z",
              last_health_check: null,
            },
          ],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    window.localStorage.clear();

    const { container } = render(<VaultPage session={approverSelfSession} />);
    const input = screen.getByLabelText(/Valor del secreto/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: rawSecret } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(input.value).toBe("");
    });
    expect(container.innerHTML).not.toContain(rawSecret);
    expect(window.localStorage.length).toBe(0);
    vi.unstubAllGlobals();
  });

  it("shows 409 optimistic concurrency reload alert when repository update conflicts", async () => {
    const sampleRepo: RepositoryRecord = {
      repo_id: "repo_mas",
      tenant_id: "enaex_brasil",
      product_id: "masclientadmin",
      repo_url: "https://github.com/MAS-Consultores/masclientadmin.git",
      production_branch: "master",
      testing_branch: "testing",
      allowed_paths: ["src/**"],
      forbidden_paths: [],
      vault_token_ref: "secret://enaex_brasil/github",
      languages: ["typescript"],
      verification_profile: "python_pytest",
      dev_server_base_url: "https://demo.masclientadmin.grupomasconsultores.cl",
      dev_git_pull_path: "/gitPull",
      dev_git_pull_mode: "auto_http",
      status: "active",
      version_token: "ver_stale_1",
      updated_at: "2026-12-10T10:00:00Z",
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ detail: "Stale version_token" }), { status: 409 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<ReposAndProductsPage session={approverSelfSession} initialRepos={[sampleRepo]} />);
    fireEvent.click(screen.getByRole("button", { name: /Editar Rutas/i }));
    fireEvent.click(screen.getByRole("button", { name: /Guardar Cambios/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Conflicto de concurrencia \(409\)/i);
    });
    vi.unstubAllGlobals();
  });

  it("opens correlated timeline drawer when clicking a trace_id in AuditExplorerPage", () => {
    const sampleEvents: StructuredAuditRecord[] = [
      {
        event_id: "aud_1",
        timestamp: "2026-12-10T10:00:00Z",
        trace_id: "trc_corr_999",
        actor_id: "usr_customer_admin",
        role: "customer_admin",
        tenant_id: "enaex_brasil",
        product_id: "masclientadmin",
        action: "web.vault.write",
        resource_type: "vault_secret",
        resource_id: "secret://enaex_brasil/github",
        outcome: "success",
        before_digest: null,
        after_digest: "sha256:abc",
        redacted_metadata: {},
      },
    ];
    render(<AuditExplorerPage initialEvents={sampleEvents} />);
    fireEvent.click(screen.getByRole("button", { name: "trc_corr_999" }));
    expect(screen.getByLabelText(/Línea de tiempo correlacionada/i)).toHaveTextContent(
      /Timeline Correlacionado: trc_corr_999/i,
    );
  });
});

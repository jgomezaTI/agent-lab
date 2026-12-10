import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuditExplorerPage } from "../pages/AuditExplorerPage";
import { ChangesWorkspacePage } from "../pages/ChangesWorkspacePage";
import { ManualsAndMcpPage } from "../pages/ManualsAndMcpPage";
import { OverviewPage } from "../pages/OverviewPage";
import { ReposAndProductsPage } from "../pages/ReposAndProductsPage";
import type {
  EnrichedChangeItem,
  ProductRecord,
  VaultSecretMetadata,
  WebSessionContext,
} from "../types/api";
import { validateManualFile } from "../utils/validation";

const adminSession: WebSessionContext = {
  actor_id: "usr_customer_admin",
  email: "customer@enaex.local",
  roles: ["customer_admin", "operator"],
  tenant_ids: ["enaex_brasil"],
  product_ids: ["*"],
  csrf_token: "csrf_ux_test_token_123456",
  auth_method: "signed_cookie",
  expires_at: "2030-01-01T00:00:00Z",
};

const sampleProducts: ProductRecord[] = [
  {
    tenant_id: "enaex_brasil",
    product_id: "masclientadmin",
    display_name: "MAS Client Admin",
    description: "Moodle dashboard",
    status: "active",
    version_token: "v1",
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
  },
  {
    tenant_id: "enaex_brasil",
    product_id: "mas-ticketera",
    display_name: "MAS Ticketera",
    description: "Support desk",
    status: "active",
    version_token: "v1",
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
  },
];

const sampleSecrets: VaultSecretMetadata[] = [
  {
    secret_ref: "secret://enaex_brasil/github_token",
    tenant_id: "enaex_brasil",
    product_id: "*",
    provider: "github",
    configured: true,
    version: 1,
    value_digest: "sha256:aaa",
    status: "active",
    last_rotated_by: "usr_customer_admin",
    last_rotated_at: "2026-12-10T10:00:00Z",
    last_health_check: null,
  },
  {
    secret_ref: "secret://enaex_brasil/revoked_old",
    tenant_id: "enaex_brasil",
    product_id: "*",
    provider: "github",
    configured: false,
    version: 2,
    value_digest: "sha256:bbb",
    status: "revoked",
    last_rotated_by: "usr_customer_admin",
    last_rotated_at: "2026-12-10T10:00:00Z",
    last_health_check: null,
  },
];

describe("Spec 013 — Web Console Guided UX, Relational Selectors & Preventive Validation", () => {
  it("renders live 5-step SetupChecklist with progression and adapter mode badge on OverviewPage", () => {
    const onSelectTab = vi.fn();
    render(
      <OverviewPage
        session={adminSession}
        adapterMode="live"
        onSelectTab={onSelectTab}
        initialCounts={{ activeSecrets: 1, products: 1, repos: 0, manuals: 0, changes: 0 }}
      />,
    );
    expect(screen.getByText(/Modo Live Activo \(GitHub \+ LiteLLM\)/i)).toBeInTheDocument();
    expect(screen.getByText("2/5 completados")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Enlazar Repo/i }));
    expect(onSelectTab).toHaveBeenCalledWith("repos");
  });

  it("shows explicit Product & active-only Vault selectors and blocks invalid inputs preventively in ReposAndProductsPage", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    render(
      <ReposAndProductsPage
        session={adminSession}
        initialProducts={sampleProducts}
        initialSecrets={sampleSecrets}
        initialRepos={[]}
      />,
    );

    // Explicit Product selector contains both products (no hardcoded single product)
    const prodSelect = screen.getByLabelText(/Producto al que se enlaza/i) as HTMLSelectElement;
    expect(prodSelect.options.length).toBeGreaterThanOrEqual(3);

    // Vault selector lists active secret and hides revoked secret with warning
    const vaultSelect = screen.getByLabelText(/Credencial GitHub en Vault/i) as HTMLSelectElement;
    expect(vaultSelect.innerHTML).toContain("secret://enaex_brasil/github_token");
    expect(vaultSelect.innerHTML).not.toContain("secret://enaex_brasil/revoked_old");
    expect(screen.getByText(/Se ocultaron 1 secreto\(s\) revocado\(s\)/i)).toBeInTheDocument();

    // Preventive client-side validation blocks invalid product_id before calling fetch
    fireEvent.change(screen.getByLabelText(/Identificador del Producto/i), {
      target: { value: "Mi Producto Invalido!" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Guardar Producto/i }));
    expect(screen.getByText(/Usa solo minúsculas/i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Preventive client-side validation blocks non-HTTPS git URL before calling fetch
    fireEvent.change(screen.getByLabelText(/ID del Repositorio/i), { target: { value: "repo_demo" } });
    fireEvent.change(screen.getByLabelText(/URL HTTPS del Repositorio Git/i), {
      target: { value: "http://insecure.local/repo.git" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Registrar Repositorio/i }));
    expect(screen.getByText(/Debe comenzar con https:\/\//i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it("rejects disallowed manual file extensions preventively and lists dynamic products in ManualsAndMcpPage", () => {
    const bad = validateManualFile({ name: "payload.exe", size: 1024 });
    expect(bad.error).toMatch(/Solo se aceptan archivos \.md, \.txt o \.tex/i);
    const big = validateManualFile({ name: "huge.md", size: 6 * 1024 * 1024 });
    expect(big.error).toMatch(/5 MB/i);
    const ok = validateManualFile({ name: "guia.tex", size: 2048 });
    expect(ok.error).toBeNull();
    expect(ok.inferredFormat).toBe("latex");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 })),
    );
    render(<ManualsAndMcpPage session={adminSession} initialProducts={sampleProducts} />);
    const prodSelects = screen.getAllByLabelText(/Producto asociado/i);
    expect(prodSelects[0].innerHTML).toContain("mas-ticketera");
    vi.unstubAllGlobals();
  });

  it("renders 6-stage ChangeStageStepper highlighting next step and disabling out-of-order actions", () => {
    const queuedChange: EnrichedChangeItem = {
      change_request: {
        request_id: "pcr_0000111122223333",
        tenant_id: "enaex_brasil",
        product_id: "masclientadmin",
        repo_id: "repo_mas",
        requested_by: "usr_customer_admin",
        summary: "Agregar columna de avance",
        description: "Agregar columna de avance",
        status: "queued",
        suggested_feature_branch: "feat/avance",
        updated_at: "2026-12-10T10:00:00Z",
      },
      revisions: [],
      latest_deployment: null,
      latest_verification: null,
      latest_front_review: null,
      pull_requests: [],
    };
    render(
      <ChangesWorkspacePage
        session={adminSession}
        initialItems={[queuedChange]}
        initialProducts={sampleProducts}
        initialRepos={[]}
      />,
    );
    expect(screen.getByLabelText(/Progreso por etapas del cambio/i)).toBeInTheDocument();
    expect(screen.getByText(/Siguiente paso: ejecuta '1\. Generar Parche'/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /2\. Cargar en Dev/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /3\. Verificar Dev/i })).toBeDisabled();
  });

  it("populates UTC from_ts and to_ts inputs when clicking quick presets in AuditExplorerPage", () => {
    render(<AuditExplorerPage initialEvents={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Última hora" }));
    const fromInput = screen.getByLabelText(/Desde UTC/i) as HTMLInputElement;
    const toInput = screen.getByLabelText(/Hasta UTC/i) as HTMLInputElement;
    expect(fromInput.value).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(toInput.value).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

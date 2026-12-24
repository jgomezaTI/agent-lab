// @vitest-environment jsdom
import type { CustomerView, ProductView } from "@agentlab/contracts/clients";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFormDialog } from "../../../shared/hooks/use-form-dialog";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { McpProvisioningDialog } from "./mcp-provisioning-dialog";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const STAMP = "2026-12-23T00:00:00Z";
const SUBMIT_LABEL = "Crear e inicializar repositorio";
const MODAL_TITLE = "Crear repositorio MCP en GitHub";
const DISCARD_TITLE = "¿Descartar los cambios?";
const PROVISION_PATH = `/api/v1/products/${P1}/mcp-repository/provision`;

const CUSTOMER: CustomerView = {
  id: C1,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: "MAS-Consultores",
  hasMcpSecretRef: true,
  createdAt: STAMP,
  deletedAt: null,
};

const PRODUCT: ProductView = {
  id: P1,
  customerId: C1,
  slug: "sgdhabitat",
  displayName: "SGDHabitat",
  stackType: "cakephp2-mysql",
  ...DEFAULT_PRODUCT_PAIR,
  createdAt: STAMP,
  deletedAt: null,
};

function Harness({ onConnectExisting }: { readonly onConnectExisting: (prefill: unknown, trigger: HTMLElement | null) => void }): ReactElement {
  const { t } = useTranslation();
  const dialog = useFormDialog("mcp-provisioning-test");
  const triggerRef = useRef<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          triggerRef.current = e.currentTarget;
          dialog.open(e.currentTarget);
        }}
      >
        {t("mcpProvisioning.actions.create")}
      </button>
      <McpProvisioningDialog
        dialog={dialog}
        product={PRODUCT}
        customers={[CUSTOMER]}
        onConnectExisting={onConnectExisting}
        getTrigger={() => triggerRef.current}
      />
    </>
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const B8_REPO_URL = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
const CONNECT_LABEL = "Conectar repositorio existente";
const TIMEOUT_TEXT = "GitHub tardó demasiado en responder o alcanzó su límite de solicitudes. Intenta nuevamente.";
const REMOTE_CREATED_TEXT = "El repositorio se creó en GitHub, pero no se registró en AgentLab. Puedes conectarlo sin volver a crearlo.";
const OWNER_LABEL = "Organización o dueño en GitHub";
const OPEN_LABEL = "Crear repo MCP en GitHub";
const ARIA_INVALID = "aria-invalid";

function timeoutProblem(meta: Record<string, string>): Record<string, unknown> {
  return {
    type: "about:blank",
    title: "Gateway Timeout",
    status: 504,
    instance: PROVISION_PATH,
    correlationId: "req-504",
    errors: [{ path: "", code: "provisioning_timeout", message: "mcpProvisioning.errors.timeout" }],
    meta,
  };
}

async function submitTimeout(meta: Record<string, string>, onConnectExisting: (prefill: unknown, trigger: HTMLElement | null) => void): Promise<void> {
  stubApi([
    { path: "/api/v1/secrets", body: page([]) },
    { method: "POST", path: PROVISION_PATH, status: 504, body: timeoutProblem(meta) },
  ]);
  renderWithSession(<Harness onConnectExisting={onConnectExisting} />);
  fireEvent.click(await screen.findByRole("button", { name: OPEN_LABEL }));
  fireEvent.click(await screen.findByRole("button", { name: SUBMIT_LABEL }));
  expect(await screen.findByRole("alert")).toBeTruthy();
}


describe("025 McpProvisioningDialog", () => {
  it("025 AC-04 AC-09 hands off conflict URL via afterClose with original trigger and without discard confirmation", async () => {
    const onConnectExisting = vi.fn();
    const conflictUrl = "https://github.com/MAS-Consultores/mcp-enaex-sgdhabitat.git";
    stubApi([
      { path: "/api/v1/secrets", body: page([]) },
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 409,
        body: {
          status: 409,
          title: "Conflict",
          type: "https://agentlab.grupomasconsultores.cl/problems/409",
          instance: PROVISION_PATH,
          correlationId: "dlg-409",
          meta: { jobId: "job-dlg-1", existingGitUrl: conflictUrl },
          errors: [{ code: "github_repo_already_exists", path: "repoName", message: "mcpProvisioning.errors.repoExists" }],
        },
      },
    ]);

    renderWithSession(<Harness onConnectExisting={onConnectExisting} />);
    const triggerBtn = await screen.findByRole("button", { name: OPEN_LABEL });
    fireEvent.click(triggerBtn);
    expect(await screen.findByRole("dialog", { name: MODAL_TITLE })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Nombre del repositorio"), { target: { value: "mcp-enaex-custom" } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    const connectBtn = await screen.findByRole("button", { name: "Conectar repositorio existente" });
    fireEvent.click(connectBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(screen.queryByText(DISCARD_TITLE)).toBeNull();
    expect(onConnectExisting).toHaveBeenCalledWith(
      { customerId: C1, productId: P1, repoRole: "mcp_server", gitUrl: conflictUrl },
      triggerBtn,
    );
  });

  it("025 AC-10 shows busy state preventing double submit/close, prompts discard when dirty, and restores focus on close", async () => {
    let resolveProvision!: (res: Response) => void;
    const pendingProvision = new Promise<Response>((resolve) => { resolveProvision = resolve; });
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : String(input instanceof URL ? input : input.url);
        if (url.includes(PROVISION_PATH) && (init?.method ?? "GET").toUpperCase() === "POST") {
          return pendingProvision;
        }
        return Promise.resolve(new Response(JSON.stringify(page([])), { status: 200, headers: { "Content-Type": "application/json" } }));
      }),
    );

    renderWithSession(<Harness onConnectExisting={vi.fn()} />);
    const triggerBtn = await screen.findByRole("button", { name: OPEN_LABEL });
    fireEvent.click(triggerBtn);
    const dialog = await screen.findByRole("dialog", { name: MODAL_TITLE });

    // Edit to make dirty, then test discard confirmation
    fireEvent.change(screen.getByLabelText("Nombre del repositorio"), { target: { value: "mcp-enaex-edited" } });
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(await screen.findByText(DISCARD_TITLE)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Seguir editando" })[0] as HTMLElement);
    await waitFor(() => {
      expect(screen.queryByText(DISCARD_TITLE)).toBeNull();
    });

    // Submit and verify busy state blocks close and shows provisioning label
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    const busyBtn = await screen.findByRole("button", { name: "Creando repositorio en GitHub…" });
    expect(busyBtn.getAttribute("aria-busy")).toBe("true");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: MODAL_TITLE })).toBeTruthy();

    // Finish with 502 so modal stays open, then discard and confirm focus returns to trigger
    resolveProvision(
      new Response(
        JSON.stringify({
          type: "https://agentlab.grupomasconsultores.cl/problems/502",
          title: "Bad Gateway",
          status: 502,
          instance: PROVISION_PATH,
          correlationId: "req-502",
          errors: [{ path: "repoName", code: "github_remote_failed", message: "mcpProvisioning.errors.remoteFailed" }],
        }),
        { status: 502, headers: { "Content-Type": "application/problem+json" } },
      ),
    );
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByText(DISCARD_TITLE)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(triggerBtn);
  });

  it("025 B6 R3-2 shows the owner-mismatch message on githubOwner with aria-invalid, described error and focus", async () => {
    stubApi([
      {
        method: "POST",
        path: PROVISION_PATH,
        status: 422,
        body: {
          type: "https://agentlab.grupomasconsultores.cl/problems/422",
          title: "Unprocessable Entity",
          status: 422,
          instance: PROVISION_PATH,
          correlationId: "req-owner",
          errors: [{ path: "githubOwner", code: "github_owner_mismatch", message: "mcpProvisioning.errors.ownerMismatch" }],
        },
      },
    ]);
    renderWithSession(<Harness onConnectExisting={vi.fn()} />, {
      sub: "u1",
      isGlobal: true,
      customerIds: [],
      permissions: ["repositorios:provisionar", "secretos:ver"],
    });
    fireEvent.click(await screen.findByRole("button", { name: OPEN_LABEL }));
    const ownerInput = await screen.findByLabelText(OWNER_LABEL);
    fireEvent.change(ownerInput, { target: { value: "Other-Owner" } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    const messages = await screen.findAllByText("El dueño de GitHub debe coincidir con el configurado en la organización.");
    const message = messages.find((node) => node.id.endsWith("-error"));
    expect(message).toBeDefined();
    if (message === undefined) throw new Error("field error missing");
    await waitFor(() => { expect(ownerInput.getAttribute(ARIA_INVALID)).toBe("true"); });
    expect(message.id).not.toBe("");
    expect((ownerInput.getAttribute("aria-describedby") ?? "").split(" ")).toContain(message.id);
    expect(document.activeElement).toBe(ownerInput);
    expect(screen.queryByText("Ingresa un nombre válido de organización o usuario de GitHub.")).toBeNull();
  });

});

describe("025 B8 504 provisioning_timeout in McpProvisioningForm", () => {
  it("025 B8 warns the repository was created on GitHub but not registered and offers to connect it", async () => {
    const onConnectExisting = vi.fn();
    await submitTimeout({ jobId: "j-late", remoteRepoUrl: B8_REPO_URL }, onConnectExisting);
    expect(screen.getByRole("alert").textContent).toContain(REMOTE_CREATED_TEXT);
    expect(screen.queryByText(TIMEOUT_TEXT)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: CONNECT_LABEL }));
    expect(onConnectExisting).toHaveBeenCalledWith(expect.objectContaining({ gitUrl: B8_REPO_URL }), expect.anything());
  });

  it("025 B8 keeps the timeout message and no connect button when no remote repository URL is returned", async () => {
    const onConnectExisting = vi.fn();
    await submitTimeout({ jobId: "j-timeout" }, onConnectExisting);
    expect(screen.getByRole("alert").textContent).toContain(TIMEOUT_TEXT);
    expect(screen.queryByText(REMOTE_CREATED_TEXT)).toBeNull();
    expect(screen.queryByRole("button", { name: CONNECT_LABEL })).toBeNull();
    expect(onConnectExisting).not.toHaveBeenCalled();
  });
});

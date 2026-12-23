// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { openFormDialog } from "../../../shared/testing/form-dialog-cases";
import { KnowledgeServersPanel } from "./knowledge-servers";

function Panel(): ReactElement {
  return <KnowledgeServersPanel />;
}

const C1 = "11111111-1111-4111-8111-111111111111";
const TOKEN_REF = "55555555-5555-4555-8555-555555555555";
const SERVER_ID = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-10T00:00:00Z";
const SERVERS = "/api/v1/knowledge-mcp-servers";
const CLIENTS = "/api/v1/clients";
const BASE_URL = "http://knowledge-mcp-sgdhabitat:8080";
const REGISTER = "Registrar servidor de conocimiento";
const CHECKS = ["healthz_ok", "client_id_match", "bearer_required", "tools_listed", "tool_names_valid", "limit_enforced", "corpus_listed"] as const;
const customers = [{ id: C1, slug: "habitat", displayName: "Habitat", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }];

function server(overrides: Record<string, unknown> = {}) {
  return {
    id: SERVER_ID,
    customerId: C1,
    clientId: "sgdhabitat",
    baseUrl: BASE_URL,
    bearerSecretRefId: TOKEN_REF,
    status: "compliant",
    lastSyncStatus: "ok",
    lastErrorCode: null,
    corpusVersionHash: "a".repeat(64),
    documentCount: 6,
    quarantinedCount: 4,
    toolNames: ["knowledge_manual_search", "knowledge_section_get", "knowledge_source_list"],
    checks: CHECKS.map((check) => ({ check, isPassing: true })),
    lastSyncedAt: STAMP,
    createdAt: STAMP,
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("017/AC-06 knowledge MCP servers in the catalog", () => {
  it("017/AC-06 shows the knowledge type, the Slide 10 badge, quarantine and the corpus summary; sync re-probes", async () => {
    // covers: AC-06
    const calls = stubApi([
      { path: CLIENTS, body: page(customers) },
      { method: "POST", path: `${SERVERS}/${SERVER_ID}/sync`, body: server() },
      { path: SERVERS, body: page([server()]) },
    ]);
    renderWithSession(<Panel />);
    expect(await screen.findByText("sgdhabitat")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Servidores MCP de conocimiento" })).toBeTruthy();
    expect(screen.getAllByText(/Cumple contrato MCP MAS \(Node 26\)/u)).toHaveLength(2);
    expect(screen.getByText(/Cuarentena anti-inyección activa/u).className).toContain("text-[13px]");
    expect(screen.getByText("6 documentos, 4 en cuarentena")).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "Habitat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sincronizar sgdhabitat" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === `${SERVERS}/${SERVER_ID}/sync`)).toBe(true);
    });
  });

  it("017/AC-06 names the failing Slide 10 checks of a non-compliant server", async () => {
    // covers: AC-06
    const broken = server({ status: "non_compliant", lastSyncStatus: "failed", checks: CHECKS.map((check) => ({ check, isPassing: check !== "limit_enforced" })) });
    stubApi([
      { path: CLIENTS, body: page(customers) },
      { path: SERVERS, body: page([broken]) },
    ]);
    renderWithSession(<Panel />);
    expect(await screen.findByText("No cumple contrato MCP MAS")).toBeTruthy();
    expect(screen.getByText("Controles fallidos: Respeta el límite de registros")).toBeTruthy();
  });

  it("hides the register form and the sync action from a viewer without servidores_mcp permissions", async () => {
    stubApi([
      { path: CLIENTS, body: page(customers) },
      { path: SERVERS, body: page([server()]) },
    ]);
    renderWithSession(<Panel />, VIEWER_SESSION);
    expect(await screen.findByText("sgdhabitat")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sincronizar" })).toBeNull();
    expect(screen.queryByRole("form", { name: REGISTER })).toBeNull();
  });
});

describe("022 F9 Registrar servidor de conocimiento", () => {
  const SECRETS = { path: "/api/v1/secrets", body: page([{ id: TOKEN_REF, customerId: C1, name: "knowledge-bearer", providerType: "client_service_token", secretKeyPath: "/x", allowedHost: null, version: 1, status: "active", lastRotatedAt: null, createdAt: STAMP }]) };

  async function fill(dialog: HTMLElement): Promise<void> {
    await within(dialog).findByRole("option", { name: "Habitat" });
    fireEvent.change(within(dialog).getByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(within(dialog).getByLabelText("ID de cliente (CLIENT_ID)"), { target: { value: "sgdhabitat" } });
    fireEvent.input(within(dialog).getByLabelText("URL interna"), { target: { value: BASE_URL } });
    await within(dialog).findByRole("option", { name: "knowledge-bearer" });
    fireEvent.change(within(dialog).getByLabelText("Token de servicio (bóveda)"), { target: { value: TOKEN_REF } });
  }

  it("022 FR-012 while the contract is probed the submit reads Verificando contrato…, is aria-disabled and sends one request; then the dialog closes", async () => {
    const calls = stubApi([{ path: CLIENTS, body: page(customers) }, SECRETS, { path: SERVERS, body: page([]) }]);
    const stubbed = globalThis.fetch;
    let release: (response: Response) => void = () => undefined;
    const pending = new Promise<Response>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", (path: string, init: RequestInit) => {
      if (init.method !== "POST") return stubbed(path, init);
      calls.push({ method: "POST", path, body: typeof init.body === "string" ? init.body : "" });
      return pending;
    });
    renderWithSession(<Panel />);
    const dialog = await openFormDialog(REGISTER, REGISTER);
    await fill(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: REGISTER }));
    const busy = await within(dialog).findByRole("button", { name: "Verificando contrato…" });
    expect(busy.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(busy);
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    release(new Response(JSON.stringify(server()), { status: 201, headers: { "content-type": "application/json" } }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
  });

  it("022 AC-10 a refused probe keeps the dialog open with the API reason inline", async () => {
    const problem = { type: "about:blank", title: "Unprocessable Content", status: 422, instance: SERVERS, correlationId: "c", errors: [{ path: "baseUrl", code: "custom", message: "knowledgeMcp.validation.probeFailed" }] };
    stubApi([{ path: CLIENTS, body: page(customers) }, SECRETS, { method: "POST", path: SERVERS, status: 422, body: problem }, { path: SERVERS, body: page([]) }]);
    renderWithSession(<Panel />);
    const dialog = await openFormDialog(REGISTER, REGISTER);
    await fill(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: REGISTER }));
    expect(await within(dialog).findByText("El servidor no cumple el contrato MCP MAS; no se registró.")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: REGISTER })).toBe(dialog);
  });
});

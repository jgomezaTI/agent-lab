// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/http";
import { page, renderWithSession, stubApi, VIEWER_SESSION } from "../../../shared/testing/render";
import { failureKey, KnowledgeServerForm } from "./knowledge-server-form";
import { KnowledgeServersPanel } from "./knowledge-servers";

const C1 = "11111111-1111-4111-8111-111111111111";
const TOKEN_REF = "55555555-5555-4555-8555-555555555555";
const SERVER_ID = "99999999-9999-4999-8999-999999999999";
const STAMP = "2026-12-10T00:00:00Z";
const SERVERS = "/api/v1/knowledge-mcp-servers";
const CLIENTS = "/api/v1/clients";
const BASE_URL = "http://knowledge-mcp-sgdhabitat:8080";
const REGISTER = "Registrar servidor de conocimiento";
const CHECKS = ["healthz_ok", "client_id_match", "bearer_required", "tools_listed", "tool_names_valid", "limit_enforced", "corpus_listed"] as const;
const customers = [{ id: C1, slug: "habitat", displayName: "Habitat", status: "active" as const, createdAt: STAMP, deletedAt: null }];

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

function secret(id: string, name: string, providerType: "client_service_token" | "github_pat") {
  return { id, customerId: C1, name, providerType, secretKeyPath: `/agentlab/dev/habitat/${name}/${id}`, allowedHost: null, version: 1, status: "active", lastRotatedAt: null, createdAt: STAMP };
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
    renderWithSession(<KnowledgeServersPanel />);
    expect(await screen.findByText("sgdhabitat")).toBeTruthy();
    expect(screen.getByText("MCP de Conocimiento (Manuales y PRDs)")).toBeTruthy();
    expect(screen.getAllByText("Cumple contrato MCP MAS (Node 26)")).toHaveLength(2);
    expect(screen.getByText("Cuarentena anti-inyección activa")).toBeTruthy();
    expect(screen.getByText("6 documentos, 4 en cuarentena")).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "Habitat" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sincronizar corpus" }));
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
    renderWithSession(<KnowledgeServersPanel />);
    expect(await screen.findByText("No cumple contrato MCP MAS")).toBeTruthy();
    expect(screen.getByText("Controles fallidos: Respeta el límite de registros")).toBeTruthy();
  });

  it("hides the register form and the sync action from a viewer without servidores_mcp permissions", async () => {
    stubApi([
      { path: CLIENTS, body: page(customers) },
      { path: SERVERS, body: page([server()]) },
    ]);
    renderWithSession(<KnowledgeServersPanel />, VIEWER_SESSION);
    expect(await screen.findByText("sgdhabitat")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sincronizar corpus" })).toBeNull();
    expect(screen.queryByRole("form", { name: REGISTER })).toBeNull();
  });

  it("017/AC-06 registers with the vault reference only and shows the API reason when the probe refuses", async () => {
    // covers: AC-06
    const problem = { type: "about:blank", title: "Unprocessable Content", status: 422, instance: SERVERS, correlationId: "c", errors: [{ path: "baseUrl", code: "custom", message: "knowledgeMcp.validation.probeFailed" }] };
    const calls = stubApi([
      { path: "/api/v1/secrets", body: page([secret(TOKEN_REF, "knowledge-bearer", "client_service_token"), secret("77777777-7777-4777-8777-777777777777", "github", "github_pat")]) },
      { method: "POST", path: SERVERS, status: 422, body: problem },
    ]);
    renderWithSession(<KnowledgeServerForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText("ID de cliente (CLIENT_ID)"), { target: { value: "sgdhabitat" } });
    fireEvent.input(screen.getByLabelText("URL interna"), { target: { value: BASE_URL } });
    await screen.findByRole("option", { name: "knowledge-bearer" });
    expect(screen.queryByRole("option", { name: "github" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Token de servicio (bóveda)"), { target: { value: TOKEN_REF } });
    fireEvent.click(screen.getByRole("button", { name: REGISTER }));
    expect(await screen.findByText("El servidor no cumple el contrato MCP MAS; no se registró.")).toBeTruthy();
    const body: unknown = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(body).toEqual({ customerId: C1, clientId: "sgdhabitat", baseUrl: BASE_URL, bearerSecretRefId: TOKEN_REF });
  });

  it("rejects an invalid clientId or a URL with a path before calling the API", async () => {
    const calls = stubApi([{ path: "/api/v1/secrets", body: page([]) }]);
    renderWithSession(<KnowledgeServerForm customers={customers} />);
    fireEvent.input(await screen.findByLabelText("ID de cliente (CLIENT_ID)"), { target: { value: "Bad Id" } });
    fireEvent.input(screen.getByLabelText("URL interna"), { target: { value: `${BASE_URL}/mcp` } });
    fireEvent.click(screen.getByRole("button", { name: REGISTER }));
    expect(await screen.findByText(/Revisa/)).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("maps only knowledgeMcp.validation keys from the problem; anything else is a generic save error", () => {
    const withKey = new ApiError(422, { type: "t", title: "x", status: 422, instance: "/", correlationId: "c", errors: [{ path: "baseUrl", code: "custom", message: "knowledgeMcp.validation.hostNotAllowed" }] });
    expect(failureKey(withKey)).toBe("knowledgeMcp.validation.hostNotAllowed");
    expect(failureKey(new ApiError(500, null))).toBe("form.saveFailed");
    expect(failureKey(new Error("network"))).toBe("form.saveFailed");
  });
});

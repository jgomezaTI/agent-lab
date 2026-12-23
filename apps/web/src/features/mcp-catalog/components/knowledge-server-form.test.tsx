// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/http";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { failureKey, KnowledgeServerForm } from "./knowledge-server-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const TOKEN_REF = "55555555-5555-4555-8555-555555555555";
const STAMP = "2026-12-10T00:00:00Z";
const SERVERS = "/api/v1/knowledge-mcp-servers";
const SECRETS_PATH = "/api/v1/secrets";
const BASE_URL = "http://knowledge-mcp-sgdhabitat:8080";
const REGISTER = "Registrar servidor de conocimiento";
const CLIENT_ID_LABEL = "ID de cliente (CLIENT_ID)";
const customers = [{ id: C1, slug: "habitat", displayName: "Habitat", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }];

function secret(id: string, name: string, providerType: "client_service_token" | "github_pat") {
  return { id, customerId: C1, name, providerType, secretKeyPath: `/agentlab/dev/habitat/${name}/${id}`, allowedHost: null, version: 1, status: "active", lastRotatedAt: null, createdAt: STAMP };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("017/AC-06 knowledge server registration form", () => {
  it("017/AC-06 registers with the vault reference only and shows the API reason when the probe refuses", async () => {
    // covers: AC-06
    const problem = { type: "about:blank", title: "Unprocessable Content", status: 422, instance: SERVERS, correlationId: "c", errors: [{ path: "baseUrl", code: "custom", message: "knowledgeMcp.validation.probeFailed" }] };
    const calls = stubApi([
      { path: SECRETS_PATH, body: page([secret(TOKEN_REF, "knowledge-bearer", "client_service_token"), secret("77777777-7777-4777-8777-777777777777", "github", "github_pat")]) },
      { method: "POST", path: SERVERS, status: 422, body: problem },
    ]);
    renderWithSession(<KnowledgeServerForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText(CLIENT_ID_LABEL), { target: { value: "sgdhabitat" } });
    fireEvent.input(screen.getByLabelText("URL interna"), { target: { value: BASE_URL } });
    await screen.findByRole("option", { name: "knowledge-bearer" });
    expect(screen.queryByRole("option", { name: "github" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Token de servicio (bóveda)"), { target: { value: TOKEN_REF } });
    fireEvent.click(screen.getByRole("button", { name: REGISTER }));
    expect(await screen.findByText("El servidor no cumple el contrato MCP MAS; no se registró.")).toBeTruthy();
    const body: unknown = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(body).toEqual({ customerId: C1, clientId: "sgdhabitat", baseUrl: BASE_URL, bearerSecretRefId: TOKEN_REF });
  });

  it("026 FR-011 shows Completa este campo on empty submit instead of format errors", async () => {
    stubApi([{ path: SECRETS_PATH, body: page([]) }]);
    renderWithSession(<KnowledgeServerForm customers={customers} />);
    fireEvent.click(await screen.findByRole("button", { name: REGISTER }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Usa solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios.")).toBeNull();
  });

  it("rejects an invalid clientId or a URL with a path before calling the API", async () => {
    const calls = stubApi([{ path: SECRETS_PATH, body: page([]) }]);
    renderWithSession(<KnowledgeServerForm customers={customers} />);
    fireEvent.input(await screen.findByLabelText(CLIENT_ID_LABEL), { target: { value: "Bad Id" } });
    fireEvent.input(screen.getByLabelText("URL interna"), { target: { value: `${BASE_URL}/mcp` } });
    fireEvent.click(screen.getByRole("button", { name: REGISTER }));
    expect(await screen.findByText("Usa solo minúsculas, números, guiones (-) o guiones bajos (_), sin espacios.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("maps only knowledgeMcp.validation keys from the problem; anything else is the shared problem text the toast also shows (021 review B7)", () => {
    const withKey = new ApiError(422, { type: "t", title: "x", status: 422, instance: "/", correlationId: "c", errors: [{ path: "baseUrl", code: "custom", message: "knowledgeMcp.validation.hostNotAllowed" }] });
    expect(failureKey(withKey)).toBe("knowledgeMcp.validation.hostNotAllowed");
    expect(failureKey(new ApiError(500, null))).toBe("problem.server");
    expect(failureKey(new TypeError("network"))).toBe("problem.network");
    expect(failureKey(new Error("unknown"))).toBe("problem.unavailable");
  });
});

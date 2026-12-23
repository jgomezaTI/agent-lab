// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { ConnectionForm, secretsOfType } from "./connection-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const API_SECRET = "55555555-5555-4555-8555-555555555555";
const HOOK_SECRET = "66666666-6666-4666-8666-666666666666";
const SITE = "https://enaex.atlassian.net";
const SITE_LABEL = "Sitio Jira";
const API_LABEL = "Credencial API de Jira";
const HOOK_LABEL = "Secreto del webhook";
const CREATE = "Agregar conexión";
const API_NAME = "jira-api";
const STAMP = "2026-12-10T00:00:00Z";
const CONNECTIONS = "/api/v1/integrations/jira/connections";
const customers = [{ id: C1, slug: "enaex", displayName: "Enaex", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }];

function secret(id: string, name: string, kind: { providerType: "jira_api_token" | "jira_webhook_secret" | "github_pat"; status?: "active" | "revoked" }) {
  const { providerType, status = "active" } = kind;
  return { id, customerId: C1, name, providerType, secretKeyPath: `/agentlab/dev/enaex/${name}/${id}`, allowedHost: null, version: 1, status, lastRotatedAt: null, createdAt: STAMP };
}

const secrets = [secret(API_SECRET, API_NAME, { providerType: "jira_api_token" }), secret(HOOK_SECRET, "jira-hook", { providerType: "jira_webhook_secret" }), secret("77777777-7777-4777-8777-777777777777", "github", { providerType: "github_pat" })] as const;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-01 jira connection form", () => {
  it("AC-01 offers only active secrets of the matching provider type", () => {
    const revoked = secret("88888888-8888-4888-8888-888888888888", "old", { providerType: "jira_api_token", status: "revoked" });
    expect(secretsOfType([...secrets, revoked], "jira_api_token").map((item) => item.name)).toEqual(["jira-api"]);
    expect(secretsOfType(secrets, "jira_webhook_secret").map((item) => item.name)).toEqual(["jira-hook"]);
  });

  it("AC-01 posts secret references only, never a secret value", async () => {
    const created = { id: "99999999-9999-4999-8999-999999999999", customerId: C1, siteUrl: SITE, apiCredentialRefId: API_SECRET, webhookSecretRefId: HOOK_SECRET, webhookPath: "/api/v1/integrations/jira/webhook/x", createdAt: STAMP };
    const calls = stubApi([
      { path: "/api/v1/secrets", body: page(secrets) },
      { method: "POST", path: CONNECTIONS, status: 201, body: created },
    ]);
    renderWithSession(<ConnectionForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText(SITE_LABEL), { target: { value: SITE } });
    await screen.findByRole("option", { name: API_NAME });
    expect(screen.queryByRole("option", { name: "github" })).toBeNull();
    fireEvent.change(screen.getByLabelText(API_LABEL), { target: { value: API_SECRET } });
    fireEvent.change(screen.getByLabelText(HOOK_LABEL), { target: { value: HOOK_SECRET } });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === CONNECTIONS)).toBe(true);
    });
    const body: unknown = JSON.parse(calls.find((call) => call.method === "POST")?.body ?? "{}");
    expect(body).toEqual({ customerId: C1, siteUrl: SITE, apiCredentialRefId: API_SECRET, webhookSecretRefId: HOOK_SECRET });
    expect(calls.some((call) => call.path.includes("customerId=" + C1) && call.path.includes("status=active"))).toBe(true);
  });

  it("AC-01 rejects a site outside atlassian.net before calling the API and shows the API refusal", async () => {
    const calls = stubApi([
      { path: "/api/v1/secrets", body: page(secrets) },
      { method: "POST", path: CONNECTIONS, status: 409, body: { type: "about:blank", title: "Conflict", status: 409, instance: CONNECTIONS, correlationId: "c" } },
    ]);
    renderWithSession(<ConnectionForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText(SITE_LABEL), { target: { value: "https://evil.example.com" } });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(await screen.findByText("Escribe una URL HTTPS válida.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.input(screen.getByLabelText(SITE_LABEL), { target: { value: SITE } });
    await screen.findByRole("option", { name: API_NAME });
    fireEvent.change(screen.getByLabelText(API_LABEL), { target: { value: API_SECRET } });
    fireEvent.change(screen.getByLabelText(HOOK_LABEL), { target: { value: HOOK_SECRET } });
    fireEvent.click(screen.getByRole("button", { name: CREATE }));
    expect(await screen.findByText("Ya existe un registro con esos datos.")).toBeTruthy();
  });
});

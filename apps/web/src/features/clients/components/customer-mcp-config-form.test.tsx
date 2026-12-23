// @vitest-environment jsdom
import type { SessionView } from "@agentlab/contracts/auth";
import type { CustomerView } from "@agentlab/contracts/clients";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { CustomerMcpConfigForm } from "./customer-mcp-config-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const S_OK = "44444444-4444-4444-8444-444444444444";
const S_OTHER_HOST = "55555555-5555-4555-8555-555555555555";
const S_GENERIC = "66666666-6666-4666-8666-666666666666";
const STAMP = "2026-12-23T00:00:00Z";
const PATCH_PATH = `/api/v1/clients/${C1}/mcp-config`;
const SECRETS_PATH = "/api/v1/secrets";
const OWNER_VAL = "MAS-Consultores";
const TEMPLATE_VAL = "MAS-Consultores/mcp-base";
const SAVE_BTN = "Guardar configuración MCP";
const OWNER_LABEL = "Organización o dueño en GitHub";
const TEMPLATE_LABEL = "Repositorio plantilla MCP (owner/repo, opcional)";
const SECRET_LABEL = "Credencial GitHub (Bóveda)";

const BASE_CUSTOMER: CustomerView = {
  id: C1,
  slug: "enaex",
  displayName: "Enaex",
  status: "active",
  ...DEFAULT_CUSTOMER_MCP,
  mcpGithubOwner: "enaex-org",
  mcpTemplateRepo: null,
  createdAt: STAMP,
  deletedAt: null,
};

function secretItem(item: { readonly id: string; readonly name: string; readonly providerType: string; readonly allowedHost: string | null }) {
  return {
    id: item.id,
    customerId: C1,
    name: item.name,
    providerType: item.providerType,
    secretKeyPath: `/agentlab/dev/enaex/${item.name}/${item.id}`,
    allowedHost: item.allowedHost,
    version: 1,
    status: "active",
    lastRotatedAt: null,
    createdAt: STAMP,
  };
}

const NO_SECRETS_SESSION: SessionView = {
  sub: "u-editor",
  isGlobal: false,
  customerIds: [C1],
  permissions: ["clients:ver", "clients:editar"],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("024 CustomerMcpConfigForm", () => {
  it("024 AC-02 AC-10 filters secrets to github_pat + github.com and submits PATCH mcp-config", async () => {
    const updated: CustomerView = {
      ...BASE_CUSTOMER,
      mcpGithubOwner: OWNER_VAL,
      mcpTemplateRepo: TEMPLATE_VAL,
      mcpSecretRefId: S_OK,
      hasMcpSecretRef: true,
    };
    const calls = stubApi([
      {
        path: SECRETS_PATH,
        body: page([
          secretItem({ id: S_OK, name: "gh-enaex", providerType: "github_pat", allowedHost: "github.com" }),
          secretItem({ id: S_OTHER_HOST, name: "gh-enterprise", providerType: "github_pat", allowedHost: "git.example.com" }),
          secretItem({ id: S_GENERIC, name: "api-key", providerType: "generic", allowedHost: "github.com" }),
        ]),
      },
      { method: "PATCH", path: PATCH_PATH, body: updated },
    ]);
    renderWithSession(<CustomerMcpConfigForm customer={BASE_CUSTOMER} />);

    expect(await screen.findByRole("option", { name: "gh-enaex" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "gh-enterprise" })).toBeNull();
    expect(screen.queryByRole("option", { name: "api-key" })).toBeNull();

    fireEvent.input(screen.getByLabelText(OWNER_LABEL), { target: { value: OWNER_VAL } });
    fireEvent.input(screen.getByLabelText(TEMPLATE_LABEL), { target: { value: TEMPLATE_VAL } });
    fireEvent.change(screen.getByLabelText(SECRET_LABEL), { target: { value: S_OK } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_BTN }));

    await waitFor(() => {
      expect(calls.some((call) => call.method === "PATCH" && call.path === PATCH_PATH)).toBe(true);
    });
    const patch = calls.find((call) => call.method === "PATCH");
    expect(JSON.parse(patch?.body ?? "{}")).toEqual({
      mcpGithubOwner: OWNER_VAL,
      mcpTemplateRepo: TEMPLATE_VAL,
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
      mcpSecretRefId: S_OK,
    });
  });

  it("024 AC-02 shows empty-secrets hint when no eligible github_pat exists for the customer", async () => {
    stubApi([{ path: SECRETS_PATH, body: page([]) }]);
    renderWithSession(<CustomerMcpConfigForm customer={BASE_CUSTOMER} />);
    expect(
      await screen.findByText("Este cliente aún no tiene credenciales GitHub PAT activas en la Bóveda. Puedes asignarla más tarde."),
    ).toBeTruthy();
  });

  it("024 AC-09 omits mcpSecretRefId and avoids fetching secrets when user lacks secretos:ver", async () => {
    const calls = stubApi([
      {
        method: "PATCH",
        path: PATCH_PATH,
        body: { ...BASE_CUSTOMER, mcpGithubOwner: "nuevo-org", hasMcpSecretRef: true },
      },
    ]);
    renderWithSession(<CustomerMcpConfigForm customer={{ ...BASE_CUSTOMER, hasMcpSecretRef: true }} />, NO_SECRETS_SESSION);

    expect(
      await screen.findByText("No tienes permiso para ver secretos de la Bóveda; puedes editar los demás campos MCP."),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();

    fireEvent.input(screen.getByLabelText(OWNER_LABEL), { target: { value: "nuevo-org" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_BTN }));

    await waitFor(() => {
      expect(calls.some((call) => call.method === "PATCH")).toBe(true);
    });
    expect(calls.some((call) => call.path.startsWith(SECRETS_PATH))).toBe(false);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(JSON.parse(patch?.body ?? "{}")).not.toHaveProperty("mcpSecretRefId");
  });

  it("024 AC-03 AC-10 validates identical branches client-side with aria-invalid", async () => {
    const calls = stubApi([{ path: SECRETS_PATH, body: page([]) }]);
    renderWithSession(<CustomerMcpConfigForm customer={BASE_CUSTOMER} />);
    fireEvent.input(await screen.findByLabelText("Rama de integración MCP por defecto"), { target: { value: "master" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_BTN }));

    expect(await screen.findByText("La rama de producción y la de integración MCP deben ser distintas.")).toBeTruthy();
    expect(screen.getByLabelText("Rama de integración MCP por defecto").getAttribute("aria-invalid")).toBe("true");
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });
});

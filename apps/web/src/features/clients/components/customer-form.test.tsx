// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, renderWithSession, stubApi } from "../../../shared/testing/render";
import { CustomerForm } from "./customer-form";

const CLIENTS_PATH = "/api/v1/clients";
const CREATED_AT = "2026-12-23T00:00:00Z";
const CREATE_BTN = "Crear cliente";
const SLUG_LABEL = "Identificador";
const NAME_LABEL = "Nombre";
const OWNER_LABEL = "Organización o dueño en GitHub";
const TEMPLATE_LABEL = "Repositorio plantilla MCP (owner/repo, opcional)";
const PROD_LABEL = "Rama de producción MCP por defecto";
const INTEG_LABEL = "Rama de integración MCP por defecto";
const OWNER_VAL = "MAS-Consultores";
const TEMPLATE_VAL = "MAS-Consultores/mcp-starter";
const ARIA_INVALID = "aria-invalid";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("024 CustomerForm with optional MCP defaults", () => {
  it("024 AC-01 AC-10 submits MCP defaults alongside slug and displayName", async () => {
    const calls = stubApi([
      {
        method: "POST",
        path: CLIENTS_PATH,
        status: 201,
        body: {
          id: "c1",
          slug: "enaex",
          displayName: "Enaex",
          status: "active",
          ...DEFAULT_CUSTOMER_MCP,
          mcpGithubOwner: OWNER_VAL,
          mcpTemplateRepo: TEMPLATE_VAL,
          mcpProductionBranch: "main",
          mcpIntegrationBranch: "staging",
          createdAt: CREATED_AT,
          deletedAt: null,
        },
      },
    ]);
    renderWithSession(<CustomerForm />);
    expect(await screen.findByText("Configuración de repositorios MCP (opcional)")).toBeTruthy();
    fireEvent.input(screen.getByLabelText(SLUG_LABEL), { target: { value: "enaex" } });
    fireEvent.input(screen.getByLabelText(NAME_LABEL), { target: { value: "Enaex" } });
    fireEvent.input(screen.getByLabelText(OWNER_LABEL), { target: { value: OWNER_VAL } });
    fireEvent.input(screen.getByLabelText(TEMPLATE_LABEL), { target: { value: TEMPLATE_VAL } });
    fireEvent.input(screen.getByLabelText(PROD_LABEL), { target: { value: "main" } });
    fireEvent.input(screen.getByLabelText(INTEG_LABEL), { target: { value: "staging" } });
    fireEvent.click(screen.getByRole("button", { name: CREATE_BTN }));

    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === CLIENTS_PATH)).toBe(true);
    });
    const post = calls.find((call) => call.method === "POST");
    expect(JSON.parse(post?.body ?? "{}")).toEqual({
      slug: "enaex",
      displayName: "Enaex",
      mcpGithubOwner: OWNER_VAL,
      mcpTemplateRepo: TEMPLATE_VAL,
      mcpProductionBranch: "main",
      mcpIntegrationBranch: "staging",
    });
  });

  it("024 AC-01 submits null optional MCP fields with master/testing defaults when left blank", async () => {
    const calls = stubApi([
      {
        method: "POST",
        path: CLIENTS_PATH,
        status: 201,
        body: { id: "c2", slug: "habitat", displayName: "Habitat", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: CREATED_AT, deletedAt: null },
      },
    ]);
    renderWithSession(<CustomerForm />);
    fireEvent.input(await screen.findByLabelText(SLUG_LABEL), { target: { value: "habitat" } });
    fireEvent.input(screen.getByLabelText(NAME_LABEL), { target: { value: "Habitat" } });
    fireEvent.click(screen.getByRole("button", { name: CREATE_BTN }));

    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST")).toBe(true);
    });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({
      slug: "habitat",
      displayName: "Habitat",
      mcpGithubOwner: null,
      mcpTemplateRepo: null,
      mcpProductionBranch: "master",
      mcpIntegrationBranch: "testing",
    });
  });

  it("024 AC-03 AC-10 shows per-field aria-invalid and aria-describedby errors for invalid MCP owner, template and identical branches", async () => {
    const calls = stubApi([]);
    renderWithSession(<CustomerForm />);
    fireEvent.input(await screen.findByLabelText(SLUG_LABEL), { target: { value: "enaex" } });
    fireEvent.input(screen.getByLabelText(NAME_LABEL), { target: { value: "Enaex" } });
    fireEvent.input(screen.getByLabelText(OWNER_LABEL), { target: { value: "-bad-owner-" } });
    fireEvent.input(screen.getByLabelText(TEMPLATE_LABEL), { target: { value: "https://github.com/org/repo" } });
    fireEvent.input(screen.getByLabelText(INTEG_LABEL), { target: { value: "master" } });
    fireEvent.click(screen.getByRole("button", { name: CREATE_BTN }));

    expect(await screen.findByText("Ingresa un nombre válido de organización o usuario de GitHub.")).toBeTruthy();
    expect(screen.getByText("Usa el formato owner/repositorio sin protocolo ni credenciales.")).toBeTruthy();
    expect(screen.getByText("La rama de producción y la de integración MCP deben ser distintas.")).toBeTruthy();
    expect(screen.getByLabelText(OWNER_LABEL).getAttribute(ARIA_INVALID)).toBe("true");
    expect(screen.getByLabelText(OWNER_LABEL).getAttribute("aria-describedby")).toBeTruthy();
    expect(screen.getByLabelText(TEMPLATE_LABEL).getAttribute(ARIA_INVALID)).toBe("true");
    expect(screen.getByLabelText(INTEG_LABEL).getAttribute(ARIA_INVALID)).toBe("true");
    expect(calls).toHaveLength(0);
  });
});

describe("CustomerForm (026 FR-011)", () => {
  it("026 FR-011 shows Completa este campo on empty submit instead of format errors", async () => {
    stubApi([]);
    renderWithSession(<CustomerForm />);
    fireEvent.click(await screen.findByRole("button", { name: CREATE_BTN }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Usa solo minúsculas, números/)).toBeNull();
  });
});

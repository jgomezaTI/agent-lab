// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, DEFAULT_PRODUCT_PAIR, page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { RepositoryForm, splitPaths } from "./repository-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const P1 = "22222222-2222-4222-8222-222222222222";
const STAMP = "2026-12-10T00:00:00Z";
const PRODUCTS_PATH = "/api/v1/products";
const SUBMIT_LABEL = "Registrar repositorio";
const ALLOWED_LABEL = "Rutas permitidas (separadas por coma)";
const FORBIDDEN_LABEL = "Rutas prohibidas (separadas por coma)";
const PROD_LABEL = "Rama de producción";
const INTEG_LABEL = "Rama de integración";
const customers = [{ id: C1, slug: "enaex", displayName: "Enaex", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: STAMP, deletedAt: null }];
const product = { id: P1, customerId: C1, slug: "lms", displayName: "LMS", stackType: "moodle5-portal", ...DEFAULT_PRODUCT_PAIR, createdAt: STAMP, deletedAt: null };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function fillValid(): Promise<void> {
  fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
  await screen.findByRole("option", { name: "LMS" });
  fireEvent.change(screen.getByLabelText("Producto"), { target: { value: P1 } });
  fireEvent.input(screen.getByLabelText("URL Git (https)"), { target: { value: "https://github.com/MAS-Consultores/enaex-mcp.git" } });
  fireEvent.input(screen.getByLabelText(FORBIDDEN_LABEL), { target: { value: "secrets, vendor/private" } });
}

async function waitForPostBody(calls: readonly { readonly method: string; readonly body: string }[]): Promise<unknown> {
  await waitFor(() => {
    expect(calls.some((call) => call.method === "POST")).toBe(true);
  });
  const post = calls.find((call) => call.method === "POST");
  return JSON.parse(post?.body ?? "{}");
}

describe("AC-02 repository form (React Hook Form + zodResolver)", () => {
  it("026 FR-011 shows Completa este campo on empty submit and cleared branches", async () => {
    stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RepositoryForm customers={customers} />);
    fireEvent.input(await screen.findByLabelText(PROD_LABEL), { target: { value: "" } });
    fireEvent.input(screen.getByLabelText(INTEG_LABEL), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText("La rama de integración debe ser distinta a la rama de producción.")).toBeNull();
  });

  it("026 N2 disables secret selector with helper hint when user lacks secretos:ver", async () => {
    stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RepositoryForm customers={customers} />, {
      sub: "u1",
      isGlobal: false,
      customerIds: [C1],
      permissions: ["repositorios:crear"],
    });
    const select = await screen.findByLabelText("Secreto para clonar (opcional)");
    expect((select as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText("Necesitas permiso para ver secretos para asignar uno.")).toBeTruthy();
  });

  it("AC-02 splits comma-separated paths", () => {
    expect(splitPaths(" a , b/c ,")).toEqual(["a", "b/c"]);
    expect(splitPaths(["x", 1])).toEqual(["x"]);
    expect(splitPaths(3)).toEqual([]);
  });

  it("AC-02 rejects the same production and integration branch with the es-CL message", async () => {
    const calls = stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RepositoryForm customers={customers} />);
    await fillValid();
    fireEvent.input(screen.getByLabelText(INTEG_LABEL), { target: { value: "master" } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    expect(await screen.findByText("La rama de producción (master) y la rama de integración (testing) deben ser distintas.")).toBeTruthy();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("AC-02 registers an mcp_server repository with master/testing defaults", async () => {
    const calls = stubApi([
      { path: PRODUCTS_PATH, body: page([product]) },
      { method: "POST", path: "/api/v1/repositories", status: 201, body: { id: "r1" } },
    ]);
    renderWithSession(<RepositoryForm customers={customers} />);
    await fillValid();
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    expect(await waitForPostBody(calls)).toMatchObject({
      customerId: C1,
      productId: P1,
      repoRole: "mcp_server",
      productionBranch: "master",
      integrationBranch: "testing",
      forbiddenPaths: ["secrets", "vendor/private"],
    });
  });

  it("024 AC-07 AC-08 AC-10 prefills MCP defaults from customer, toggles allowedPaths for product_app, and sends selected Vault secret", async () => {
    const SECRET_ID = "44444444-4444-4444-8444-444444444444";
    const orgWithDefaults = [
      {
        id: C1,
        slug: "enaex",
        displayName: "Enaex",
        status: "active" as const,
        ...DEFAULT_CUSTOMER_MCP,
        mcpGithubOwner: "MAS-Consultores",
        mcpProductionBranch: "main",
        mcpIntegrationBranch: "develop",
        mcpSecretRefId: SECRET_ID,
        hasMcpSecretRef: true,
        createdAt: STAMP,
        deletedAt: null,
      },
    ];
    const secretItem = {
      id: SECRET_ID,
      customerId: C1,
      name: "gh-enaex",
      providerType: "github_pat",
      secretKeyPath: `/agentlab/dev/enaex/gh-enaex/${SECRET_ID}`,
      allowedHost: "github.com",
      version: 1,
      status: "active",
      lastRotatedAt: null,
      createdAt: STAMP,
    };
    const calls = stubApi([
      { path: PRODUCTS_PATH, body: page([product]) },
      { path: "/api/v1/secrets", body: page([secretItem]) },
      { method: "POST", path: "/api/v1/repositories", status: 201, body: { id: "r2" } },
    ]);
    renderWithSession(
      <RepositoryForm customers={orgWithDefaults} prefill={{ customerId: C1, productId: P1, repoRole: "mcp_server" }} />,
    );
    expect((await screen.findByLabelText<HTMLInputElement>(PROD_LABEL)).value).toBe("main");
    expect(screen.getByLabelText<HTMLInputElement>(INTEG_LABEL).value).toBe("develop");
    expect(screen.queryByLabelText(ALLOWED_LABEL)).toBeNull();
    expect(await screen.findByRole("option", { name: "gh-enaex" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Rol"), { target: { value: "product_app" } });
    expect(await screen.findByLabelText(ALLOWED_LABEL)).toBeTruthy();
    fireEvent.input(screen.getByLabelText(ALLOWED_LABEL), { target: { value: "app/Controller, app/Model" } });
    fireEvent.input(screen.getByLabelText("URL Git (https)"), { target: { value: "https://github.com/MAS-Consultores/enaex-app.git" } });
    fireEvent.input(screen.getByLabelText(FORBIDDEN_LABEL), { target: { value: ".env" } });
    fireEvent.change(screen.getByLabelText("Secreto para clonar (opcional)"), { target: { value: SECRET_ID } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT_LABEL }));
    expect(await waitForPostBody(calls)).toMatchObject({
      customerId: C1,
      productId: P1,
      repoRole: "product_app",
      allowedPaths: ["app/Controller", "app/Model"],
      forbiddenPaths: [".env"],
      secretRefId: SECRET_ID,
    });
  });
});

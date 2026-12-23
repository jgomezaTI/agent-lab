// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi } from "../../../shared/testing/render";
import { RepositoryForm, splitPaths } from "./repository-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const PRODUCTS_PATH = "/api/v1/products";
const SUBMIT_LABEL = "Registrar repositorio";
const P1 = "22222222-2222-4222-8222-222222222222";
const customers = [{ id: C1, slug: "enaex", displayName: "Enaex", status: "active" as const, createdAt: "2026-12-10T00:00:00Z", deletedAt: null }];
const product = { id: P1, customerId: C1, slug: "lms", displayName: "LMS", stackType: "moodle5-portal", createdAt: "2026-12-10T00:00:00Z", deletedAt: null };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function fillValid(): Promise<void> {
  fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
  await screen.findByRole("option", { name: "LMS" });
  fireEvent.change(screen.getByLabelText("Producto"), { target: { value: P1 } });
  fireEvent.input(screen.getByLabelText("URL Git (https)"), { target: { value: "https://github.com/MAS-Consultores/enaex-mcp.git" } });
  fireEvent.input(screen.getByLabelText("Rutas prohibidas (separadas por coma)"), { target: { value: "secrets, vendor/private" } });
}

describe("AC-02 repository form (React Hook Form + zodResolver)", () => {
  it("026 FR-011 shows Completa este campo on empty submit and cleared branches", async () => {
    stubApi([{ path: PRODUCTS_PATH, body: page([product]) }]);
    renderWithSession(<RepositoryForm customers={customers} />);
    fireEvent.input(await screen.findByLabelText("Rama de producción"), { target: { value: "" } });
    fireEvent.input(screen.getByLabelText("Rama de integración"), { target: { value: "" } });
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
    fireEvent.input(screen.getByLabelText("Rama de integración"), { target: { value: "master" } });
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
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST")).toBe(true);
    });
    const post = calls.find((call) => call.method === "POST");
    expect(JSON.parse(post?.body ?? "{}")).toMatchObject({
      customerId: C1,
      productId: P1,
      repoRole: "mcp_server",
      productionBranch: "master",
      integrationBranch: "testing",
      forbiddenPaths: ["secrets", "vendor/private"],
    });
  });
});

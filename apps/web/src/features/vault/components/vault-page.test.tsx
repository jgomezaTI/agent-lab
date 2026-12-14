// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { VaultPage } from "./vault-page";

const VAULT_ROUTE = "/vault";
const SECRETS_PATH = "/api/v1/secrets";
const SECRET_NAME = "enaex-github";
const C1 = "11111111-1111-4111-8111-111111111111";
const RAW = "ghp_" + "x".repeat(36);
const secret = {
  id: "44444444-4444-4444-8444-444444444444",
  customerId: C1,
  name: SECRET_NAME,
  providerType: "github_pat",
  secretKeyPath: "local/enaex/enaex-github",
  allowedHost: "github.com",
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: "2026-12-10T00:00:00Z",
};
const routes: readonly StubRoute[] = [
  { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", createdAt: "x", deletedAt: null }]) },
  { path: SECRETS_PATH, body: page([secret]) },
  { method: "POST", path: SECRETS_PATH + "/" + secret.id + "/test", body: { isOk: true, latencyMs: 3 } },
  { method: "POST", path: SECRETS_PATH + "/" + secret.id + "/rotate", body: { ...secret, version: 2 } },
  { method: "POST", path: SECRETS_PATH, status: 201, body: secret },
];

function createForm(): HTMLElement {
  const section = document.getElementById("create-secret");
  if (section === null) throw new Error("missing creation section");
  return section;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AC-04 secret vault page", () => {
  it("AC-04 the value is write-only: posted once, never rendered back", async () => {
    const calls = stubApi(routes);
    const view = renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    Element.prototype.scrollIntoView = (): void => undefined;
    fireEvent.click(screen.getByRole("button", { name: "Nuevo secreto" }));
    await screen.findAllByRole("option", { name: "Enaex" });
    fireEvent.change(within(createForm()).getByLabelText("Cliente"), { target: { value: C1 } });
    fireEvent.input(screen.getByLabelText("Nombre"), { target: { value: SECRET_NAME } });
    fireEvent.input(screen.getByLabelText("Valor"), { target: { value: RAW } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar secreto" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path === SECRETS_PATH)).toBe(true);
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Valor")).toHaveProperty("value", "");
    });
    expect(view.container.innerHTML).not.toContain(RAW);
  });

  it("N5 the secrets page comes from the URL and an invalid page falls back to the first", async () => {
    const calls = stubApi(routes);
    renderWithSession(<VaultPage />, undefined, "/vault?page=3");
    await waitFor(() => {
      expect(calls.some((call) => call.path.startsWith(SECRETS_PATH) && call.path.includes("page=3"))).toBe(true);
    });
    cleanup();
    const second = stubApi(routes);
    renderWithSession(<VaultPage />, undefined, "/vault?page=abc");
    await waitFor(() => {
      expect(second.some((call) => call.path.startsWith(SECRETS_PATH) && call.path.includes("page=1"))).toBe(true);
    });
  });

  it("AC-04 tests a connection and hides actions without permissions", async () => {
    stubApi(routes);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    fireEvent.pointerDown(await screen.findByRole("button", { name: "Acciones para " + SECRET_NAME }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Probar conexión" }));
    expect(await screen.findByText("Conexión correcta")).toBeTruthy();
    cleanup();
    stubApi(routes);
    renderWithSession(<VaultPage />, VIEWER_SESSION, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revocar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Guardar secreto" })).toBeNull();
  });

  it("019 review rotation lives in the row menu and opens a section with the label above the field", async () => {
    const calls = stubApi(routes);
    const view = renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    expect(screen.queryByLabelText("Nuevo valor")).toBeNull();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Acciones para " + SECRET_NAME }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rotar" }));
    const region = await screen.findByRole("region", { name: "Rotar " + SECRET_NAME });
    fireEvent.input(within(region).getByLabelText("Nuevo valor"), { target: { value: RAW } });
    fireEvent.click(within(region).getByRole("button", { name: "Rotar" }));
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST" && call.path.endsWith("/rotate"))).toBe(true);
    });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "Rotar " + SECRET_NAME })).toBeNull();
    });
    expect(view.container.innerHTML).not.toContain(RAW);
  });
});

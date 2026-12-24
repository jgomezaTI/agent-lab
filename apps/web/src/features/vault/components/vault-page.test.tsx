// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectCleanClose, expectDirtyCloseAsks, openFormDialog, typeInto } from "../../../shared/testing/form-dialog-cases";
import { DEFAULT_CUSTOMER_MCP, page, renderWithSession, stubApi, VIEWER_SESSION, type StubRoute } from "../../../shared/testing/render";
import { ToastHost } from "../../../shared/components/toast";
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
  { path: "/api/v1/clients", body: page([{ id: C1, slug: "enaex", displayName: "Enaex", status: "active", ...DEFAULT_CUSTOMER_MCP, createdAt: "x", deletedAt: null }]) },
  { path: SECRETS_PATH, body: page([secret]) },
  { method: "POST", path: SECRETS_PATH + "/" + secret.id + "/test", body: { isOk: true, latencyMs: 3 } },
  { method: "POST", path: SECRETS_PATH + "/" + secret.id + "/rotate", body: { ...secret, version: 2 } },
  { method: "POST", path: SECRETS_PATH, status: 201, body: secret },
];

const NEW_SECRET = "Nuevo secreto";
const SAVE = "Guardar secreto";
const VALUE = "Valor";
const NEW_VALUE = "Nuevo valor";
const ROTATE = "Rotar";
const ABOUT_BLANK = "about:blank";

async function fillSecret(dialog: HTMLElement): Promise<void> {
  await within(dialog).findAllByRole("option", { name: "Enaex" });
  fireEvent.change(within(dialog).getByLabelText("Cliente"), { target: { value: C1 } });
  fireEvent.input(within(dialog).getByLabelText("Nombre"), { target: { value: SECRET_NAME } });
  fireEvent.input(within(dialog).getByLabelText(VALUE), { target: { value: RAW } });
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
    const dialog = await openFormDialog(NEW_SECRET, NEW_SECRET);
    await fillSecret(dialog);
    expect(within(dialog).getByLabelText(VALUE).getAttribute("type")).toBe("password");
    expect(within(dialog).getByLabelText(VALUE).getAttribute("autocomplete")).toBe("off");
    fireEvent.click(within(dialog).getByRole("button", { name: SAVE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(calls.filter((call) => call.method === "POST" && call.path === SECRETS_PATH)).toHaveLength(1);
    // The dialog is portalled out of the view container: the write-only check looks at the whole document (022 T033).
    expect(document.body.innerHTML).not.toContain(RAW);
    expect(view.container.innerHTML).not.toContain(RAW);
  });

  it("022 AC-06 the secret dialog opens clean: Escape closes it with no confirmation", async () => {
    stubApi(routes);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    await expectCleanClose(await openFormDialog(NEW_SECRET, NEW_SECRET));
  });

  it("022 AC-05 from the empty state the CTA opens the dialog; after the save the CTA is gone and focus lands on the header trigger", async () => {
    const live: StubRoute[] = [routes[0] as StubRoute, { path: SECRETS_PATH, body: page([]) }, { method: "POST", path: SECRETS_PATH, status: 201, body: secret }];
    stubApi(live);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    await waitFor(() => { expect(screen.getAllByRole("button", { name: NEW_SECRET })).toHaveLength(2); });
    const triggers = screen.getAllByRole("button", { name: NEW_SECRET });
    const cta = triggers[1] as HTMLElement;
    fireEvent.click(cta);
    const dialog = await screen.findByRole("dialog", { name: NEW_SECRET });
    await fillSecret(dialog);
    live[1] = { path: SECRETS_PATH, body: page([secret]) };
    fireEvent.click(within(dialog).getByRole("button", { name: SAVE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    expect(cta.isConnected).toBe(false);
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: NEW_SECRET })); });
  });

  it("022 AC-10 a failed save keeps the dialog open with every value, the secret included, and an inline error", async () => {
    stubApi([{ method: "POST", path: SECRETS_PATH, status: 500, body: { type: ABOUT_BLANK, title: "Error", status: 500, instance: SECRETS_PATH, correlationId: "c" } }, ...routes]);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    const dialog = await openFormDialog(NEW_SECRET, NEW_SECRET);
    await fillSecret(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: SAVE }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(within(dialog).getByLabelText<HTMLInputElement>(VALUE).value).toBe(RAW);
    expect(within(dialog).getByLabelText<HTMLInputElement>("Nombre").value).toBe(SECRET_NAME);
    expect(screen.getByRole("dialog", { name: NEW_SECRET })).toBe(dialog);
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
    renderWithSession(<ToastHost><VaultPage /></ToastHost>, undefined, VAULT_ROUTE);
    fireEvent.click(await screen.findByRole("button", { name: `Probar conexión ${SECRET_NAME}` }));
    expect(await screen.findByText(`Conexión verificada para ${SECRET_NAME}.`)).toBeTruthy();
    cleanup();
    stubApi(routes);
    renderWithSession(<VaultPage />, VIEWER_SESSION, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revocar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Guardar secreto" })).toBeNull();
  });

  it("022 AC-16 D-6 Rotar opens a modal titled with the secret's name; one request, the dialog closes and the value is gone", async () => {
    const calls = stubApi(routes);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    expect(screen.queryByLabelText(NEW_VALUE)).toBeNull();
    const dialog = await openRotate();
    expect(within(dialog).getByLabelText<HTMLInputElement>(NEW_VALUE).value).toBe("");
    expect(within(dialog).getByLabelText(NEW_VALUE).getAttribute("type")).toBe("password");
    await typeInto(dialog, NEW_VALUE, RAW);
    fireEvent.click(within(dialog).getByRole("button", { name: ROTATE }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    expect(calls.filter((call) => call.method === "POST" && call.path.endsWith("/rotate"))).toHaveLength(1);
    expect(document.body.innerHTML).not.toContain(RAW);
  });

  it("022 AC-07 a typed value asks before discarding; after Descartar the next open starts empty", async () => {
    stubApi(routes);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    await expectDirtyCloseAsks(await openRotate(), NEW_VALUE);
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    await waitFor(() => { expect(screen.queryByRole("dialog")).toBeNull(); });
    const again = await openRotate();
    expect(within(again).getByLabelText<HTMLInputElement>(NEW_VALUE).value).toBe("");
  });

  it("022 AC-10 Q4 a failed rotation shows the shared problem copy inline and keeps the dialog open", async () => {
    stubApi([{ method: "POST", path: SECRETS_PATH + "/" + secret.id + "/rotate", status: 500, body: { type: ABOUT_BLANK, title: "Error", status: 500, instance: "x", correlationId: "c" } }, ...routes]);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    const dialog = await openRotate();
    await typeInto(dialog, NEW_VALUE, RAW);
    fireEvent.click(within(dialog).getByRole("button", { name: ROTATE }));
    expect(await within(dialog).findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("No se pudo rotar el secreto. Intenta de nuevo.")).toBeNull();
    expect(within(dialog).getByLabelText<HTMLInputElement>(NEW_VALUE).value).toBe(RAW);
  });

  it("024 AC-04 shows the specific es-CL message when revoking a credential bound to customer MCP config", async () => {
    stubApi([
      {
        method: "DELETE",
        path: SECRETS_PATH + "/" + secret.id,
        status: 409,
        body: {
          type: ABOUT_BLANK,
          title: "Conflict",
          status: 409,
          instance: SECRETS_PATH,
          correlationId: "c",
          errors: [{ path: "secretRefId", code: "bound_to_customer_mcp_config", message: "vault.revokeBlockedByCustomerMcp" }],
        },
      },
      ...routes,
    ]);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    fireEvent.click(await screen.findByRole("button", { name: `Revocar ${SECRET_NAME}` }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    expect(await screen.findByText("No se puede revocar: la configuración MCP de la organización usa este secreto.")).toBeTruthy();
  });
  it("025 N8 revoking a secret used by an in-flight provisioning job still says revocation", async () => {
    const conflict = { errors: [{ path: "secretRefId", code: "bound_to_provisioning_job", message: "vault.revokeBlockedByProvisioning" }] };
    stubApi([{ method: "DELETE", path: SECRETS_PATH + "/" + secret.id, status: 409, body: { type: ABOUT_BLANK, title: "Conflict", status: 409, instance: SECRETS_PATH, correlationId: "c", ...conflict } }, ...routes]);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    const revokeButton = await screen.findByRole("button", { name: "Revocar " + SECRET_NAME });
    fireEvent.click(revokeButton);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Revocar" }));
    expect(await screen.findByText("No se puede revocar: hay una creación de repositorio MCP en curso que usa este secreto.")).toBeTruthy();
    expect(screen.queryByText("No se puede rotar: hay una creación de repositorio MCP en curso que usa este secreto.")).toBeNull();
  });

  it("025 B7 the rotation modal says rotation, not revocation, when a provisioning job blocks it", async () => {
    stubApi([
      {
        method: "POST",
        path: SECRETS_PATH + "/" + secret.id + "/rotate",
        status: 409,
        body: {
          type: ABOUT_BLANK,
          title: "Conflict",
          status: 409,
          instance: SECRETS_PATH,
          correlationId: "c",
          errors: [{ path: "secretRefId", code: "bound_to_provisioning_job", message: "vault.revokeBlockedByProvisioning" }],
        },
      },
      ...routes,
    ]);
    renderWithSession(<VaultPage />, undefined, VAULT_ROUTE);
    expect(await screen.findByText(SECRET_NAME)).toBeTruthy();
    const dialog = await openRotate();
    await typeInto(dialog, NEW_VALUE, RAW);
    fireEvent.click(within(dialog).getByRole("button", { name: ROTATE }));
    expect(await within(dialog).findByText("No se puede rotar: hay una creación de repositorio MCP en curso que usa este secreto.")).toBeTruthy();
    expect(within(dialog).queryByText("No se puede revocar: hay una creación de repositorio MCP en curso que usa este secreto.")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Rotar " + SECRET_NAME })).toBeTruthy();
  });

});

async function openRotate(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: `${ROTATE} ${SECRET_NAME}` }));
  return screen.findByRole("dialog", { name: "Rotar " + SECRET_NAME });
}

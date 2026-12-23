// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CUSTOMER_MCP, renderWithSession, stubApi } from "../../../shared/testing/render";
import { SecretForm } from "./secret-form";

const SECRETS_PATH = "/api/v1/secrets";
const SAVE_SECRET_LABEL = "Guardar secreto";
const NAME = "gitlab-token";
const PROVIDER = "generic";
const HOST = "gitlab.mas.cl";
const C1 = "11111111-1111-4111-8111-111111111111";
const customers = [{ id: C1, slug: "enaex", displayName: "Enaex", status: "active" as const, ...DEFAULT_CUSTOMER_MCP, createdAt: "2026-12-10T00:00:00Z", deletedAt: null }];
const created = {
  id: "44444444-4444-4444-8444-444444444444",
  customerId: C1,
  name: NAME,
  providerType: PROVIDER,
  secretKeyPath: "local/enaex/gitlab-token",
  allowedHost: HOST,
  version: 1,
  status: "active",
  lastRotatedAt: null,
  createdAt: "2026-12-10T00:00:00Z",
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function fill(host: string): Promise<void> {
  fireEvent.change(await screen.findByLabelText("Cliente"), { target: { value: C1 } });
  fireEvent.input(screen.getByLabelText("Nombre"), { target: { value: NAME } });
  fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: PROVIDER } });
  fireEvent.input(screen.getByLabelText("Host Git permitido (opcional)"), { target: { value: host } });
  fireEvent.input(screen.getByLabelText("Valor"), { target: { value: "token-value-123" } });
  fireEvent.click(screen.getByRole("button", { name: SAVE_SECRET_LABEL }));
}

describe("AC-04 secret form allowed host", () => {
  it("AC-04 sends the allowed Git host when it is filled", async () => {
    const calls = stubApi([{ method: "POST", path: SECRETS_PATH, status: 201, body: created }]);
    renderWithSession(<SecretForm customers={customers} />);
    await fill(HOST);
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST")).toBe(true);
    });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toMatchObject({ providerType: PROVIDER, allowedHost: HOST });
  });

  it("AC-04 omits the allowed host when it is left empty", async () => {
    const calls = stubApi([{ method: "POST", path: SECRETS_PATH, status: 201, body: { ...created, allowedHost: null } }]);
    renderWithSession(<SecretForm customers={customers} />);
    await fill("");
    await waitFor(() => {
      expect(calls.some((call) => call.method === "POST")).toBe(true);
    });
    expect(JSON.parse(calls[0]?.body ?? "{}")).not.toHaveProperty("allowedHost");
  });

  it("026 FR-011 shows Completa este campo on empty submit instead of format errors", async () => {
    stubApi([]);
    renderWithSession(<SecretForm customers={customers} />);
    fireEvent.click(await screen.findByRole("button", { name: SAVE_SECRET_LABEL }));
    const requiredMessages = await screen.findAllByText("Completa este campo.");
    expect(requiredMessages.length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/Usa solo minúsculas, números/)).toBeNull();
  });

  it("026 AC-05 026 AC-06 026 AC-10 shows specific Spanish validation errors, marks invalid fields and never shows Revisa los campos marcados", async () => {
    stubApi([]);
    renderWithSession(<SecretForm customers={customers} />);
    fireEvent.change(await screen.findByLabelText("Nombre"), { target: { value: "Github_PAT!" } });
    fireEvent.change(screen.getByLabelText("Valor"), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText("Host Git permitido (opcional)"), { target: { value: "https://github.com/org" } });
    fireEvent.click(screen.getByRole("button", { name: SAVE_SECRET_LABEL }));
    expect(await screen.findByText(/Usa solo minúsculas, números/)).toBeTruthy();
    expect(screen.getByText(/Escribe un nombre de host público válido/)).toBeTruthy();
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("Revisa los campos marcados.")).toBeNull();
  });
});

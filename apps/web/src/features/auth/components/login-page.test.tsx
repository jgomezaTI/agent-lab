// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { LoginPage } from "./login-page";
import { SessionGate } from "./session-gate";

const EMAIL = "Correo";
const PASSWORD = "Contraseña";
const SUBMIT = "Ingresar";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function fill(email: string, password: string): Promise<void> {
  fireEvent.input(await screen.findByLabelText(EMAIL), { target: { value: email } });
  fireEvent.input(screen.getByLabelText(PASSWORD), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: SUBMIT }));
}

describe("AC-01 login page", () => {
  it("AC-01 validates with the contract schema before calling the API", async () => {
    const calls = stubApi([]);
    renderWithSession(<LoginPage />, null);
    await fill("no-es-correo", "123");
    expect(await screen.findByText("Ingresa un correo válido.")).toBeTruthy();
    expect(screen.getByText("La contraseña debe tener al menos 8 caracteres.")).toBeTruthy();
    expect(calls).toHaveLength(0);
  });

  it("AC-01 019 AC-11 posts credentials and shows es-CL copy on 401 inside the branded card", async () => {
    const calls = stubApi([{ method: "POST", path: "/api/v1/auth/login", status: 401, body: { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "c" } }]);
    renderWithSession(<LoginPage />, null);
    await fill("admin@agentlab.local", "correct-horse-battery");
    expect(await screen.findByText("Correo o contraseña incorrectos.")).toBeTruthy();
    expect(screen.getByText("AgentLab")).toBeTruthy();
    expect(screen.queryByText("Unauthorized")).toBeNull();
    expect(calls[0]).toMatchObject({ method: "POST", path: "/api/v1/auth/login" });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ email: "admin@agentlab.local", password: "correct-horse-battery" });
  });

  it("AC-01 the session gate shows the login without a session and the console with one", async () => {
    stubApi([]);
    renderWithSession(<SessionGate>{"console"}</SessionGate>, null);
    expect(await screen.findByRole("heading", { name: "Ingresar a AgentLab" })).toBeTruthy();
    cleanup();
    stubApi([{ path: "/api/v1/auth/me", body: { sub: "u1", isGlobal: true, customerIds: [], permissions: [] } }]);
    renderWithSession(<SessionGate>{"console"}</SessionGate>, null);
    await waitFor(() => {
      expect(screen.getByText("console")).toBeTruthy();
    });
  });
});

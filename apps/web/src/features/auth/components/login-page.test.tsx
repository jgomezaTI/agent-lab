// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession, stubApi } from "../../../shared/testing/render";
import { LoginPage } from "./login-page";
import { SessionGate } from "./session-gate";

const EMAIL = "Correo";
const PASSWORD = "Contraseña";
const LOGIN_EMAIL = "admin@agentlab.local";
const LOGIN_PASSWORD = "correct-horse-battery";
const LOGIN_PATH = "/api/v1/auth/login";
const SUBMIT = "Ingresar";
const ARIA_INVALID = "aria-invalid";
const UNAUTHORIZED_BODY = { type: "about:blank", title: "Unauthorized", status: 401, instance: "/x", correlationId: "c" };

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
    const calls = stubApi([{ method: "POST", path: LOGIN_PATH, status: 401, body: UNAUTHORIZED_BODY }]);
    renderWithSession(<LoginPage />, null);
    await fill(LOGIN_EMAIL, LOGIN_PASSWORD);
    expect(await screen.findByText("Correo o contraseña incorrectos.")).toBeTruthy();
    expect(screen.getByText("AgentLab")).toBeTruthy();
    expect(screen.queryByText("Unauthorized")).toBeNull();
    expect(calls[0]).toMatchObject({ method: "POST", path: LOGIN_PATH });
    expect(JSON.parse(calls[0]?.body ?? "{}")).toEqual({ email: LOGIN_EMAIL, password: LOGIN_PASSWORD });
  });

  it("020 AC-16 the brand sits outside the card and a credentials error is danger text linked to the password field", async () => {
    stubApi([{ method: "POST", path: LOGIN_PATH, status: 401, body: UNAUTHORIZED_BODY }]);
    const { container } = renderWithSession(<LoginPage />, null);
    await fill(LOGIN_EMAIL, LOGIN_PASSWORD);
    const error = await screen.findByText("Correo o contraseña incorrectos.");
    expect(error.className).toContain("text-[13px]");
    expect(error.className).toContain("text-danger");
    const password = screen.getByLabelText(PASSWORD);
    expect(password.getAttribute("aria-describedby")).toContain(error.id);
    expect(password.getAttribute(ARIA_INVALID)).toBe("true");
    const brand = screen.getByText("AgentLab");
    expect(container.querySelector("form")?.closest("div")?.contains(brand)).toBe(false);
    expect(screen.getByRole("heading", { level: 1, name: SUBMIT }).className).toContain("text-base");
    expect(screen.getByRole("button", { name: SUBMIT }).className).toContain("h-9 w-full");
  });

  it("AC-01 the session gate shows the login without a session and the console with one", async () => {
    stubApi([]);
    renderWithSession(<SessionGate>{"console"}</SessionGate>, null);
    expect(await screen.findByRole("heading", { name: "Ingresar" })).toBeTruthy();
    cleanup();
    stubApi([{ path: "/api/v1/auth/me", body: { sub: "u1", isGlobal: true, customerIds: [], permissions: [] } }]);
    renderWithSession(<SessionGate>{"console"}</SessionGate>, null);
    await waitFor(() => {
      expect(screen.getByText("console")).toBeTruthy();
    });
  });

  it("026 AC-16 distinguishes 403 origin_rejected from 401 invalid credentials without marking inputs invalid", async () => {
    stubApi([
      {
        method: "POST",
        path: LOGIN_PATH,
        status: 403,
        body: {
          type: "about:blank",
          title: "Forbidden",
          status: 403,
          instance: LOGIN_PATH,
          code: "origin_rejected",
          correlationId: "corr-origin-1",
        },
      },
    ]);
    renderWithSession(<LoginPage />, null);
    fireEvent.change(await screen.findByLabelText(EMAIL), { target: { value: LOGIN_EMAIL } });
    fireEvent.change(screen.getByLabelText(PASSWORD), { target: { value: LOGIN_PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: SUBMIT }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("El servidor rechazó la solicitud por su origen");
    expect(alert.textContent).toContain("corr-origin-1");
    expect(screen.getByLabelText(EMAIL).getAttribute(ARIA_INVALID)).not.toBe("true");
    expect(screen.getByLabelText(PASSWORD).getAttribute(ARIA_INVALID)).not.toBe("true");
  });
});

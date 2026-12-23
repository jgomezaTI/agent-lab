// @vitest-environment jsdom
import { QueryClient } from "@tanstack/query-core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { MfaEnrollmentPage } from "./mfa-enrollment-page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MfaEnrollmentPage (026 AC-01..AC-03)", () => {
  it("026 AC-01 026 AC-02 026 AC-03 shows QR SVG, 3 steps, grouped Base32 with copy, details without otpauth link, and submits 6-digit code", async () => {
    const calls: { url: string; body: string }[] = [];
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      calls.push({ url, body: typeof init?.body === "string" ? init.body : "" });
      if (url.endsWith("/api/v1/auth/mfa/enroll")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ secret: "AAAAAAAAAAAAAAAA", otpauthUri: "otpauth://totp/AgentLab:admin@mas.cl?secret=AAAAAAAAAAAAAAAA" }),
            { status: 201, headers: { "content-type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ csrfToken: "csrf-new" }), { status: 201, headers: { "content-type": "application/json" } }));
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MfaEnrollmentPage />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Generar clave TOTP" }));
    const qr = await screen.findByRole("img", { name: "Código QR para configurar la app autenticadora" });
    expect(qr.getAttribute("width")).toBe("176");
    expect(container.querySelector("[style]")).toBeNull();
    expect(container.querySelector('a[href^="otpauth:"]')).toBeNull();
    expect(screen.getByText("AAAA AAAA AAAA AAAA")).toBeTruthy();
    expect(screen.getByText("¿No puedes escanear? Configuración manual")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Copiar clave" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("AAAAAAAAAAAAAAAA");
    });
    expect(await screen.findByText("Clave copiada.")).toBeTruthy();

    fireEvent.input(screen.getByLabelText("Código de 6 dígitos"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar y activar TOTP" }));

    await waitFor(() => {
      expect(calls.some((call) => call.url.endsWith("/api/v1/auth/mfa/confirm") && call.body.includes("123456"))).toBe(true);
    });
  });
});

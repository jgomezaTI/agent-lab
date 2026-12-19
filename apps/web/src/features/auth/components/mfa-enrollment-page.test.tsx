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

describe("MfaEnrollmentPage", () => {
  it("starts TOTP enrollment, shows secret and otpauth URI, and submits the 6-digit code", async () => {
    const calls: { url: string; body: string }[] = [];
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
    render(
      <QueryClientProvider client={client}>
        <MfaEnrollmentPage />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Generar clave TOTP" }));
    expect(await screen.findByText("AAAAAAAAAAAAAAAA")).toBeTruthy();

    fireEvent.input(screen.getByLabelText("Código de 6 dígitos"), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar y activar TOTP" }));

    await waitFor(() => {
      expect(calls.some((call) => call.url.endsWith("/api/v1/auth/mfa/confirm") && call.body.includes("123456"))).toBe(true);
    });
  });
});

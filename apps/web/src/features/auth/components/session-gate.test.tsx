// @vitest-environment jsdom
import { QueryClient } from "@tanstack/query-core";
import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { SessionGate } from "./session-gate";

const CONTENT = "contenido";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("021 AC-15 session gate loading", () => {
  it("021 AC-15 while /me is pending shows a busy shell skeleton with an sr-only Cargando and no visible Cargando…", () => {
    vi.stubGlobal("fetch", () => new Promise<Response>(() => undefined));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <SessionGate>
          <p>{CONTENT}</p>
        </SessionGate>
      </QueryClientProvider>,
    );
    const shell = container.querySelector("[data-shell-skeleton]");
    expect(shell?.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Cargando").className).toContain("sr-only");
    expect(shell?.querySelector(".w-\\[240px\\]")?.querySelectorAll(".h-9")).toHaveLength(8);
    expect(shell?.querySelectorAll(".h-6, .h-4")).toHaveLength(2);
    expect(container.textContent).not.toContain("…");
    expect(screen.queryByText(CONTENT)).toBeNull();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithSession } from "../shared/testing/render";
import { AppShell } from "./app-shell";

const THEME = "Tema";
const CONTENT = "contenido";
function stubDarkOs(): (() => void)[] {
  const listeners: (() => void)[] = [];
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: true,
    media: query,
    addEventListener: (_type: string, listener: () => void) => {
      listeners.push(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.splice(listeners.indexOf(listener), 1);
    },
  }));
  return listeners;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = "agentlab_ui=; Max-Age=0; Path=/";
  document.documentElement.classList.remove("dark");
});

describe("018 AC-06 one theme state for both shell footers", () => {
  it("018 AC-06 choosing Claro in one footer updates the other and the OS no longer applies dark", async () => {
    const listeners = stubDarkOs();
    renderWithSession(<AppShell items={[]}><p>{CONTENT}</p></AppShell>);
    fireEvent.click(await screen.findByRole("button", { name: "Menú" }));
    expect(await screen.findAllByRole("group", { name: THEME, hidden: true })).toHaveLength(2);
    const lights = screen.getAllByRole<HTMLInputElement>("radio", { name: "Claro", hidden: true });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    const [first, second] = lights;
    if (first === undefined || second === undefined) throw new Error("missing theme radios");
    fireEvent.click(first);
    expect(second.checked).toBe(true);
    for (const listener of [...listeners]) listener();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(listeners).toHaveLength(0);
  });
});

describe("021 AC-16 toast host in the shell", () => {
  it("021 AC-16 the signed-in shell mounts one toast region reachable with F8", async () => {
    stubDarkOs();
    renderWithSession(<AppShell items={[]}><p>{CONTENT}</p></AppShell>);
    expect(await screen.findAllByRole("region", { name: "Avisos (F8)" })).toHaveLength(1);
  });
});

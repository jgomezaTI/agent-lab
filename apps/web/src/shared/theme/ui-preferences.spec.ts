// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { applyTheme, readUiPreferences, resolveDark, serializeUiPreferences } from "./ui-preferences";

describe("018 AC-06 ui preferences cookie", () => {
  it("018 AC-06 defaults to system when the cookie is missing or malformed", () => {
    expect(readUiPreferences(null)).toEqual({ theme: "system" });
    expect(readUiPreferences("agentlab_ui=%7Bbroken")).toEqual({ theme: "system" });
    expect(readUiPreferences("agentlab_ui=%7B%22theme%22%3A%22neon%22%7D")).toEqual({ theme: "system" });
  });

  it("018 AC-06 round-trips a saved theme among other cookies", () => {
    const cookie = serializeUiPreferences({ theme: "dark" }, false).split(";")[0] ?? "";
    expect(readUiPreferences(`csrf=abc; ${cookie}; other=1`)).toEqual({ theme: "dark" });
  });

  it("018 AC-06 writes only the theme with Lax, one year and Secure on https", () => {
    const value = serializeUiPreferences({ theme: "light" }, true);
    expect(value).toContain("Path=/; SameSite=Lax; Max-Age=31536000; Secure");
    expect(decodeURIComponent(value.split(";")[0] ?? "")).toBe('agentlab_ui={"theme":"light"}');
    expect(serializeUiPreferences({ theme: "light" }, false)).not.toContain("Secure");
  });

  it("018 AC-06 resolves dark mode and applies the class and color-scheme", () => {
    expect(resolveDark("system", true)).toBe(true);
    expect(resolveDark("system", false)).toBe(false);
    expect(resolveDark("light", true)).toBe(false);
    const root = document.documentElement;
    applyTheme(true);
    expect(root.classList.contains("dark")).toBe(true);
    expect(root.style.colorScheme).toBe("dark");
    applyTheme(false);
    expect(root.classList.contains("dark")).toBe(false);
  });
});

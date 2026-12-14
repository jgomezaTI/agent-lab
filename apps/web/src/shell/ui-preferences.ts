import { z } from "zod";

/** Theme preference (spec 018 FR-009/FR-010). One non-sensitive cookie; no web storage. */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export interface UiPreferences {
  readonly theme: Theme;
}

export const UI_COOKIE = "agentlab_ui";
const ONE_YEAR_SECONDS = 31_536_000;
const DEFAULTS: UiPreferences = { theme: "system" };
const themeSchema = z.enum(THEMES);
/** The cookie value is always written by serializeUiPreferences, so it is matched as written instead of parsed. */
const ENCODED = /^%7B%22theme%22%3A%22([a-z]+)%22%7D$/;

export function readUiPreferences(cookieHeader: string | null): UiPreferences {
  const raw = (cookieHeader ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${UI_COOKIE}=`));
  if (raw === undefined) return DEFAULTS;
  const parsed = themeSchema.safeParse(ENCODED.exec(raw.slice(UI_COOKIE.length + 1))?.[1]);
  return parsed.success ? { theme: parsed.data } : DEFAULTS;
}

export function serializeUiPreferences(preferences: UiPreferences, isSecure: boolean): string {
  const value = encodeURIComponent(JSON.stringify({ theme: preferences.theme }));
  const flags = `Path=/; SameSite=Lax; Max-Age=${String(ONE_YEAR_SECONDS)}`;
  return `${UI_COOKIE}=${value}; ${flags}${isSecure ? "; Secure" : ""}`;
}

export function resolveDark(theme: Theme, isOsDark: boolean): boolean {
  return theme === "dark" || (theme === "system" && isOsDark);
}

export function applyTheme(isDark: boolean): void {
  const root = document.documentElement;
  root.classList.toggle("dark", isDark);
  root.style.colorScheme = isDark ? "dark" : "light";
}

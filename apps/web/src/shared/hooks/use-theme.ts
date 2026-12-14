import { useCallback, useEffect, useState } from "react";
import { applyTheme, readUiPreferences, resolveDark, serializeUiPreferences, type Theme } from "../../shell/ui-preferences";

function darkQuery(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
}

/** Keeps <html> in sync with the saved theme; follows the OS while the theme is "system". */
export function useTheme(): readonly [Theme, (next: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>(() => readUiPreferences(document.cookie).theme);
  useEffect(() => {
    const media = darkQuery();
    const apply = (): void => {
      applyTheme(resolveDark(theme, media?.matches ?? false));
    };
    apply();
    if (theme !== "system" || media === null) return undefined;
    media.addEventListener("change", apply);
    return () => {
      media.removeEventListener("change", apply);
    };
  }, [theme]);
  const setTheme = useCallback((next: Theme) => {
    document.cookie = serializeUiPreferences({ theme: next }, window.location.protocol === "https:");
    setThemeState(next);
  }, []);
  return [theme, setTheme] as const;
}

import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { SessionGate, useLogout } from "../features/auth";
import { readBrowserLocale, readLocaleCookie, useApplyLocale } from "../i18n/locale";
import { MobileNav, Sidebar } from "./sidebar";
import { ThemeSelect } from "./theme-select";
import type { AppShellProps } from "./types";
import { ToastHost } from "../shared/components/toast";
import { useTheme } from "../shared/hooks/use-theme";
import type { Theme } from "../shared/theme/ui-preferences";

const SUPPORTED_LOCALES = ["es-CL"] as const;

function LogoutButton({ onLogout }: { readonly onLogout: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="justify-start"
      onClick={() => {
        logout.mutate();
        onLogout?.();
      }}
    >
      {t("logout")}
    </Button>
  );
}

interface ShellFooterProps {
  readonly theme: Theme;
  readonly onTheme: (next: Theme) => void;
  readonly onLogout: (() => void) | undefined;
}

/** Rendered twice (desktop sidebar and mobile menu); the theme state lives once in AppShell (review M3). */
function ShellFooter({ theme, onTheme, onLogout }: ShellFooterProps): ReactElement {
  return (
    <>
      <ThemeSelect theme={theme} onChange={onTheme} />
      <LogoutButton onLogout={onLogout} />
    </>
  );
}

export function AppShell({ items, children, onLogout }: AppShellProps): ReactElement {
  const { t } = useTranslation();
  useApplyLocale({
    preference: null,
    cookie: readLocaleCookie(typeof document === "undefined" ? null : document.cookie),
    browser: readBrowserLocale(typeof navigator === "undefined" ? null : navigator.language),
    organizationDefault: "es-CL",
    supported: SUPPORTED_LOCALES,
  });
  const [theme, setTheme] = useTheme();
  const footer = <ShellFooter theme={theme} onTheme={setTheme} onLogout={onLogout} />;
  return (
    <SessionGate>
      <ToastHost>
        <a
          href="#main-content"
          className="sr-only rounded-md bg-background px-3 py-2 text-sm focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50"
        >
          {t("shell.skipToContent")}
        </a>
        <div className="flex min-h-screen bg-background text-foreground">
          <Sidebar items={items} footer={footer} />
          <div className="flex min-w-0 flex-1 flex-col">
            <MobileNav items={items} footer={footer} />
            {children}
          </div>
        </div>
      </ToastHost>
    </SessionGate>
  );
}

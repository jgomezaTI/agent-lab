import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { SessionGate, useLogout } from "../features/auth";
import { readBrowserLocale, readLocaleCookie, useApplyLocale } from "../i18n/locale";
import { MobileNav, Sidebar } from "./sidebar";
import { ThemeSelect } from "./theme-select";
import type { AppShellProps } from "./types";
import { useTheme } from "../shared/hooks/use-theme";

const SUPPORTED_LOCALES = ["es-CL"] as const;

function LogoutButton({ onLogout }: { readonly onLogout: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        logout.mutate();
        onLogout?.();
      }}
    >
      {t("logout")}
    </Button>
  );
}

function ShellFooter({ onLogout }: { readonly onLogout: (() => void) | undefined }): ReactElement {
  const [theme, setTheme] = useTheme();
  return (
    <>
      <ThemeSelect theme={theme} onChange={setTheme} />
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
  const footer = <ShellFooter onLogout={onLogout} />;
  return (
    <SessionGate>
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
    </SessionGate>
  );
}

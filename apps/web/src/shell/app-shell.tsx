import { Link } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { SessionGate, useLogout } from "../features/auth";
import { readBrowserLocale, readLocaleCookie, useApplyLocale } from "../i18n/locale";
import type { AppShellProps } from "./types";

const SUPPORTED_LOCALES = ["es-CL"] as const;

function LogoutButton({ onLogout }: { readonly onLogout: (() => void) | undefined }): ReactElement {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <button
      type="button"
      onClick={() => {
        logout.mutate();
        onLogout?.();
      }}
    >
      {t("logout")}
    </button>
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
  return (
    <SessionGate>
      <div>
        <nav aria-label={t("nav.main")} className="flex gap-4 border-b p-3">
          {items.map((item) => (
            <Link key={item.to} to={item.to}>
              {t(item.labelKey)}
            </Link>
          ))}
          <LogoutButton onLogout={onLogout} />
        </nav>
        {children}
      </div>
    </SessionGate>
  );
}

import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../api/session";
import { SessionContext } from "../session-context";
import { LoginPage } from "./login-page";

/** Without a session (401) the login page replaces the console; tokens stay in HttpOnly cookies. */
export function SessionGate({ children }: { readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const session = useSession();
  if (session.isPending) return <p aria-busy="true">{t("common.loading")}</p>;
  if (session.isError) return <LoginPage />;
  return <SessionContext value={session.data}>{children}</SessionContext>;
}

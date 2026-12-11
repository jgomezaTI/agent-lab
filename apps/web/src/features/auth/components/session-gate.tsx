import type { SessionView } from "@agentlab/contracts/auth";
import { useMemo, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../api/session";
import { AbilityProvider } from "@casl/react";
import { abilityFor } from "../ability";
import { LoginPage } from "./login-page";

function SessionAbility({ session, children }: { readonly session: SessionView; readonly children: ReactNode }): ReactElement {
  const ability = useMemo(() => abilityFor(session), [session]);
  return <AbilityProvider value={ability}>{children}</AbilityProvider>;
}

/** Without a session (401) the login page replaces the console; tokens stay in HttpOnly cookies. The CASL ability mirrors `/me`. */
export function SessionGate({ children }: { readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const session = useSession();
  if (session.isPending) return <p aria-busy="true">{t("common.loading")}</p>;
  if (session.isError) return <LoginPage />;
  return <SessionAbility session={session.data}>{children}</SessionAbility>;
}

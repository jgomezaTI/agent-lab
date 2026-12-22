import type { SessionView } from "@agentlab/contracts/auth";
import { Skeleton } from "@agentlab/ui/components/skeleton";
import { useMemo, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useSession } from "../api/session";
import { AbilityProvider } from "@casl/react";
import { abilityFor } from "../ability";
import { LoginPage } from "./login-page";
import { MfaEnrollmentPage } from "./mfa-enrollment-page";

function SessionAbility({ session, children }: { readonly session: SessionView; readonly children: ReactNode }): ReactElement {
  const ability = useMemo(() => abilityFor(session), [session]);
  return <AbilityProvider value={ability}>{children}</AbilityProvider>;
}

const NAV_BARS = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"] as const;

/** Shell-shaped placeholder while /me answers (spec 021 FR-021): 240 px sidebar with eight 36 px bars and a header with 24/16 px bars. */
function ShellSkeleton(): ReactElement {
  const { t } = useTranslation();
  return (
    <div aria-busy="true" data-shell-skeleton="" className="flex min-h-screen bg-background">
      <span className="sr-only">{t("common.loading")}</span>
      <div aria-hidden="true" className="hidden w-[240px] shrink-0 flex-col gap-1 bg-sidebar p-3 lg:flex">
        {NAV_BARS.map((key) => (
          <Skeleton key={key} className="h-9 w-full" />
        ))}
      </div>
      <div aria-hidden="true" className="flex flex-1 flex-col gap-2 px-4 py-6 md:px-8 md:py-8">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
    </div>
  );
}

/** Without a session (401) the login page replaces the console; tokens stay in HttpOnly cookies. The CASL ability mirrors `/me`. */
export function SessionGate({ children }: { readonly children: ReactNode }): ReactElement {
  const session = useSession();
  if (session.isPending) return <ShellSkeleton />;
  if (session.isError) return <LoginPage />;
  if (session.data.shouldEnrollTotp === true) return <MfaEnrollmentPage />;
  return <SessionAbility session={session.data}>{children}</SessionAbility>;
}

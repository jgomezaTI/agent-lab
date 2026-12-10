import type { SessionView } from "@agentlab/contracts/auth";
import { createContext, useContext } from "react";

export const SessionContext = createContext<SessionView | null>(null);

/** Session of the signed-in user. Only used to hide actions; the API decides with CASL. */
export function useCurrentSession(): SessionView {
  const session = useContext(SessionContext);
  if (session === null) throw new Error("useCurrentSession outside SessionGate");
  return session;
}

export function can(session: SessionView, permission: string): boolean {
  return session.isGlobal || session.permissions.includes(permission);
}

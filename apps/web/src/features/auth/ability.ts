import type { SessionView } from "@agentlab/contracts/auth";
import { createMongoAbility, type MongoAbility } from "@casl/ability";
import { useAbility } from "@casl/react";

/** Subject-less permissions: the action is the `modulo:accion` key the API checks with CASL. */
export type AppAbility = MongoAbility<[string, "all"]>;

const MANAGE_ALL = { action: "manage", subject: "all" } as const;

/** Mirror of `/me` permissions. Only hides actions; the API decides. */
export function abilityFor(session: SessionView): AppAbility {
  if (session.isGlobal) return createMongoAbility<AppAbility>([MANAGE_ALL]);
  return createMongoAbility<AppAbility>(session.permissions.map((permission) => ({ action: permission, subject: "all" })));
}

export function usePermission(permission: string): boolean {
  return useAbility<AppAbility>().can(permission, "all");
}

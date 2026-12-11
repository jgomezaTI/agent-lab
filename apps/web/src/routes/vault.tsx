import { vaultSearchQuery } from "@agentlab/contracts/vault";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/vault")({
  validateSearch: vaultSearchQuery,
  component: lazyRouteComponent(() => import("../features/vault/index")),
});

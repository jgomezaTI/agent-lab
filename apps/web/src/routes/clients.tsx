import { clientsSearchQuery } from "@agentlab/contracts/clients";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/clients")({
  validateSearch: clientsSearchQuery,
  component: lazyRouteComponent(() => import("../features/clients/index")),
});

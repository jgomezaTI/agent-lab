import { integrationsSearchQuery } from "@agentlab/contracts/integrations";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/integrations")({
  validateSearch: integrationsSearchQuery,
  component: lazyRouteComponent(() => import("../features/integrations/index")),
});

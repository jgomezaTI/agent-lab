import { activitySearchQuery } from "@agentlab/contracts/audit";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/activity")({
  validateSearch: activitySearchQuery,
  component: lazyRouteComponent(() => import("../features/audit/index")),
});

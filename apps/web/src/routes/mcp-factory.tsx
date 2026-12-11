import { proposalSearchQuery } from "@agentlab/contracts/mcp-factory";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/mcp-factory")({
  validateSearch: proposalSearchQuery,
  component: lazyRouteComponent(() => import("../features/mcp-factory/index")),
});

import { toolSearchQuery } from "@agentlab/contracts/catalog";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/mcp-tools")({
  validateSearch: toolSearchQuery,
  component: lazyRouteComponent(() => import("../features/mcp-catalog/index")),
});

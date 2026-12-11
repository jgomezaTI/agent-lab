import { proposalSearchQuery } from "@agentlab/contracts/mcp-factory";
import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/approvals")({
  validateSearch: proposalSearchQuery,
  component: lazyRouteComponent(() => import("../features/pr-governance/index")),
});

import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/clients")({
  component: lazyRouteComponent(() => import("../features/clients/index")),
});

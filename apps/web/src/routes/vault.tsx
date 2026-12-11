import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";

export const Route = createFileRoute("/vault")({
  component: lazyRouteComponent(() => import("../features/vault/index")),
});

import { Outlet, createRootRoute } from "@tanstack/react-router";
import { Suspense, type ReactElement } from "react";
import { featureRoutes } from "../feature-routes";
import { AppShell } from "../shell";

function ShellLayout(): ReactElement {
  return (
    <Suspense fallback={null}>
      <AppShell items={featureRoutes}>
        <Outlet />
      </AppShell>
    </Suspense>
  );
}

export const Route = createRootRoute({ component: ShellLayout });

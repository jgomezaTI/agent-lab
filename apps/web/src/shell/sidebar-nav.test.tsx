// @vitest-environment jsdom
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../i18n";
import { featureRoutes } from "../feature-routes";
import { groupItems, SidebarNav } from "./sidebar-nav";

const NAV_NAME = "Navegación principal";
const VAULT_PATH = "/vault";
const VAULT_LABEL = "Bóveda de Secretos";

afterEach(() => {
  cleanup();
});

describe("018 AC-03 sidebar navigation", () => {
  it("021 AC-07 every route names an icon from the central module", () => {
    expect(featureRoutes.map((item) => item.icon)).toEqual(["home", "folder", "lock", "link", "grid", "box", "git-branch", "pulse"]);
  });

  it("018 AC-03 groups the eight entries in order under Inicio and three groups", () => {
    const groups = groupItems(featureRoutes);
    expect(groups.map((group) => group.key)).toEqual([null, "nav.groups.admin", "nav.groups.automation", "nav.groups.audit"]);
    expect(groups.flatMap((group) => group.items).map((item) => item.to)).toEqual(featureRoutes.map((item) => item.to));
  });

  it("020 AC-11 groups sit 16 px apart and each group title is a 24 px row 4 px above its links", async () => {
    const rootRoute = createRootRoute({ component: () => <SidebarNav items={featureRoutes} /> });
    const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ["/"] }) });
    render(<RouterProvider router={router} />);
    const nav = await screen.findByRole("navigation", { name: NAV_NAME });
    expect(nav.className).toContain("gap-4");
    const title = within(nav).getByText("Administración");
    expect(title.className).toContain("h-6");
    expect(title.parentElement?.className).toContain("gap-1");
    expect(nav.querySelector("ul")?.className).toContain("gap-1");
  });

  it("018 AC-03 renders every label visible and marks only the current page", async () => {
    const rootRoute = createRootRoute({ component: () => <SidebarNav items={featureRoutes} /> });
    const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: [VAULT_PATH] }) });
    render(<RouterProvider router={router} />);
    const nav = await screen.findByRole("navigation", { name: NAV_NAME });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Inicio",
      "Clientes y Repositorios",
      VAULT_LABEL,
      "Integraciones",
      "Herramientas MCP",
      "Fábrica MCP",
      "Aprobaciones y PR",
      "Actividad",
    ]);
    expect(links.filter((link) => link.getAttribute("aria-current") === "page").map((link) => link.textContent)).toEqual([VAULT_LABEL]);
    expect(within(nav).getByText("Administración")).toBeTruthy();
  });

  it("021 AC-05 021 AC-14 the current item uses the selected tint and ink, hover the neutral accent, and its icon the brand step", async () => {
    const rootRoute = createRootRoute({ component: () => <SidebarNav items={featureRoutes} /> });
    const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: [VAULT_PATH] }) });
    render(<RouterProvider router={router} />);
    const nav = await screen.findByRole("navigation", { name: NAV_NAME });
    const current = within(nav).getByRole("link", { name: VAULT_LABEL });
    for (const name of ["aria-[current=page]:bg-selected", "aria-[current=page]:text-selected-foreground", "aria-[current=page]:font-medium", "hover:bg-accent", "text-muted-foreground"]) {
      expect(current.className).toContain(name);
    }
    expect(current.className).not.toContain("bg-sidebar-accent");
    const icon = current.querySelector("[data-nav-icon]");
    expect(icon?.className).toContain("group-aria-[current=page]:text-brand-600");
    expect(icon?.className).toContain("dark:group-aria-[current=page]:text-brand-400");
    for (const link of within(nav).getAllByRole("link")) {
      const svg = link.querySelector("svg");
      expect([svg?.getAttribute("width"), svg?.getAttribute("stroke-width"), svg?.getAttribute("aria-hidden")]).toEqual(["16", "1.5", "true"]);
    }
  });
});

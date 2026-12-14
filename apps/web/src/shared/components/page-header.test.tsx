// @vitest-environment jsdom
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { HeaderAction } from "./header-action";
import { PageLayout } from "./page-layout";

function renderInRouter(node: ReactElement): void {
  const rootRoute = createRootRoute({ component: () => node });
  const router = createRouter({ routeTree: rootRoute, history: createMemoryHistory({ initialEntries: ["/"] }) });
  render(<RouterProvider router={router} />);
}

const TITLE = "Bóveda de Secretos";
const DESCRIPTION = "Guarda credenciales.";
const ACTION = "Nuevo secreto";
const FIELD = "Nombre";
const HOME = "Inicio";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
});

describe("018 AC-04 page header", () => {
  it("018 AC-04 renders breadcrumbs ending in the current page, one h1, the description and the action", async () => {
    renderInRouter(
      <PageLayout title={TITLE} description={DESCRIPTION} actions={<HeaderAction label={ACTION} targetId="create-secret" />}>
        <div id="create-secret">
          <input aria-label={FIELD} />
        </div>
      </PageLayout>,
    );
    const crumbs = await screen.findByRole("navigation", { name: "Ruta de navegación" });
    expect(crumbs.textContent).toContain("Inicio");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(TITLE, { selector: "[aria-current=page]" })).toBeTruthy();
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: ACTION }));
    expect(document.activeElement).toBe(screen.getByLabelText(FIELD));
  });

  it("018 AC-04 home shows Inicio as the current crumb and no action slot", async () => {
    renderInRouter(
      <PageLayout title={HOME} description={DESCRIPTION} isHome>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const current = await screen.findByText(HOME, { selector: "[aria-current=page]" });
    expect(current.tagName).toBe("SPAN");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

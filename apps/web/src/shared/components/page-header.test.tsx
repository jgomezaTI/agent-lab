// @vitest-environment jsdom
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import "../../i18n";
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

afterEach(() => {
  cleanup();
});

describe("020 AC-02 AC-03 page layout and header", () => {
  it("020 AC-02 main is capped at 1280 px with 16/32 px gutters, 24/32 px vertical padding and 24 px under the header, 32 px between blocks", async () => {
    renderInRouter(
      <PageLayout icon="lock" title={TITLE} description={DESCRIPTION}>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const main = await screen.findByRole("main");
    for (const token of ["max-w-[1280px]", "mx-auto", "gap-6", "px-4", "md:px-8", "py-6", "md:py-8"]) expect(main.className).toContain(token);
    expect(main.lastElementChild?.className).toContain("gap-8");
  });

  it("020 AC-03 the header is 8 px, a 24/32 px title, 4 px and a 65ch description; actions are 16 px below when stacked and shrink-0 beside", async () => {
    renderInRouter(
      <PageLayout icon="lock" title={TITLE} description={DESCRIPTION} actions={<button type="button">{ACTION}</button>}>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading.className).toContain("text-2xl");
    expect(heading.className).toContain("leading-8");
    expect(heading.closest("header")?.className).toContain("gap-2");
    // 021 FR-011 and review B6: the h1 and the description share a 4 px column that sits beside the icon pill, so they align.
    const column = heading.parentElement;
    expect(column?.className).toContain("gap-1");
    expect(screen.getByText(DESCRIPTION).className).toContain("max-w-[65ch]");
    expect(screen.getByText(DESCRIPTION).parentElement).toBe(column);
    expect(column?.parentElement?.querySelector(":scope > [data-page-icon]")).not.toBeNull();
    const row = column?.parentElement?.parentElement;
    expect(row?.className).toContain("flex-col gap-4 sm:flex-row sm:items-start sm:justify-between");
    expect(screen.getByRole("button", { name: ACTION }).parentElement?.className).toContain("shrink-0");
  });
});

describe("018 AC-04 page header", () => {
  it("018 AC-04 renders breadcrumbs ending in the current page, one h1, the description and the action", async () => {
    renderInRouter(
      <PageLayout icon="lock" title={TITLE} description={DESCRIPTION} actions={<button type="button">{ACTION}</button>}>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const crumbs = await screen.findByRole("navigation", { name: "Ruta de navegación" });
    expect(crumbs.textContent).toContain("Inicio");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByText(TITLE, { selector: "[aria-current=page]" })).toBeTruthy();
    expect(screen.getByText(DESCRIPTION)).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByRole("button", { name: ACTION })).toBeTruthy();
  });

  it("018 AC-04 home shows Inicio as the current crumb and no action slot", async () => {
    renderInRouter(
      <PageLayout icon="lock" title={HOME} description={DESCRIPTION} isHome>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const current = await screen.findByText(HOME, { selector: "[aria-current=page]" });
    expect(current.tagName).toBe("SPAN");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("021 AC-07 page header icon pill", () => {
  it("021 AC-07 the title row starts with a decorative 32 px card pill holding a 16 px muted icon, 12 px before the single h1", async () => {
    renderInRouter(
      <PageLayout icon="lock" title={TITLE} description={DESCRIPTION}>
        <p>{FIELD}</p>
      </PageLayout>,
    );
    const heading = await screen.findByRole("heading", { level: 1 });
    // Review B6: the pill and a title column share the 12 px row; the h1 heads that column.
    const row = heading.parentElement?.parentElement;
    expect(row?.className).toContain("gap-3");
    const pill = row?.firstElementChild;
    expect(pill?.getAttribute("aria-hidden")).toBe("true");
    for (const token of ["size-8", "rounded-lg", "bg-card", "shadow-card", "text-muted-foreground"]) expect(pill?.className).toContain(token);
    expect(pill?.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(heading.nextElementSibling?.textContent).toBe(DESCRIPTION);
  });
});

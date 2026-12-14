# Feature Specification: Page Layout Polish

**Feature Branch**: `020-page-layout-polish`
**Created**: 2026-12-14
**Status**: Implemented on the branch; **pending Javier's approval**: the deviations of the table at the end and the eight baselines (six regenerated, two new). None is approved yet.
**Stack**: `nestjs-react` (web only: `apps/web`; no API, contract, database, route, permission or `packages/ui` change)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, shell, `PageLayout`), `019-linear-style-page-patterns` (tables, filter bar, states, creation sections)
**Input**: Javier, 2026-12-14 15:40 (UTC-3): the layout of each view next to the sidebar "looks bad and unprofessional"; the MCP tools filters put the labels beside each select, misaligned and almost touching the next select, and the empty state is a dashed box with one loose line. Asked for more CSS and a refactor, reviewed against a good UI/UX book.

## Review rubric: Refactoring UI (Wathan and Schoger)

Every change below is judged against these rules, which the front-end reviewer applies:

1. Hierarchy comes from weight and contrast, not from size or labels; labels are the last resort and stay low-emphasis.
2. A fixed spacing scale (4, 8, 12, 16, 24, 32 px) and a fixed type scale (12, 13, 14, 16, 20 px; 28 px for metrics only).
3. More space between groups than inside a group (a label is closer to its control than to the previous field).
4. A maximum width for reading text and forms; tables use the full width.
5. Fewer borders: separate with background tone or space; borders are hairlines.
6. Empty states are designed: a quiet glyph, a title, one sentence and, when allowed, one action.
7. Controls share one height (36 px; 32 px inside table rows).

## Architecture & Modularity Contract

- **No backend change.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL, `routeTree.gen.ts`, URLs, fetch hooks and search schemas stay as they are. `packages/ui` (shadcn-owned, checked by `shadcn:check`) is not edited; sizes are set by class names at the call site.
- **Shared web components** (`apps/web/src/shared/components/`): `PageLayout` and `PageHeader` (refined), `PageSection` and `PageNote` (new), `FilterBar` (one toolbar for every list, now with a search slot), `EmptyState` (redesigned), `DataTable` (surface), `CreateSection`, `Pager`.
- **CSS**: `index.css` gets the hairline default border colour and the `form-stack` utility (form rhythm).
- **No new dependency.**

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Pages that share one frame (Priority: P1)

As an administrator I want every view to start in the same place next to the sidebar, with the same gutters and vertical rhythm, so the panel feels like one product.

**Independent Test**: On the eight pages at 1440 px the h1 starts 32 px from the 240 px sidebar and at the same height on every page.

### User Story 2 - One toolbar for every list (Priority: P1)

As an administrator I want the filters above each list to read as a tidy row: the label above its control, equal controls, equal gaps, and "Limpiar filtros" on the same line.

**Independent Test**: On Herramientas MCP (and Bóveda, Actividad, Fábrica MCP, Aprobaciones) each label is above its 36 px select, the selects share one top edge and are 16 px apart.

### User Story 3 - Empty states that guide (Priority: P1)

As an administrator I want an empty list to show what is missing and what I can do, on a neutral tile without a dashed frame.

**Independent Test**: The Herramientas MCP empty state shows a hidden glyph, the title "Sin herramientas MCP" and the sentence on a tile with no border.

### User Story 4 - Forms that read in groups, a calmer sidebar (Priority: P2)

As an administrator I want a label to sit with its control and fields to be clearly separate, and a sidebar whose edges, active item and footer line up.

### Edge Cases

- A list that is empty after a filter keeps the toolbar visible so "Limpiar filtros" is reachable.
- A select without an "all" choice (the approvals queue) never offers "Todos" and never shows "Limpiar filtros".
- 375 px: toolbar fields stack at full width; no horizontal scroll on any page.
- Dark theme: the tile, hairlines and sidebar keep their tone steps.

## Functional Requirements

- **FR-001**: `PageLayout` MUST wrap the page in a `main` with 16 px gutters (32 px from 768 px), a 1440 px maximum width, 24 px between the header and the body and 32 px between body sections. `PageHeader` MUST show breadcrumbs, a 20 px h1, a description capped at the reading measure and the actions slot.
- **FR-002**: `PageSection` MUST group a heading row (36 px, title left, actions right) and its content 12 px apart; `PageNote` MUST render low-emphasis reading text capped at the prose measure. Toolbar, list and pager of one list are one section.
- **FR-003**: `FilterBar` MUST render each field as a label above a 36 px control (label 13 px, low emphasis), fields 224 px wide (search 256 px) and 16 px apart, bottom-aligned with "Limpiar filtros", which appears only while a filter is active. The MCP tools, Actividad, Bóveda, Fábrica MCP and Aprobaciones lists and the customers search MUST use it.
- **FR-004**: `EmptyState` MUST render a 20 px in-house line glyph (hidden from assistive technology) on a 40 px tile, a title, one sentence and an optional action, on a neutral background with no border. Tables that are empty (repositories, connections, rules, deliveries) MUST show the empty state instead of an empty table.
- **FR-005**: Forms MUST use `form-stack`: 8 px between a label, its control and its error, 24 px between fields, a 36 px control height, a 36 rem maximum width and the same width for inputs and selects.
- **FR-006**: The sidebar MUST keep 240 px with labels and groups, and have a brand row (56 px), a scrolling navigation and a footer set off by a hairline; the nav tiles, the theme control and "Salir" MUST share the same left and right edges; inactive items use secondary text and the current page the accent tile with stronger weight. The content area keeps the `background` tone, different from the sidebar's.
- **FR-007**: The design-policy gate MUST also reject dashed or dotted borders, off-scale type (`text-lg`, `text-2xl`, arbitrary sizes other than 13 and 28 px) and arbitrary pixel spacing in `apps/web/src`; it MUST allow one `aria-hidden` svg in the empty state and reject images there.
- **FR-008**: Controls MUST share heights: inputs, selects and default buttons 36 px; buttons inside table rows 32 px; table rows 40 px (44 px when a row holds a 36 px control).
- **FR-009**: Bare `border` classes MUST draw the hairline token, not `currentColor`.

## Criterios de aceptación

- **AC-01**: Given each of the eight pages at 1440 px, when the layout is measured, then the sidebar is 240 px, `main` starts at the sidebar's edge, the h1 starts 32 px inside it, the h1 has the same top on every page and nothing scrolls sideways.
- **AC-02**: Given the Clientes page, when its sections are measured, then they are 32 px apart; a `PageSection` is a region named by its heading (h2 or h3), actions sit beside the title, and `PageNote` keeps the prose measure and low emphasis.
- **AC-03**: Given the five lists with a toolbar, when it is measured at 1440 px, then each label is above its control and left-aligned with it, the controls share the same top edge and are 16 px apart; "Limpiar filtros" has the controls' height and bottom edge; a field without an all-choice offers no "Todos"; the search field reports typing and counts as an active filter.
- **AC-04**: Given an empty list, when it renders, then it shows the title, the sentence, the action when allowed, an `aria-hidden` svg and no image, on a tile with background and no border, never dashed.
- **AC-05**: Given a creation form, when it is measured, then label-to-control is at most 8 px, control-to-next-label at least twice that, controls are 36 px, inputs and selects have the same width, and the form is at most 576 px wide.
- **AC-06**: Given the sidebar in both themes, when it is measured, then its tone differs from the content, its right border is a 1 px solid line, the first nav tile, the theme control and "Salir" share the same left edge (and the same right edge for "Salir"), and the current page is a 36 px tile with `aria-current`.
- **AC-07**: Given toolbars, forms and the "Limpiar filtros" button, when measured, then selects, inputs and buttons are 36 px tall.
- **AC-08**: Given the design-policy gate, when its self-test runs, then every rule (including dashed borders, type scale, spacing scale and the empty-state svg/image rules) fires on the bad fixtures and none on the good ones, and the live sources pass.
- **AC-09**: Given the eight pages at 1440 px and 375 px in both themes, when they render, then axe reports no violation and 375 px has no horizontal scroll with the h1 16 px from the edge.

## Eventos de bitácora

None. No audit event changes.

## User-Facing Copy

New es-CL keys under `emptyState.*` (titles: "Sin herramientas MCP", "Sin servidores de conocimiento", "Sin propuestas", "Nada por revisar", "Sin resultados", "Sin clientes", "Sin repositorios", "Sin secretos", "Sin conexiones", "Sin reglas", "Sin entregas") and `clients.empty` ("Aún no hay clientes. Crea el primero para empezar."). Existing sentences are kept as the description.

## Success Criteria *(mandatory)*

- **SC-001**: 100% of the lists with filters use `FilterBar`; zero labels sit beside a control.
- **SC-002**: Zero dashed borders, off-scale type sizes or arbitrary pixel spacing in `apps/web/src` (enforced by the gate).
- **SC-003**: axe zero violations on 8 pages x 2 themes x 2 widths.
- **SC-004**: Javier approves the eight baselines as a professional admin panel (**pending**).

## Assumptions

- The data hooks, URLs and search schemas of 014-019 are unchanged.
- Row actions keep the 019 behaviour; only their size and the surface around tables change.

## Deviations and decisions pending Javier

| ID | What changed | Why | Status |
| --- | --- | --- | --- |
| D-1 | The empty state now carries a quiet in-house glyph; the 019 rule "no icon in an empty state" becomes "one `aria-hidden` svg, no image" (`check-design-policy.mjs`, `empty-state-art` split into three rules) | Javier asked for a subtle icon (rubric 6) | **Pending**: needs Javier's explicit OK |
| D-2 | Page title 24 px to 20 px; section titles 18 px to 16 px; content maximum width 1280 to 1440 px; gutters 16/24 px to 16/32 px | Fixed type scale and rhythm (rubric 2) | Pending |
| D-3 | Tables sit on a bordered `card` surface with a tinted header row; row cells padded 4 px vertically | Separate by surface, not by many borders (rubric 5) | Pending |
| D-4 | Brand row gets a 24 px monogram tile ("A") | Aligns the brand with the nav icons | Pending |
| D-5 | Global hairline border colour (`@layer base`): bare `border` classes of `packages/ui` (Card, Badge outline) now use `--border` instead of black | Tailwind 4 defaults to `currentColor`; this was the heavy black frame of the knowledge panel | Pending |
| D-6 | Knowledge servers panel is a `PageSection` (no `Card`); its badges use the `secondary` variant | Fewer borders; same content | Pending |
| D-7 | Empty tables are replaced by the empty state (no header row over nothing); the pager count stays for screen readers only when the total is 0 | Designed empty states | Pending |
| D-8 | Row buttons (Escanear, Sincronizar, Ver) are 32 px outline buttons | One height inside rows | Pending |
| D-9 | The customers search uses `FilterBar` (adds "Limpiar filtros" while text is typed) and shows "Sin clientes" when the list is empty | One toolbar everywhere | Pending |
| D-10 | Eight baselines: **regenerated** table-light, approvals-master-detail-dark, create-section-light, shell-light, shell-dark, home-dashboard-light; **new** mcp-tools-empty-light, clients-dark. home-card is unchanged | The layout changed | **Pending**: not approved |

# Feature Specification: Linear-Style Design Tokens and Admin Panel Shell

**Feature Branch**: `018-linear-style-design-tokens-and-shell`
**Created**: 2026-12-13
**Status**: Draft
**Stack**: `nestjs-react` (web only: `apps/web` + `packages/ui`; no API, contract, database, route or permission change)
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation` (web stack, shell, `packages/ui`), `015`-`017` (the pages that receive the new shell)
**Followed By**: `019-linear-style-page-patterns` (admin page patterns; it consumes the tokens, shell and page header defined here)
**Input**: Refresh the AgentLab web app as a professional, sober **admin panel** for administrators who may not be technical. The owner (Javier Gómez) reviewed eight public references and chose **Linear's visual style** (near-monochrome, sober, sidebar, Inter, very little color). Explicit rejection: the typical "AI-made design" (purple gradients, glassmorphism, glows, decorative emoji, generic shadcn landing look, cards with icons everywhere). This spec delivers the foundation: design tokens, typography, comfortable density, the sidebar shell with breadcrumbs and page header, the admin home dashboard, and the retheme of the shared primitives. Page-level patterns (tables, status, states, forms, detail) are spec 019.

> **Cambio de enfoque 2026-12-13: panel admin.** The first draft (commits `a4ce468`, `fa34e5e`, `977b150`) targeted a developer console: compact density, a `Ctrl/Cmd+K` command palette, `G`-then-letter shortcuts, a collapsible icon rail and monospace data. The owner clarified the product is an admin panel. Kept: the Linear visual style, oklch tokens, light/dark/system, AA contrast, the CSP-safe `/theme-init.js`, `PageLayout` with a single `<main>`, the anti-AI-aesthetic gate, no backend/route/CASL change. Changed: comfortable density (36 px controls), sidebar labels always visible on desktop, breadcrumbs and a page header with title, short description and a visible primary action, a Home dashboard built only from existing endpoints, plain-language copy, monospace only for IDs and technical values. Removed from scope: the command palette, single-key shortcuts and the `cmdk` dependency (kept as a possible future optional spec, D-7). Only the keyboard support that accessibility requires remains.

## Design Reference (public sources, no assets copied)

Only Linear's public writing is used: *How we redesigned the Linear UI (part II)* (2024-03-28), *A calmer interface for a product in motion* (2026-03-12) and *Linear Method*. No logo, icon, screenshot, font file or code is copied; the result is not a clone and is adapted to an admin audience.

| Linear principle (public text) | Requirement in this spec |
| --- | --- |
| Themes from a few variables in a perceptually uniform space (LCH) | Tokens in `oklch`: one neutral ramp plus one accent; FR-001 |
| "Don't compete for attention you haven't earned": navigation recedes | Sidebar is a flat, slightly darker surface; active entry differs by surface, not by a color fill; FR-005 |
| "Structure should be felt, not seen": fewer separators | At most one hairline between adjacent regions; spacing before dividers; FR-004 |
| Fewer, smaller icons; no colored icon backgrounds | 16 px icons only beside sidebar labels and inside icon buttons; none on dashboard cards or headers; FR-011 |
| Inter for text | Inter Variable, weight axis only; FR-003 |
| Clear headers and hierarchy | Breadcrumbs, page title, short description and one primary action per page; FR-006 |

Adapted for admins: density is comfortable rather than compact, every navigation label is visible, every primary task has a visible button, and copy avoids jargon.

## Architecture & Modularity Contract

- **No backend change.** `apps/api`, `packages/contracts` (including the `validateSearch` schemas that live there), Prisma, OpenAPI, CASL, the route tree (`apps/web/src/routeTree.gen.ts`), URLs and search params stay byte-identical. The diff touches only `apps/web/**`, `packages/ui/**`, `scripts/` (one new gate), `package.json` and `pnpm-lock.yaml` (traceability and the font dependency, D-2), `quality-gates.json` (only `OFL-1.1` added to `deps.allowedLicenses`, authorized by the owner on 2026-12-13, D-2) and `specs/018-*`.
- **Token layer** (`apps/web/src/index.css`, the only file allowed to hold literal colors per `mas/no-literal-color` and `scripts/check-colors.mjs`): semantic variables for `:root` (light) and `.dark` through the existing `@theme inline` block; shadcn token names kept.
- **Shell** (`apps/web/src/shell/`): `AppShell` (session gate, locale, layout), `Sidebar`, `Breadcrumbs`, `PageHeader` (title, description, primary action slot), `PageLayout` (the single `<main>` and `<h1>` of a page, plus a polite live region), UI preferences (theme). Navigation is still built from `apps/web/src/feature-routes.ts`; entries gain `groupKey`, `icon` and `descriptionKey`. The shell receives items by props and imports no feature.
- **Home dashboard** (`apps/web/src/features/home/`): its own `api/` layer calls only existing list endpoints with `pageSize=1` to read `Page.total`, plus the existing audit list for recent activity. No new endpoint, field, filter or search param.
- **Primitives** (`packages/ui/src/components/`): retokened by editing variants of the existing shadcn files. No new primitive is required by this spec; no primitive is re-implemented by hand; `packages/ui` stays generic.
- **Fonts**: Inter Variable from the pnpm package `@fontsource-variable/inter` pinned to exactly `5.3.0` (OFL-1.1, no dependencies), bundled by Vite and served from `/assets/`; no CDN. Only the Latin weight-axis file is declared: an own `@font-face` in `index.css` points at the package file `files/inter-latin-wght-normal.woff2` (48 KB, above Vite's 4 KB inline limit, so it is never a `data:` URL); the Latin subset covers es-CL (á, é, í, ó, ú, ñ, ü, ¿, ¡). The deployed CSP (`deploy/web-server.mjs`: `default-src 'self'`, no inline script) allows same-origin fonts and forbids inline scripts (hence `/theme-init.js`).
- **Icons**: `lucide-react` through `apps/web/src/icons/index.ts` (`ui.icons.json` unchanged).
- **Gates**: none relaxed; `scripts/check-design-policy.mjs` added to `pnpm lint` with self-test and fixtures; `verify` gains the 018 traceability line.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clear Navigation with Always-Visible Labels and Page Headers (Priority: P1)

As an administrator, I want a left sidebar where every section is labeled (Inicio, Clientes y Repositorios, Bóveda de Secretos, Integraciones, Herramientas MCP, Fábrica MCP, Aprobaciones y PR, Actividad), breadcrumbs that tell me where I am, and a page header with a title, a one-line explanation and the main action of the page, so I always know where I am and what I can do.

**Why this priority**: The shell frames all eight authenticated pages; admins who are not technical need visible labels and visible actions.

**Independent Test**: Sign in with the mocked API and visit each route in both themes at 1280 px: the sidebar shows eight labeled entries in three groups, exactly one marked `aria-current="page"`; breadcrumbs end with the current page; the header shows the title (the only `h1`), a short description and, for users who hold the matching ability, the primary action button; below 1024 px a "Menú" button opens the sidebar in a dialog.

**Acceptance Scenarios**:

1. **Given** an authenticated session at >= 1024 px, **When** any route is open, **Then** the 240 px sidebar shows all labels (no icon-only rail, no collapse) and marks the current entry.
2. **Given** a page with a create task (for example Clientes y Repositorios), **When** the user holds the create ability, **Then** the header shows the primary button ("Nuevo cliente"); **When** the user does not, **Then** no button is shown and nothing else moves.
3. **Given** a viewport below 1024 px, **When** the page loads, **Then** the sidebar is hidden, a "Menú" button opens it in a dialog, `Esc` closes it and returns focus to the button; at 320 CSS px there is no horizontal page scroll.

---

### User Story 2 - Admin Home Dashboard (Priority: P1)

As an administrator, I want the home page to summarize the platform at a glance (active clients, active secrets, proposals waiting for approval, configured Jira connections, failed Jira deliveries, recent activity) and to offer shortcuts to frequent tasks, so I can see what needs attention without opening every page.

**Why this priority**: It replaces skeleton sample content (RUT/date helpers) with the first useful screen of the admin panel and resolves the former D-9.

**Independent Test**: With the mocked API, open Inicio: each summary card shows the `total` returned by its existing list endpoint (the mock asserts the exact path and query), each card links to its page, recent activity lists the five latest audit events, quick links navigate to the pages; a failing endpoint only affects its own card (inline "No disponible" with "Reintentar"); a user without the read ability does not see that card.

**Acceptance Scenarios**:

1. **Given** the API answers, **When** Inicio loads, **Then** each card shows a label, a large number and a "Ver" link, with no icon, no chart and no trend arrow.
2. **Given** one endpoint fails, **When** Inicio loads, **Then** only that card shows "No disponible" and "Reintentar"; the rest render normally.
3. **Given** a user without the read ability of a section, **When** Inicio loads, **Then** that card and its quick link are not rendered and its endpoint is not called.

---

### User Story 3 - Shared Primitives on the New Tokens, Accessible by Default (Priority: P2)

As a developer building the next page, I want every shared primitive to use the new tokens, comfortable density and radii, with visible focus and reduced-motion support, so new screens look right without per-page styling.

**Why this priority**: 019 and later features inherit these primitives.

**Independent Test**: Playwright computed-style checks of heights, borders, radii and shadows in both themes; axe (with `color-contrast`) on the login page and the eight routes in light and dark; the unit contrast test over `index.css`.

**Acceptance Scenarios**:

1. **Given** the default theme, **When** default, small and large Buttons and an Input render, **Then** their computed heights are 36, 32, 40 and 36 px.
2. **Given** keyboard focus on any interactive element, **When** it matches `:focus-visible`, **Then** a 2 px ring-token outline is visible with at least 3:1 contrast.
3. **Given** `prefers-reduced-motion: reduce`, **When** a dialog or the mobile menu opens, **Then** no transition or animation longer than 10 ms runs.
4. **Given** `forced-colors: active`, **When** a page renders, **Then** borders, focus outlines and the active sidebar entry remain distinguishable.

### Edge Cases

- The preferences cookie is missing, malformed or carries unknown values -> defaults apply (theme "Sistema"); no crash.
- Inter fails to load -> the fallback stack (`system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`) renders without truncating sidebar labels.
- A sidebar label is long -> it wraps to a second line (labels are never truncated on desktop).
- A dashboard endpoint is slow -> that card shows a skeleton number; the page does not wait for all cards.
- A dashboard count is 0 -> the card shows "0" and a guiding line (for example "No hay propuestas por aprobar"), not an error.
- The session expires -> `SessionGate` shows the login page without the sidebar; the theme still applies.
- Two tabs change the theme -> each tab reads the cookie on load only (documented, not a defect).
- Browser zoom 200% / 320 CSS px -> drawer mode; content scrolls inside its own container.
- A page crashes inside the content area -> the sidebar stays usable.

## Clarifications

### Session 2026-12-13 (author decisions under the owner's "most conservative option" rule; see plan.md Decisions)

- Q: Dark as default or toggle? -> A: Three-way switch (Claro / Oscuro / Sistema), default **Sistema** (D-1).
- Q: Where is the preference stored? -> A: One non-sensitive cookie `agentlab_ui`, never `localStorage`.
- Q: Theme before first paint under a CSP without inline scripts? -> A: Same-origin `/theme-init.js`.
- Q: Keyboard support? -> A: Only what accessibility requires: logical tab order, skip link, visible focus, native `Enter`/`Space`, `Esc` to close dialogs and menus, focus restore. No command palette and no custom shortcuts (D-7).
- Q: Can the dashboard show "active/healthy" integrations or trends? -> A: Not without backend fields; it shows configured Jira connections and failed deliveries from existing filters; the rest is D-5.
- Q: New dependencies? -> A: Only `@fontsource-variable/inter@5.3.0` (D-2 resolved 2026-12-13, decidido por Javier: option A, with `OFL-1.1` added to the license allowlist).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `apps/web/src/index.css` MUST define the semantic token set for light (`:root`) and dark (`.dark`) in `oklch`: `background, foreground, card, popover, secondary, muted, muted-foreground, accent (hover surface), border, input, ring, overlay, primary (the single accent), primary-foreground, destructive, destructive-foreground, sidebar, sidebar-accent, selected, danger, success, pending, merged` and one `shadow-popover`. Neutrals use chroma <= 0.012 at one hue; one accent hue with chroma <= 0.16; status colors only for dots and thin marks, never large fills. No gradient, blur, glow or colored shadow.
- **FR-002**: Contrast MUST meet WCAG 2.2 AA in both modes: text >= 4.5:1; non-text indicators (control borders, focus ring, status dots, selected indicator) >= 3:1 on every surface they sit on. A unit test parses `index.css`, converts `oklch` to sRGB and asserts every pair listed in plan.md.
- **FR-003**: Typography MUST use Inter Variable (weight axis, Latin subset, `font-display: swap`) from the pnpm package `@fontsource-variable/inter@5.3.0` (exact pin, Latin weight-axis file only) with the fallback stack above. Scale: 12 px (metadata minimum), 13 px (secondary text), 14 px (body, tables, controls), 16 px (section titles), 24 px (page title); weights 400/500/600. Monospace (system stack) only for IDs, commit SHAs, branch names, error codes, correlation IDs and code/diff text, never for general data. Numbers in tables and dashboard cards use `tabular-nums`. No remote font request.
- **FR-004**: Comfortable density: 4 px grid; control heights 32 px (sm), 36 px (default), 40 px (lg); table rows 40 px (defined in 019); radii 6 px (inputs, buttons, badges), 8 px (cards, dialogs, popovers); 1 px hairline borders; flat surfaces (no shadow on cards, buttons, inputs, tables, sidebar); only popovers, dropdowns and dialogs use `shadow-popover`. Transitions only on color/background/opacity, <= 150 ms. *(Superseded by 021 (DV-1): cards and tables use the `shadow-card` elevation token instead of a flat hairline; popovers/menus `shadow-popover`, dialogs `shadow-dialog`.)*
- **FR-005**: The shell MUST replace the horizontal link bar of `shell/app-shell.tsx` with a 240 px left sidebar, always expanded with visible labels at >= 1024 px (no collapse, no icon-only rail), containing the brand text "AgentLab" (no logo is invented), three groups (Administración: Clientes y Repositorios, Bóveda de Secretos, Integraciones; Automatización: Herramientas MCP, Fábrica MCP, Aprobaciones y PR; Auditoría: Actividad) under a top-level Inicio entry, and a footer with the signed-in user's theme menu (Claro/Oscuro/Sistema) and "Salir". URLs and existing label keys are preserved. Active entry: `sidebar-accent` surface plus `aria-current="page"`. Below 1024 px the sidebar opens from a "Menú" button inside the existing `Dialog`. *(Superseded by 021 (DV-5): the active entry uses the brand `selected` tint (`--sidebar-accent` is an alias of `--selected`).)*
- **FR-006**: `PageLayout` MUST give every authenticated page exactly one `<main id="main-content">` and render `Breadcrumbs` (a `nav` with an accessible name, links for ancestors, the current page as text with `aria-current="page"`) and `PageHeader`: title (the only `h1`, 24 px), a one-sentence description (<= 140 characters, plain es-CL), and an actions slot with at most one primary button plus optional secondary buttons, each gated by the existing ability with `Can`. A "Saltar al contenido" skip link is the first tab stop. 019 may add one breadcrumb level for a detail view through the same component (search param, no new route).
- **FR-007**: Primary header actions (labels in "User-Facing Copy"; the button only appears when the user holds the ability; what it opens is defined in 019): Clientes y Repositorios "Nuevo cliente"; Bóveda de Secretos "Nuevo secreto"; Integraciones "Nueva conexión Jira"; Herramientas MCP "Registrar servidor de conocimiento"; Fábrica MCP "Nueva propuesta"; Aprobaciones y PR none (it is a review queue); Actividad secondary "Exportar" menu (CSV/JSONL, existing links); Inicio none.
- **FR-008**: The Home page MUST become an admin dashboard with summary cards whose numbers come only from existing endpoints (exact requests in plan.md): Clientes activos (customers, `status=active`), Secretos activos (secrets, `status=active`), Propuestas por aprobar (proposals, `status=pending_approval`), Conexiones Jira (connections), Entregas de Jira con error (deliveries, `status=failed`); a "Actividad reciente" list with the five latest audit events (event label, actor, date) and a "Ver toda la actividad" link; and "Tareas frecuentes" links (Nuevo cliente, Nuevo secreto, Revisar aprobaciones, Nueva conexión Jira) that navigate to the page whose header holds that action. Each card: label, number, one guiding line, "Ver" link; no icon, chart, trend or color fill. Each card loads, fails and retries independently; a card whose read ability the user lacks is not rendered and its endpoint is not called. Indicators that would need backend data (health, trends, period comparisons) are not shown (D-5). *(Superseded by 021 (DV-3, DV-6): cards show a 7-day sparkline and a weekly trend badge; Home links are neutral.)*
- **FR-009**: Theme: `light`, `dark`, `system` (default `system`); the `dark` class is set on `<html>` before first paint by a same-origin `/theme-init.js` (no inline script) that reads the cookie and `prefers-color-scheme`; React keeps it in sync, follows OS changes in `system` mode and sets `color-scheme`.
- **FR-010**: The theme preference persists in one cookie `agentlab_ui` (`Path=/; SameSite=Lax; Max-Age=31536000`, `Secure` on HTTPS), zod-validated on read; no identifier, token or personal data; no `localStorage` or `sessionStorage`.
- **FR-011**: Icons: 16 px, stroke 1.5, from `apps/web/src/icons/index.ts`; allowed next to sidebar labels, in the mobile "Menú" button and in icon buttons that already have one (always with an accessible name). None on dashboard cards, page headers, breadcrumbs or empty states.
- **FR-012**: Accessibility: `:focus-visible` outline 2 px `ring`, offset 1 px, never removed; landmarks (`nav` with names for sidebar and breadcrumbs, `main`, `header`); logical tab order; `Esc` closes dialogs and menus with focus restore; `prefers-reduced-motion: reduce` disables non-essential motion globally; `forced-colors` keeps borders and outlines; targets >= 24x24 CSS px (WCAG 2.5.8). No custom global keyboard shortcut is registered.
- **FR-013**: Primitives in `packages/ui` MUST consume only tokens and the FR-004 values: Button variants `default` (accent), `secondary`, `outline`, `ghost`, `destructive`, `link` with sizes sm/default/lg/icon; Input, Textarea, NativeSelect and Select at 36 px with a 1 px `input` border (>= 3:1) and the focus ring; Badge neutral (status tones in 019); Card flat with a hairline border; Dialog and DropdownMenu with `shadow-popover`; Table structure unchanged (rows in 019); Skeleton motion-safe. *(Superseded by 021 (DV-1, DV-5): Card has no border and uses `shadow-card`; Badge variants are soft pills.)*
- **FR-014**: New gate `scripts/check-design-policy.mjs` (in `pnpm lint`, self-test, negative fixtures) MUST fail on gradients (CSS and Tailwind `bg-gradient-*`/`from-*`/`via-*`/`to-*`), `backdrop-blur*`/`backdrop-filter`, `blur-*` glows, `drop-shadow*`, `shadow-md`/`lg`/`xl`/`2xl` and any Extended_Pictographic character in `apps/web/src`, `packages/ui/src` and `apps/web/index.html`. `mas/no-literal-color` and `check-colors.mjs` keep passing (coverage of `packages/ui/src` verified, strengthened if missing).
- **FR-015**: `apps/web/index.html` title becomes "AgentLab" (today "Notas"); the theme-init script is the only other addition (no font preload: the hashed font asset is referenced from CSS and `font-display: swap` avoids invisible text).
- **FR-016**: Copy is plain es-CL for administrators: short sentences, no unexplained jargon in new strings (for example "conexión" instead of "webhook", "credencial" or "secreto" explained in the description). All copy lives in `apps/web/src/locales/es-CL.json`; `i18n:check` green; `t()` never at module scope. Existing page labels from 014–017 are kept unless the owner approves renames (D-6).
- **FR-017**: Visual baselines `shell-light`, `shell-dark` and `home-dashboard-light` in `apps/web/e2e/visual/fidelity-map.json`, generated with `scripts/generate-visual-baseline.mjs` and reviewed by the owner; no other screenshot in tests; no ad hoc screenshot by an agent.
- **FR-018**: `quality-gates.json` `deps.allowedLicenses` MUST gain `OFL-1.1` (and nothing else) in the same PR as the font dependency. Justification: OFL-1.1 is the standard permissive license for fonts; it allows bundling and redistributing the font with the app and only forbids selling the font by itself or reusing its reserved name for modified versions, neither of which applies. Authorized by Javier Gómez on 2026-12-13 (D-2). This is a deliberate allowlist addition, not a relaxed gate: the 30-day age, integrity, semver and lockfile checks of `check-new-deps.mjs` stay unchanged.

### Key Entities

- **UiPreferences**: `{ theme: "light" | "dark" | "system" }` in the `agentlab_ui` cookie; client-only.
- **NavEntry**: a `featureRoutes` item `{ to, labelKey, descriptionKey, groupKey, icon }`.
- **SummaryCard**: `{ labelKey, request (existing endpoint + query), ability, linkTo, emptyHintKey }`; the value is `Page.total`.
- **DesignToken**: a CSS variable with light and dark values and its contrast pairs.

## Criterios de aceptación

- **AC-01**: Given `index.css`, when the contrast unit test evaluates every pair listed in plan.md in light and dark, then text pairs are >= 4.5:1, indicator pairs >= 3:1, and no referenced token is missing.
- **AC-02**: Given the built app, when any route loads, then the computed `font-family` of `body` starts with "Inter Variable", `document.fonts.check('14px "Inter Variable"')` is true, every request is same-origin, the font answers 200 from `/assets/` and is the package's Latin weight-axis file (no other Inter subset is requested on es-CL pages), and no `data:font` URL exists.
- **AC-03**: Given an authenticated session at 1280 px, when each of the eight routes opens in light and dark, then the sidebar is 240 px wide with eight visible labels in the specified order and three groups, exactly one entry has `aria-current="page"`, there is no collapse control, the document has one `main` and one `h1`, and the skip link is the first tab stop; at 1023 px the sidebar is replaced by a "Menú" button whose dialog closes with `Esc` and restores focus; at 320 px there is no horizontal scroll.
- **AC-04**: Given each authenticated page, when it renders, then the breadcrumb `nav` ends with the current page (`aria-current="page"`), the header shows the title, a description of at most 140 characters and the primary action of FR-007 only when the user holds its ability (verified with two mocked abilities: with and without), and at most one primary-variant button exists in the header.
- **AC-05**: Given the mocked API, when Inicio loads, then exactly the endpoint requests listed in plan.md are issued (path and query, `pageSize=1` for counts), each card shows the mocked `total`, "Actividad reciente" shows five events, quick links navigate to the right routes; when one endpoint returns 500, only its card shows "No disponible" with "Reintentar" (which re-issues one request); when the user lacks a read ability, its card is absent and its endpoint is not called; cards contain no `svg`.
- **AC-06**: Given the cookie `agentlab_ui` with `theme=dark`, when the document starts parsing, then `<html>` has class `dark` and `color-scheme: dark` before the first React render; with `theme=system` the class follows an emulated color-scheme change without reload; a malformed cookie yields the defaults.
- **AC-07**: Given the primitives in both themes, when computed styles are read, then Button sm/default/lg heights are 32/36/40 px, Input and Select are 36 px, Card and Table have `box-shadow: none` and a 1 px border, only Dialog and DropdownMenu content have a shadow, and radii equal FR-004.
- **AC-08**: Given the login page and the eight routes in light and dark, when axe runs (with `color-contrast`), then there are zero violations; a keyboard-only run (Tab, Shift+Tab, Enter, Space, Esc) reaches the skip link, every sidebar entry, the header action, the theme menu and "Salir"; the focus outline is >= 2 px; with `reducedMotion: "reduce"` dialog and menu transitions are <= 10 ms; with `forcedColors: "active"` the active entry and focus stay visible; pressing `g` then `c` does not navigate (no custom shortcuts).
- **AC-09**: Given the repository after the change, when `check-design-policy.mjs`, `check-colors.mjs` and `pnpm lint` run, then there is zero hit for gradients, blur/backdrop, drop or large shadows, emoji or literal colors outside `index.css`; the gate's self-test proves each rule.
- **AC-10**: Given the final diff against `main`, then nothing changes under `apps/api`, `packages/contracts`, `prisma`, `apps/web/src/routeTree.gen.ts` or the CASL files; mocked-API payloads of existing tests are unchanged; `pnpm i18n:check` and `pnpm casl` pass; existing tests pass, with markup-only updates listed in tasks.md; `check-new-deps` passes with exactly one new package, `@fontsource-variable/inter@5.3.0` (OFL-1.1, published 2026-07-19), and the only change to `quality-gates.json` is `OFL-1.1` in `deps.allowedLicenses`.
- **AC-11**: Given the opted-in screens `shell-light`, `shell-dark` and `home-dashboard-light`, when the visual config runs with fixed clock, `es-CL`, reduced motion and animations disabled, then the diff ratio is <= 0.01 against owner-approved baselines.

## Eventos de bitácora

None. No backend and no audit event is added; the dashboard only reads existing endpoints that already apply their own authorization.

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Skip link | `shell.skipToContent` | "Saltar al contenido" |
| Brand text | `shell.brand` | "AgentLab" |
| Sidebar groups | `nav.groups.admin` / `nav.groups.automation` / `nav.groups.audit` | "Administración" / "Automatización" / "Auditoría" |
| Mobile menu button | `shell.menu` | "Menú" |
| Breadcrumb landmark | `shell.breadcrumbs` | "Ruta de navegación" |
| Theme menu | `shell.theme.label` / `shell.theme.light` / `shell.theme.dark` / `shell.theme.system` | "Tema" / "Claro" / "Oscuro" / "Sistema" |
| Page descriptions | `pages.home.description` | "Resumen de la plataforma y accesos a las tareas más comunes." |
| | `pages.clients.description` | "Administra los clientes, sus productos y los repositorios asociados." |
| | `pages.vault.description` | "Guarda y controla las credenciales que usan las integraciones." |
| | `pages.integrations.description` | "Conecta proyectos de Jira para recibir solicitudes automáticamente." |
| | `pages.mcpTools.description` | "Revisa las herramientas disponibles para los agentes y su estado." |
| | `pages.mcpFactory.description` | "Pide nuevas herramientas o cambios y sigue su avance." |
| | `pages.approvals.description` | "Revisa y aprueba los cambios antes de publicarlos." |
| | `pages.activity.description` | "Consulta quién hizo qué y cuándo." |
| Header actions | `actions.newClient` / `actions.newSecret` / `actions.newJiraConnection` / `actions.registerKnowledgeServer` / `actions.newProposal` / `actions.export` | "Nuevo cliente" / "Nuevo secreto" / "Nueva conexión Jira" / "Registrar servidor de conocimiento" / "Nueva propuesta" / "Exportar" |
| Dashboard cards | `dashboard.activeClients` / `dashboard.activeSecrets` / `dashboard.pendingApprovals` / `dashboard.jiraConnections` / `dashboard.failedDeliveries` | "Clientes activos" / "Secretos activos" / "Propuestas por aprobar" / "Conexiones Jira" / "Entregas de Jira con error" |
| Dashboard zero hints | `dashboard.hint.noPending` / `dashboard.hint.noFailures` / `dashboard.hint.noClients` | "No hay propuestas por aprobar." / "Todas las entregas se procesaron bien." / "Aún no registras clientes." |
| Dashboard links | `dashboard.view` / `dashboard.recentActivity` / `dashboard.allActivity` / `dashboard.frequentTasks` / `dashboard.reviewApprovals` | "Ver" / "Actividad reciente" / "Ver toda la actividad" / "Tareas frecuentes" / "Revisar aprobaciones" |
| Card unavailable | `dashboard.unavailable` / `states.retry` | "No disponible" / "Reintentar" |
| Existing, unchanged | `nav.main`, `logout`, `nav.*`, page titles | "Navegación principal", "Salir", existing labels |

## Success Criteria *(mandatory)*

- **SC-001**: 100% of the declared contrast pairs pass in both modes; axe reports zero violations on 9 pages x 2 themes.
- **SC-002**: Every shell action (navigate, open the mobile menu, change theme, run the header action, sign out) is reachable with Tab/Enter/Space/Esc only.
- **SC-003**: An administrator finds the main action of each page without scrolling at 1280x800 (header action visible above the fold on all pages that have one).
- **SC-004**: The dashboard issues at most six requests (five counts plus recent activity), all to existing endpoints; initial JS stays within the 500 kB budget.
- **SC-005**: Zero hits of the design-policy gate, zero literal colors outside `index.css`, zero lint suppressions; zero regressions in existing suites.
- **SC-006**: The owner approves the three baselines after a human review ("professional admin panel, not AI-looking" is a human decision).

## Assumptions

- Desktop-first (>= 1024 px) with a functional drawer below; no dedicated mobile design.
- No brand logo exists; text brand only.
- The permission names used to gate cards and header actions are the existing ones (read from the CASL catalog during implementation; none is added).
- The quick links only navigate; opening a form directly would need new search params, which live in contracts and are out of scope.

## Decisiones pendientes del owner

| ID | Question | Conservative default used in this spec | Blocking? / Needed before |
| --- | --- | --- | --- |
| D-1 | Default theme: "Sistema" or dark? | "Sistema" with the three-way switch | No / T010 |
| D-2 | Inter Variable delivery: (A) pnpm dependency `@fontsource-variable/inter` (OFL-1.1, needs `OFL-1.1` in `deps.allowedLicenses`) or (B) vendored woff2 | **Resuelta 2026-12-13, decidido por Javier**: option A. `@fontsource-variable/inter@5.3.0`, the latest version that passes the 30-day gate (npm registry checked 2026-12-13: 5.3.0 published 2026-07-19; 5.3.1 on 2026-12-06 and 5.3.2 on 2026-12-12 are too new). `OFL-1.1` added to `allowedLicenses` is authorized and is task T001 (FR-018). Vendoring is dropped. | Resuelta (was blocking) / T001, T003 |
| D-3 | Accent: indigo hue 272 (Linear-like), slate blue 250, or graphite (no hue) | Hue 272, chroma 0.15 | No / T010 |
| D-4 | Sidebar groups (Administración / Automatización / Auditoría) and text brand "AgentLab" | As in FR-005 | No / T023 |
| D-5 | Dashboard indicators that need backend data and are therefore not shown: integration health ("activas"), trends or period comparisons, items per client, last scan results. Want a later backend spec? | Not shown; only counts from existing filters | No (informative) / — |
| D-6 | Rename existing page labels to plainer language (for example "Bóveda de Secretos" -> "Credenciales", "Aprobaciones y PR" -> "Aprobaciones", "Fábrica MCP" -> "Solicitudes de herramientas")? | Keep current labels; only new copy is plain | No / T027 |
| D-7 | Power-user keyboard (command palette `Ctrl/Cmd+K` with `cmdk`, `G`-then-letter shortcuts) as a separate optional spec later? | Out of scope; nothing installed | No / — |
| D-8 | Dashboard cards for sections the user cannot read: hide (default) or show "Sin acceso" | Hide | No / T040 |
| D-9 | Human sign-off of the three baselines and the token values | Resuelta 2026-12-13 22:39 (decidido por Javier): baselines of the admin shell and dashboard approved | No / T050, T051 |

Blocking decisions remaining: **none** (D-2 resolved 2026-12-13, decidido por Javier).

## Implementation deviations (pendiente de confirmación de Javier)

Recorded 2026-12-13 after implementation and the Revisor Specs review. Each item is the conservative choice; details in tasks.md.

- **T015 (theme switch)**: a labelled native select (Claro/Oscuro/Sistema) in the sidebar footer, not a DropdownMenu. Same options, simpler keyboard use.
- **T020 / FR-011 (icons)**: no icons in the navigation. `lucide-react` is not installed and this spec adds no dependency; FR-011 only allows icons.
- **T028 / FR-007 (header actions)**: header actions focus the existing creation forms until spec 019 replaces them with inline creation sections. Actividad now has its existing export links (CSV, JSONL) as secondary header actions, so FR-007 holds there without backend changes.
- **FR-014 (anti "AI-made" policy)**: the gate covers gradients including from-/via-/to- stops, blur and backdrop, drop and large shadows, and pictographs. Decorative images are not scanned in 018 (019 T003 adds the empty-state rule).
- **Recent activity actor**: the audit API returns only `actorId`. The home shows it as is, or "Usuario <8 caracteres>" for a raw UUID; a display name needs an API change.

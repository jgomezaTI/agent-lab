# Feature Specification: Linear-Style Design Tokens and Application Shell

**Feature Branch**: `018-linear-style-design-tokens-and-shell`
**Created**: 2026-12-13
**Status**: Draft
**Stack**: `nestjs-react` (web only: `apps/web` + `packages/ui`; no API, contract, database or route change)
**Depends On**: `014-mas-nestjs-react-mcp-catalog-foundation` (web stack, shell, `packages/ui`), `015`-`017` (the pages that receive the new shell)
**Followed By**: `019-linear-style-page-patterns` (page-level patterns; it consumes the tokens and shell defined here)
**Input**: Refresh the AgentLab web console so it looks like a professional, sober, dense developer tool. The owner (Javier Gómez) reviewed eight public references (Supabase, Vercel Geist, GitHub Primer, IBM Carbon, GitLab Pajamas, Atlassian, Grafana, Linear) and chose **Linear** as the base: near-monochrome, compact, sidebar navigation, Inter, very little color, keyboard shortcuts. Explicit rejection: the typical "AI-made design" (purple gradients, glassmorphism, glows, decorative emoji, generic shadcn landing look, cards with icons everywhere). This spec delivers the foundation: design tokens, typography, density, the sidebar shell with page header, the command palette with keyboard navigation, and the retheme of the shared primitives. Page-level patterns (tables, status badges, empty/loading/error states, forms, detail and timeline) are spec 019.

## Design Reference (public sources, no assets copied)

The owner picked Linear. Only public writing is used as a reference: the posts *How we redesigned the Linear UI (part II)* (2024-03-28) and *A calmer interface for a product in motion* (2026-03-12), plus *Linear Method*. No Linear logo, icon, screenshot, font file or code is copied, and the result is not a clone. The principles below are translated into testable requirements:

| Linear principle (public text) | Requirement in this spec |
| --- | --- |
| Themes are generated from a few variables in a perceptually uniform space (LCH) instead of dozens of hand-picked colors | Tokens are written in `oklch` (the same idea, supported natively by Tailwind 4 and already used in `index.css`); one neutral ramp plus one accent; FR-001 |
| "Don't compete for attention you haven't earned": navigation recedes, the working area leads | Sidebar is dimmer than content (lower text tier, flat surface), active item differs by surface not by color fill; FR-005 |
| "Structure should be felt, not seen": fewer separators, softer borders | One hairline border between adjacent regions at most; no divider inside a region when spacing does the job; FR-004 |
| Fewer, smaller icons; no colored icon backgrounds | Icons only in the sidebar, palette and toggles; 16 px; none in page content or section headers; FR-011 |
| Inter for text (Inter Display for headings is optional) | Inter Variable, weight axis only; Inter Display not adopted (open question D-2 is only about delivery); FR-003 |
| Compact tabs/headers, high information density | 28/32/36 px controls, 4 px grid, 13-14 px text; FR-004 |
| Keyboard-first | Command palette and navigation shortcuts; FR-006, FR-007 |

## Architecture & Modularity Contract

- **No backend change.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL permissions, the route tree (`apps/web/src/routeTree.gen.ts`), URLs and search params stay byte-identical. The diff of this feature touches only `apps/web/**`, `packages/ui/**`, `scripts/` (one new gate), `package.json`/lockfile (dependencies approved by the owner), and `specs/018-*`.
- **Token layer** (`apps/web/src/index.css`, the only file allowed to hold literal colors per `mas/no-literal-color` and `scripts/check-colors.mjs`): semantic CSS variables for `:root` (light) and `.dark`, mapped to Tailwind through the existing `@theme inline` block. shadcn token names (`--background`, `--foreground`, `--primary`, ...) are kept so every primitive keeps working; new tokens are added next to them.
- **Shell** (`apps/web/src/shell/`): `AppShell` (session gate + locale + layout), `Sidebar`, `PageHeader`, `PageLayout` (the single `<main>` landmark and the single `<h1>` of a page), `CommandPalette` (lazy), navigation shortcuts hook, UI preferences (theme, sidebar state, shortcuts switch). Navigation is still built from `apps/web/src/feature-routes.ts` (the registration point required by the constitution); the file gains `groupKey`, `icon` and `shortcutKey` per entry. Features are not imported by the shell and the shell receives its items by props.
- **Primitives** (`packages/ui/src/components/`): retokened by editing variants of the existing shadcn files (`button, input, label, native-select, select, textarea, badge, card, dialog, dropdown-menu, table, skeleton, form`) and one new primitive, `command`, added with `shadcn add command --yes`. No primitive is re-implemented by hand. `packages/ui` stays generic (no import of contracts, routes or apps).
- **Fonts**: Inter Variable (weight axis) self-hosted from the bundle; no CDN. The deployed CSP (`deploy/web-server.mjs`: `default-src 'self'`, no inline script) allows same-origin fonts and forbids inline scripts, which shapes the theme bootstrap (FR-008).
- **Icons**: `lucide-react` through `apps/web/src/icons/index.ts` (`ui.icons.json` unchanged): no prototype defines another library, so the fallback stays.
- **Gates**: no gate is relaxed. One gate is added (`scripts/check-design-policy.mjs`, wired into `pnpm lint` with a self-test and fixtures like the other `check-*.mjs` scripts), and `package.json` `verify` gains the 018 traceability line.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Calm, Dense Shell with Sidebar Navigation (Priority: P1)

As an AgentLab operator, I want a left sidebar with grouped sections (Inicio, Clientes y Repositorios, Bóveda de Secretos, Herramientas MCP, Fábrica MCP, Aprobaciones y PR, Integraciones, Actividad), a consistent page header and a light/dark theme, so I can move between areas quickly and read data-heavy screens without visual noise.

**Why this priority**: The shell frames all eight authenticated pages; every later visual change depends on it.

**Independent Test**: Sign in with the mocked API, visit each of the eight routes in both themes; verify the sidebar lists the eight entries in order, exactly one carries `aria-current="page"`, the page has one `main` and one `h1`, the sidebar collapses to a 48 px rail and back, and the choice (theme, collapsed) survives a reload.

**Acceptance Scenarios**:

1. **Given** an authenticated session, **When** any route is open, **Then** the left sidebar shows the grouped entries built from `featureRoutes` and the current route is marked.
2. **Given** the sidebar is expanded (240 px), **When** the user presses the collapse button or `Ctrl/Cmd+.`, **Then** it becomes a 48 px icon rail, every entry keeps an accessible name, and the state persists after reload.
3. **Given** the theme is "Sistema", **When** the operating system switches between light and dark, **Then** the app follows without reload.
4. **Given** a viewport below 768 px, **When** the page loads, **Then** the sidebar is hidden and a header button opens it inside a dialog; the page does not scroll horizontally at 320 CSS px.

---

### User Story 2 - Keyboard Navigation and Command Palette (Priority: P1)

As an operator who lives on the keyboard, I want a command palette on `Ctrl/Cmd+K` and `G`-then-letter shortcuts, so I can reach any page and change preferences without the mouse, and I can switch single-key shortcuts off.

**Why this priority**: It is the second defining trait of the chosen reference and replaces the horizontal link bar with a faster path.

**Independent Test**: Press `Ctrl+K` with focus in a text input, type "boveda" and Enter; verify navigation to the vault page and focus restoration on close. Press `g` then `c` outside inputs and verify navigation to `/clients`; turn shortcuts off and verify `g` `c` does nothing while `Ctrl+K` still works.

**Acceptance Scenarios**:

1. **Given** any authenticated page, **When** the user presses `Ctrl+K` or `Cmd+K`, **Then** the palette opens with focus in its search field and lists navigation, preference and session commands, each showing its shortcut.
2. **Given** the palette is open, **When** the user types without accents ("boveda"), **Then** the accented entry "Bóveda de Secretos" matches; `Enter` navigates and `Esc` closes it and returns focus to the previously focused element.
3. **Given** focus is not in an editable control and no dialog is open, **When** the user presses `g` and then `h`, `c`, `v`, `t`, `f`, `a`, `i` or `l` within 1.5 s, **Then** the matching page opens.
4. **Given** single-key shortcuts are switched off from the palette or the sidebar menu, **When** the user types `g` `c`, **Then** nothing happens, and the choice persists.

---

### User Story 3 - Shared Primitives on the New Tokens, Accessible by Default (Priority: P2)

As a developer who builds the next page, I want every shared primitive (button, inputs, select, badge, card, dialog, dropdown, table, skeleton) to use the new tokens, density and radii, with visible focus and reduced-motion support, so new screens look right without per-page styling.

**Why this priority**: 019 and all later features inherit these primitives; accessibility regressions here multiply.

**Independent Test**: Playwright computed-style spec checks control heights, borders, radii and shadows against the tokens in both themes; axe (including `color-contrast`) reports zero violations on the login page and the eight routes in light and dark; a unit test computes WCAG contrast for every declared token pair from `index.css`.

**Acceptance Scenarios**:

1. **Given** the default theme, **When** a default Button, a small Button and an Input render, **Then** their computed heights are 32 px, 28 px and 32 px.
2. **Given** keyboard focus on any interactive element, **When** it receives `:focus-visible`, **Then** a 2 px outline in the ring token is visible with at least 3:1 contrast against its surroundings.
3. **Given** `prefers-reduced-motion: reduce`, **When** the sidebar collapses or a dialog opens, **Then** no transition or animation longer than 10 ms runs.
4. **Given** `forced-colors: active`, **When** a page renders, **Then** borders, focus outlines and the active sidebar item remain distinguishable (no information carried by box-shadow or background alone).

### Edge Cases

- The preferences cookie is missing, malformed or carries unknown values -> defaults apply (theme "system", sidebar expanded, shortcuts on); no crash and no error toast.
- Inter fails to load -> the fallback stack (`system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`) renders without overlap or truncation of the sidebar labels.
- A sidebar label is long -> it truncates with an ellipsis and keeps its full text in the accessible name and `title`.
- The palette is requested while a dialog is open -> the shortcut is ignored (no stacked modals); `Esc` closes only the top layer.
- Focus is in `input`, `textarea`, `select` or a `contenteditable` -> single-key shortcuts never fire; `Ctrl/Cmd+K` does.
- Two tabs change the theme -> each tab reads the cookie on load only; no cross-tab sync (documented, not a defect).
- The session expires -> `SessionGate` shows the login page without the sidebar; the preferences still apply to it (theme).
- Browser zoom 200% / 320 CSS px width -> the shell reflows (drawer mode) and content scrolls inside its own container, not the page.
- A page crashes inside the content area -> the sidebar remains usable.

## Clarifications

### Session 2026-12-13 (author decisions under the owner's "most conservative option" rule; see plan.md Decisions)

- Q: Dark as default or toggle? -> A: Three-way switch (Claro / Oscuro / Sistema) with default **Sistema** (conservative: respects the OS and accessibility settings). Flipping the default to dark is open question D-1.
- Q: Where is the preference stored? -> A: A single non-sensitive cookie `agentlab_ui` (like the locale cookie), never `localStorage`.
- Q: How does the theme apply before first paint under a CSP without inline scripts? -> A: A same-origin `/theme-init.js` loaded by `index.html` (blocking, tiny, no dependency).
- Q: Does the single-key shortcut set comply with WCAG 2.1.4 (Level A)? -> A: Only because it can be turned off; modifier shortcuts are always on.
- Q: New dependencies? -> A: None are assumed. The font and `cmdk` are declared as pending owner decisions D-2 and D-3. Anything else (tooltip, alert-dialog, sidebar primitive) is avoided on purpose.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `apps/web/src/index.css` MUST define the full semantic token set for light (`:root`) and dark (`.dark`) in `oklch`: `background, foreground, card, popover, secondary, muted, muted-foreground, accent (hover surface), border, input, ring, overlay, primary (the single accent), primary-foreground, destructive, destructive-foreground, sidebar, sidebar-accent, selected, danger, success, pending, merged` and a single `shadow-popover`. Neutrals use chroma <= 0.012 at one hue; the accent has one hue and chroma <= 0.16; status colors (`success, danger, pending, merged`) are used only for dots, thin indicators and text-adjacent marks, never as large fills. There is no gradient, no blur, no glow, no colored shadow.
- **FR-002**: Contrast MUST meet WCAG 2.2 AA in both modes: text pairs >= 4.5:1; non-text indicators (control borders, focus ring, status dots, selected indicator) >= 3:1 against every surface they sit on (background, card, hover, selected, sidebar). A unit test parses the tokens from `index.css`, converts `oklch` to sRGB, and asserts every pair listed in plan.md; the same test fails if a token used by a pair is undefined in either mode.
- **FR-003**: Typography MUST use Inter Variable (weight axis 100-900, Latin subset, `font-display: swap`) served from the app bundle, with the fallback stack above; IDs, hashes, secret names, branch names, SHAs, JSON and code use the system monospace stack (`ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace`). Scale: 12 px (metadata, minimum), 13 px (dense data), 14 px (body, controls), 16 px (section title), 20 px (page title); weights 400/500/600 only; numeric table cells use `font-variant-numeric: tabular-nums`. No remote font request is allowed.
- **FR-004**: Density and shape: 4 px spacing grid; control heights 28 px (sm), 32 px (default), 36 px (lg); radii 4 px (inputs, badges), 6 px (buttons, rows), 8 px (dialogs, popovers); borders 1 px hairlines using the `border` token; surfaces are flat (no shadow on cards, buttons, inputs, table, sidebar); the only elevated elements are popovers, dropdowns, palette and dialogs, which use `shadow-popover` (single, low-opacity, neutral). Transitions: color/background/opacity only, <= 150 ms, ease-out.
- **FR-005**: The shell MUST replace the horizontal link bar of `shell/app-shell.tsx` with a left sidebar (240 px expanded, 48 px collapsed) containing: brand name text "AgentLab" (no logo asset exists; none is invented), three groups (Plataforma: Inicio, Clientes y Repositorios, Bóveda de Secretos; MCP: Herramientas MCP, Fábrica MCP, Aprobaciones y PR; Operación: Integraciones, Actividad), and a footer menu (theme, single-key shortcuts switch, "Salir"). Entry order, URLs and labels (existing i18n keys) are preserved; the active entry uses a `sidebar-accent` surface plus `aria-current="page"`, not a color fill. At < 768 px the sidebar is a drawer built on the existing `Dialog` primitive, opened from the page header.
- **FR-006**: `PageHeader` and `PageLayout` MUST give every authenticated page exactly one `<main id="main-content">`, exactly one `<h1>`, an optional description and an actions slot; a "Saltar al contenido" skip link is the first tab stop of the document. The eight pages migrate their existing title row and `<main>` to `PageLayout` without changing their content, data hooks or permissions.
- **FR-007**: The command palette (`cmdk` through the shadcn `command` primitive, loaded lazily) MUST open on `Ctrl+K` / `Cmd+K` from any authenticated page, including from inside inputs; list Navigate (the eight pages), Preferences (theme Claro/Oscuro/Sistema, collapse/expand sidebar, single-key shortcuts on/off) and Session (Salir); match without regard to accents and case; show each command's shortcut; trap focus, close on `Esc` and restore focus. It does not search server data and calls no API.
- **FR-008**: Navigation shortcuts: `G` then one of `H` Inicio, `C` Clientes, `V` Bóveda, `T` Herramientas MCP, `F` Fábrica MCP, `A` Aprobaciones, `I` Integraciones, `L` Actividad within 1.5 s; ignored when a modifier is held, `event.repeat`, focus is editable, or a dialog/palette is open. Always-on modifier shortcuts: `Ctrl/Cmd+K` (palette) and `Ctrl/Cmd+.` (collapse sidebar). Single-key shortcuts MUST be switchable off (WCAG 2.1.4) and default on. Routing uses the existing TanStack Router navigation; no new route.
- **FR-009**: Theme: modes `light`, `dark`, `system` (default `system`); the `dark` class is set on `<html>` before first paint by a same-origin `/theme-init.js` (no inline script, CSP-compatible) that reads the preferences cookie and `prefers-color-scheme`; React keeps it in sync, listens to OS changes in `system` mode, and sets `color-scheme` so native controls and scrollbars match.
- **FR-010**: UI preferences (`theme`, `sidebarCollapsed`, `shortcutsEnabled`) persist in one cookie `agentlab_ui` (`Path=/; SameSite=Lax; Max-Age=31536000`, `Secure` on HTTPS), validated with zod on read; the cookie holds no identifier, token or personal data; `localStorage` and `sessionStorage` are not used.
- **FR-011**: Icons: 16 px, stroke 1.5, from `apps/web/src/icons/index.ts` only; allowed in the sidebar, palette, header toggles and buttons that already have one. No icon is added to page bodies, section headers or empty states.
- **FR-012**: Accessibility: `:focus-visible` outline 2 px `ring`, offset 1 px, never removed; landmarks (`nav aria-label`, `main`, `header`); `aria-current`; `prefers-reduced-motion: reduce` disables non-essential animation and transitions globally (the base layer rule keeps `mas/reduced-motion-animations` satisfied); `forced-colors` keeps borders and outlines; minimum target size 24x24 CSS px (WCAG 2.5.8); the shell is operable by keyboard only.
- **FR-013**: Primitives in `packages/ui` MUST consume only tokens (no literal color, no arbitrary Tailwind color) and the density, radius and shadow values of FR-004: Button variants `default` (accent), `secondary`, `outline`, `ghost`, `destructive`, `link` and sizes sm/default/lg/icon; Input, Textarea, NativeSelect and Select at 32 px with a 1 px `input` border (>= 3:1) and the focus ring; Badge neutral by default (status tones arrive in 019); Card flat with a hairline border; Dialog, DropdownMenu and Command use `shadow-popover`; Table keeps its structure (compact rows arrive in 019); Skeleton animation is disabled under reduced motion.
- **FR-014**: A new gate `scripts/check-design-policy.mjs` (in `pnpm lint`, with self-test and negative fixtures) MUST fail on: `linear-gradient`, `radial-gradient`, `conic-gradient`, Tailwind `bg-gradient-*` / `from-*` / `to-*` / `via-*`, `backdrop-blur*`, `backdrop-filter`, `blur-*` glows, `drop-shadow*`, `shadow-md` / `shadow-lg` / `shadow-xl` / `shadow-2xl`, and any Unicode Extended_Pictographic character, in `apps/web/src`, `packages/ui/src` and `apps/web/index.html`. The existing `mas/no-literal-color` and `check-colors.mjs` gates keep passing, and the plan verifies that `check-colors.mjs` also covers `packages/ui/src` CSS and TSX (strengthen only).
- **FR-015**: The document title in `apps/web/index.html` MUST be "AgentLab" (it currently reads "Notas", a skeleton leftover) and the font, theme-init script and preferences are the only additions to that file.
- **FR-016**: No new user-facing literal outside `apps/web/src/locales/es-CL.json`; `i18n:check` stays green; `t()` is not called at module scope (navigation constants keep `labelKey`).
- **FR-017**: Visual baselines: the screens `shell-light` and `shell-dark` are added to `apps/web/e2e/visual/fidelity-map.json` with baselines generated by the sanctioned `scripts/generate-visual-baseline.mjs` and reviewed by the owner (human visual review); no other screenshot exists in tests and no agent takes an ad hoc screenshot.

### Key Entities

- **UiPreferences**: `{ theme: "light" | "dark" | "system", sidebarCollapsed: boolean, shortcutsEnabled: boolean }` stored in the `agentlab_ui` cookie; client-only, no backend entity.
- **NavEntry**: a `featureRoutes` item: `{ to, labelKey, groupKey, icon, shortcutKey }`.
- **DesignToken**: a named CSS variable with a light and a dark value, a role, and (for text and indicator tokens) the contrast pairs it must satisfy.
- **ShellCommand**: a palette item `{ id, labelKey, groupKey, shortcut?, run }`.

## Criterios de aceptación

- **AC-01**: Given `index.css`, when the contrast unit test evaluates every pair listed in plan.md in light and dark, then text pairs are >= 4.5:1, indicator pairs are >= 3:1, and no referenced token is missing in either mode.
- **AC-02**: Given the built app, when any route loads, then the computed `font-family` of `body` starts with "Inter Variable", `document.fonts.check` is true for `14px "Inter Variable"`, every network request is same-origin (zero requests to another origin), the font file answers 200 from `/assets/`, and no `data:font` URL exists in the CSS (CSP-safe).
- **AC-03**: Given an authenticated session, when each of the eight routes opens in light and dark, then the sidebar lists eight entries in the specified order and three groups, exactly one entry has `aria-current="page"`, the document has one `main` and one `h1`, the skip link is the first tab stop, and the expanded/collapsed widths compute to 240 px and 48 px and persist after reload.
- **AC-04**: Given focus inside a text input, when `Ctrl+K` (and `Meta+K`) is pressed and "boveda" is typed, then "Bóveda de Secretos" is listed, `Enter` navigates to `/vault`, and after `Esc` on a reopened palette focus returns to the previously focused element.
- **AC-05**: Given no editable focus and no open dialog, when `g` then `c` is pressed, then `/clients` opens; when focus is in an input, a modifier is held, shortcuts are switched off, or more than 1.5 s elapse between keys, then nothing happens; the off switch persists after reload and `Ctrl/Cmd+K` still works.
- **AC-06**: Given the cookie `agentlab_ui` with `theme=dark`, when the document starts parsing, then `document.documentElement` has class `dark` and `color-scheme: dark` before the first React render; given `theme=system`, when the emulated color scheme changes, then the class follows without reload; a malformed cookie yields the defaults.
- **AC-07**: Given the primitives rendered in both themes, when computed styles are read, then Button default/sm height are 32/28 px, Input and Select are 32 px, Card and Table have `box-shadow: none` and a 1 px border, only Dialog, DropdownMenu and Command content have a non-none `box-shadow`, and radii equal the FR-004 tokens.
- **AC-08**: Given the login page and the eight authenticated routes in light and dark, when axe runs (including `color-contrast`), then there are zero violations; the first Tab stop shows a focus outline of at least 2 px; with `reducedMotion: "reduce"` the sidebar and dialog transitions compute to <= 10 ms; at 320 CSS px width the page has no horizontal scroll; with `forcedColors: "active"` the active sidebar item and focus ring stay visible.
- **AC-09**: Given the repository after the change, when `node scripts/check-design-policy.mjs`, `node scripts/check-colors.mjs` and `pnpm lint` run, then there is zero hit for gradients, blur/backdrop, drop shadows, large shadows, emoji, literal colors outside `index.css` or hard-coded hex; the new gate's self-test proves each rule with a negative fixture.
- **AC-10**: Given the final diff against `main`, when paths are listed, then nothing changes under `apps/api`, `packages/contracts`, `prisma`, `apps/web/src/routeTree.gen.ts` or the CASL files, request payloads in the mocked-API tests are unchanged, `pnpm i18n:check` and `pnpm casl` stay green, and every existing unit and Playwright test passes (tests that assert the old horizontal nav markup are updated and listed in tasks.md).
- **AC-11**: Given the opted-in visual screens `shell-light` and `shell-dark`, when `pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts` runs with fixed clock, locale `es-CL`, reduced motion and animations disabled, then the diff ratio is <= 0.01 against the baselines approved by the owner.

## Eventos de bitácora

None. This feature has no backend, no audit event and no personal data. UI preferences are client-side and are not audited.

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Skip link | `shell.skipToContent` | "Saltar al contenido" |
| Brand text in the sidebar | `shell.brand` | "AgentLab" |
| Sidebar group: platform | `nav.groups.platform` | "Plataforma" |
| Sidebar group: MCP | `nav.groups.mcp` | "MCP" |
| Sidebar group: operations | `nav.groups.operations` | "Operación" |
| Collapse button | `shell.sidebar.collapse` | "Contraer barra lateral" |
| Expand button | `shell.sidebar.expand` | "Expandir barra lateral" |
| Mobile menu button | `shell.sidebar.open` | "Abrir navegación" |
| Palette trigger / dialog title | `shell.palette.title` | "Paleta de comandos" |
| Palette placeholder | `shell.palette.placeholder` | "Buscar páginas y acciones…" |
| Palette empty | `shell.palette.empty` | "Sin resultados." |
| Palette group: navigate | `shell.palette.navigate` | "Ir a" |
| Palette group: preferences | `shell.palette.preferences` | "Preferencias" |
| Palette group: session | `shell.palette.session` | "Sesión" |
| Theme label | `shell.theme.label` | "Tema" |
| Theme options | `shell.theme.light` / `shell.theme.dark` / `shell.theme.system` | "Claro" / "Oscuro" / "Sistema" |
| Shortcuts switch (on) | `shell.shortcuts.disable` | "Desactivar atajos de una tecla" |
| Shortcuts switch (off) | `shell.shortcuts.enable` | "Activar atajos de una tecla" |
| Shortcuts group label | `shell.shortcuts.label` | "Atajos de teclado" |
| Existing, unchanged | `nav.main`, `logout`, `nav.*` | "Navegación principal", "Salir", existing page labels |

## Success Criteria *(mandatory)*

- **SC-001**: 100% of the declared contrast pairs pass in both modes (minimum ratio recorded in the verify evidence); axe reports zero violations on 9 pages x 2 themes = 18 combinations.
- **SC-002**: Every shell action (navigate, open palette, change theme, collapse, toggle shortcuts, sign out) has a keyboard-only path, verified by Playwright without pointer events.
- **SC-003**: Initial JavaScript stays within the existing 500 kB size budget (`check-size-budget`) with the palette in a lazy chunk; the font adds no JavaScript.
- **SC-004**: Zero hits of the design-policy gate and zero literal colors outside `index.css`; zero lint suppressions added.
- **SC-005**: Zero regressions: existing web unit tests and Playwright specs pass; backend suites are untouched.
- **SC-006**: The owner approves the two opted-in visual baselines after a human review (the acceptance of the "professional, not AI-looking" goal is a human decision, not a metric).

## Assumptions

- The owner runs a desktop browser; the console is desktop-first (>= 1024 px), with a functional drawer below 768 px but no dedicated mobile design.
- There is no brand logo asset in the repository; none is created in this spec.
- The Home page is skeleton sample content; it only receives the new shell and tokens here.
- `Intl` and date formatting helpers are unchanged.

## Decisiones pendientes del owner

| ID | Question | Conservative default used in this spec | Needed before |
| --- | --- | --- | --- |
| D-1 | Default theme: follow the OS ("Sistema") or start in dark? | "Sistema", with the three-way switch | T010 |
| D-2 | Font delivery for Inter Variable. (A) dependency `@fontsource-variable/inter` 5.3.0 (OFL-1.1, published 2026-07-19; 5.3.1 and 5.3.2 are younger than the 30-day gate): needs `OFL-1.1` added to `quality-gates.json` `deps.allowedLicenses`, which is a gate change. (B) vendor the OFL woff2 files into `apps/web/src/assets/fonts/` with the license text: no dependency, no gate change. | (B) until the owner approves (A) and the license-list change | T003 |
| D-3 | Approve the dependency `cmdk` 1.1.1 (MIT, published 2025-03-14; its Radix dependencies are already in the lockfile) through `shadcn add command`? Without it the palette is not built (the shortcuts and the sidebar still are). | Not installed until approved | T002 |
| D-4 | Collapsed-rail labels: native `title` + `aria-label` (no dependency) or add `@radix-ui/react-tooltip` through `shadcn add tooltip`? | Native `title` + `aria-label` | T023 |
| D-5 | Accent: indigo-violet hue 272 (closest to Linear), a slate blue hue 250, or no hue at all (graphite; primary buttons are ink)? | Hue 272, chroma 0.15, used only for primary buttons, links, focus ring and the active indicator | T010 |
| D-6 | Keep the `G`-then-letter shortcuts enabled by default (with the off switch) or ship them off by default? | On by default, switchable | T032 |
| D-7 | Sidebar groups and order (Plataforma / MCP / Operación) and the brand text "AgentLab" without a logo. | As written in FR-005 | T023 |
| D-8 | Collapse shortcut `Ctrl/Cmd+.` (chosen because `\` and `[` need AltGr on es-CL keyboards). | `Ctrl/Cmd+.` | T032 |
| D-9 | What the Home page should become (today it shows sample RUT, date and number helpers). Out of scope here; it only gets the shell. | Unchanged content | 019 |
| D-10 | Human sign-off of the two visual baselines (light and dark shell) and of the token values in plan.md. | Pending review | T050 |

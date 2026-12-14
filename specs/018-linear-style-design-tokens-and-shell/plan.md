# Implementation Plan: Linear-Style Design Tokens and Admin Panel Shell

**Branch**: `018-linear-style-design-tokens-and-shell` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/018-linear-style-design-tokens-and-shell/spec.md`

> **Cambio de enfoque 2026-12-13: panel admin.** This plan replaces the developer-console plan of commit `fa34e5e`: no command palette, no shortcuts, no `cmdk`, comfortable density (36 px controls, 40 px rows), always-labeled sidebar, breadcrumbs and page header with a primary action, and a Home dashboard from existing endpoints. Tokens, contrast, theme, CSP approach and gates are kept.

## Summary

Web-only refresh: oklch tokens with AA contrast, Inter Variable, comfortable density, a 240 px always-labeled sidebar (drawer below 1024 px), breadcrumbs plus a page header (title, description, primary action), a Home admin dashboard reading `Page.total` from existing list endpoints, retokened primitives, and a design-policy gate. No API, contract, route, CASL or database change.

## Technical Context

**Language/Version**: TypeScript 5.x, React 19.3.1
**Primary Dependencies**: Vite 8.3.8, TanStack Router 1.170.46 / Query 5.107.1, Tailwind 4.3.5, shadcn 4.23.0 (new-york, neutral), Radix (dialog, dropdown-menu, label, select, slot; already installed), lucide-react via `icons/index.ts`, i18next (es-CL), CASL
**New dependencies**: `@fontsource-variable/inter` exactly `5.3.0` (OFL-1.1, no transitive dependencies, published 2026-07-19; 5.3.1 and 5.3.2 fail the 30-day gate as of 2026-12-13). `cmdk` and any tooltip package are **not** added.
**Storage**: one client cookie `agentlab_ui` (theme only)
**Testing**: Vitest (unit/component), Playwright + axe (one spec per user story), opted-in visual baselines
**Target Platform**: desktop browsers >= 1024 px, functional drawer below
**Performance Goals**: initial JS <= 500 kB (`.size-limit.json`); dashboard <= 6 requests; one 48 kB Latin woff2 (`font-display: swap`, no preload)
**Constraints**: CSP without inline scripts; no literal colors outside `index.css`; 300 lines/file, 60/function, <= 3 params; no `t()` at module scope; fetch only in feature `api/` or `hooks/`

## Constitution Check

| Gate | Status | Note |
| --- | --- | --- |
| Spec-first, traceability | Pass | AC-01..AC-11 mapped in tasks.md; `check-spec-traceability --spec specs/018-linear-style-design-tokens-and-shell` added to `verify` |
| Modularity (no cross-feature internals) | Pass | Home uses its own `api/` calling existing endpoints with contract schemas; the shell receives nav by props |
| `packages/ui` generic, shadcn not re-implemented | Pass | Variants edited in place; no new primitive |
| No literal colors / design policy | Pass | Colors only in `index.css`; new `check-design-policy.mjs` |
| Accessibility AA | Pass | Contrast test, axe x 18, keyboard-only and forced-colors checks |
| No screenshots except opted-in baselines | Pass | Three baselines, owner-reviewed |
| Dependencies (license, age) | Pass | One package; 5.3.0 is 147 days old on 2026-12-13; OFL-1.1 allowed after T001 |
| No gate relaxed | Pass | `OFL-1.1` added to the license allowlist with explicit owner authorization (2026-12-13, D-2, FR-018); age, integrity and lockfile checks unchanged |

## MAS Stack Validation

`nestjs-react` unchanged. Web conventions from `apps/web/AGENTS.md`: feature folders with `api/`, `hooks/`, `components/`, public `index.ts`; file routes untouched; es-CL only.

## Reutilización

| Need | Reused | New |
| --- | --- | --- |
| Mobile sidebar | `packages/ui` `Dialog` | `Sidebar` composition in `shell/` |
| Theme menu, header secondary menus | `DropdownMenu` | — |
| Header actions | `Button` + existing `Can` | `PageHeader` slot |
| Breadcrumbs | `featureRoutes` labels + TanStack `Link` | `Breadcrumbs` (no shadcn breadcrumb file needed; plain `nav/ol`) |
| Dashboard cards | `Card`, `Skeleton`, `Button` | `SummaryCard` in `features/home/components` |
| Dashboard data | `apiRequest`, `toQuery`, `pageResponseSchema`, contract response schemas | `features/home/api/dashboard.ts` |
| Dates in activity | existing `format.ts` helpers | — |
| Audit event labels | the activity feature's existing es-CL keys (`audit.events.*`), read through `t()` | — |

## Home dashboard requests (only existing endpoints)

| Card | Request | Value | Gate (existing ability) |
| --- | --- | --- | --- |
| Clientes activos | `GET /api/v1/clients?status=active&pageSize=1` | `total` | `clients:ver` |
| Secretos activos | `GET /api/v1/secrets?status=active&pageSize=1` | `total` | `secretos:ver` |
| Propuestas por aprobar | `GET /api/v1/change-proposals?status=pending_approval&pageSize=1` | `total` | `mcp_factory:ver` |
| Conexiones Jira | `GET /api/v1/integrations/jira/connections?pageSize=1` | `total` (configured; there is no enabled/health field, see D-5) | `integraciones:ver` |
| Entregas de Jira con error | `GET /api/v1/integrations/jira/deliveries?status=failed&pageSize=1` | `total` | `integraciones:ver` |
| Actividad reciente | `GET /api/v1/audit-logs?pageSize=5` (default `order=desc` by `at`) | `items` | `auditoria:ver` |

Ability names are taken from the existing CASL usage and re-verified at T040 against the catalog; if a name differs, the existing one wins (no new permission). Query keys are prefixed `["home", ...]`; `staleTime` 30 s; no polling. The Jira connections count uses `pageSize=1` even though the integrations page lists with `MAX_PAGE_SIZE`; both are valid under `paginationQuery`.

## Tokens and contrast (starting values)

Format `oklch(L C H)` in `:root` (light) and `.dark`. Shadcn names are kept; new names are marked *new*.

| Token | Light | Dark |
| --- | --- | --- |
| `background` | `0.985 0.002 265` | `0.17 0.005 265` |
| `foreground` | `0.2 0.01 265` | `0.95 0.004 265` |
| `card` | `1 0 0` | `0.2 0.006 265` |
| `popover` | `1 0 0` | `0.23 0.007 265` |
| `sidebar` *new* | `0.962 0.003 265` | `0.145 0.005 265` |
| `sidebar-accent` *new* | `0.93 0.004 265` | `0.22 0.006 265` |
| `secondary` / `muted` | `0.96 0.003 265` | `0.24 0.006 265` |
| `accent` (hover surface) | `0.955 0.003 265` | `0.22 0.006 265` |
| `selected` *new* | `0.94 0.02 272` | `0.27 0.04 272` |
| `muted-foreground` | `0.45 0.012 265` | `0.72 0.01 265` |
| `border` (decorative) | `0.9 0.004 265` | `0.28 0.007 265` |
| `input` (control border) | `0.6 0.008 265` | `0.56 0.01 265` |
| `ring` | `0.5 0.15 272` | `0.7 0.14 272` |
| `primary` (the one accent) | `0.5 0.15 272` | `0.64 0.15 272` |
| `primary-foreground` | `0.99 0 0` | `0.14 0.01 265` |
| `destructive` / `destructive-foreground` | `0.5 0.19 27` / `0.99 0 0` | `0.56 0.19 27` / `0.98 0 0` |
| `danger` *new* | `0.55 0.19 27` | `0.68 0.17 25` |
| `success` *new* | `0.52 0.12 155` | `0.7 0.15 155` |
| `pending` *new* | `0.62 0.13 75` | `0.8 0.13 80` |
| `merged` *new* | `0.52 0.15 295` | `0.7 0.14 295` |
| `overlay` | `0 0 0 / 0.5` | `0 0 0 / 0.6` |
| `shadow-popover` *new* | `0 4px 12px oklch(0 0 0 / 0.08)` | `0 4px 12px oklch(0 0 0 / 0.4)` |

Border hairlines are decorative separators (WCAG 1.4.11 exempts them); control borders use `input`. Contrast pairs asserted by the AC-01 test (WCAG relative luminance, computed from the proposal above on 2026-12-13; minimum text ratio 4.83, minimum indicator ratio 3.02):

| Id | Pair | Rule | Light | Dark |
| --- | --- | --- | --- | --- |
| P01 | `foreground` on `background` | text 4.5 | 17.34 | 16.52 |
| P02 | `foreground` on `card` | text 4.5 | 18.11 | 15.65 |
| P03 | `foreground` on `popover` | text 4.5 | 18.11 | 14.60 |
| P04 | `foreground` on `sidebar` | text 4.5 | 16.21 | 17.10 |
| P05 | `foreground` on `accent` | text 4.5 | 15.88 | 14.96 |
| P06 | `foreground` on `selected` | text 4.5 | 15.17 | 13.08 |
| P07 | `foreground` on `secondary` | text 4.5 | 16.12 | 14.22 |
| P08 | `foreground` on `sidebar-accent` | text 4.5 | 14.73 | 14.96 |
| P09 | `muted-foreground` on `background` | text 4.5 | 7.13 | 7.71 |
| P10 | `muted-foreground` on `card` | text 4.5 | 7.44 | 7.30 |
| P11 | `muted-foreground` on `popover` | text 4.5 | 7.44 | 6.81 |
| P12 | `muted-foreground` on `sidebar` | text 4.5 | 6.66 | 7.98 |
| P13 | `muted-foreground` on `accent` | text 4.5 | 6.53 | 6.98 |
| P14 | `muted-foreground` on `selected` | text 4.5 | 6.23 | 6.10 |
| P15 | `muted-foreground` on `secondary` | text 4.5 | 6.62 | 6.63 |
| P16 | `muted-foreground` on `sidebar-accent` | text 4.5 | 6.06 | 6.98 |
| P17 | `primary-foreground` on `primary` | text 4.5 | 6.05 | 5.75 |
| P18 | `destructive-foreground` on `destructive` | text 4.5 | 6.44 | 4.83 |
| P19 | `primary` on `background` | text 4.5 | 5.96 | 5.53 |
| P20 | `danger` on `background` | text 4.5 | 5.12 | 6.14 |
| P21 | `primary` on `card` | text 4.5 | 6.23 | 5.23 |
| P22 | `danger` on `card` | text 4.5 | 5.34 | 5.82 |
| P23 | `input` on `background` | indicator 3 | 3.78 | 4.11 |
| P24 | `input` on `card` | indicator 3 | 3.95 | 3.89 |
| P25 | `ring` on `background` | indicator 3 | 5.96 | 7.00 |
| P26 | `ring` on `card` | indicator 3 | 6.23 | 6.63 |
| P27 | `ring` on `sidebar` | indicator 3 | 5.58 | 7.24 |
| P28 | `ring` on `selected` | indicator 3 | 5.22 | 5.54 |
| P29 | `primary` on `sidebar` | indicator 3 | 5.58 | 5.72 |
| P30 | `primary` on `sidebar-accent` | indicator 3 | 5.07 | 5.00 |
| P31 | `primary` on `selected` | indicator 3 | 5.22 | 4.37 |
| P32 | `success` on `background` | indicator 3 | 4.98 | 7.63 |
| P33 | `success` on `card` | indicator 3 | 5.20 | 7.22 |
| P34 | `success` on `accent` | indicator 3 | 4.56 | 6.91 |
| P35 | `success` on `selected` | indicator 3 | 4.35 | 6.04 |
| P36 | `danger` on `background` | indicator 3 | 5.12 | 6.14 |
| P37 | `danger` on `card` | indicator 3 | 5.34 | 5.82 |
| P38 | `danger` on `accent` | indicator 3 | 4.69 | 5.56 |
| P39 | `danger` on `selected` | indicator 3 | 4.47 | 4.86 |
| P40 | `pending` on `background` | indicator 3 | 3.57 | 10.11 |
| P41 | `pending` on `card` | indicator 3 | 3.72 | 9.57 |
| P42 | `pending` on `accent` | indicator 3 | 3.26 | 9.16 |
| P43 | `pending` on `selected` | indicator 3 | 3.12 | 8.00 |
| P44 | `merged` on `background` | indicator 3 | 5.62 | 6.84 |
| P45 | `merged` on `card` | indicator 3 | 5.86 | 6.47 |
| P46 | `merged` on `accent` | indicator 3 | 5.14 | 6.19 |
| P47 | `merged` on `selected` | indicator 3 | 4.91 | 5.41 |
| P48 | `destructive` on `background` | indicator 3 | 6.34 | 3.74 |
| P49 | `input` on `popover` | indicator 3 | 3.95 | 3.63 |
| P50 | `input` on `sidebar-accent` | indicator 3 | 3.21 | 3.72 |
| P51 | `input` on `sidebar` | indicator 3 | 3.54 | 4.25 |
## Density and typography

| Item | Value |
| --- | --- |
| Grid | 4 px |
| Controls | sm 32 px, default 36 px, lg 40 px; icon button 36 x 36 (sm 32) |
| Table rows / header | 40 px / 36 px (applied in 019) |
| Sidebar | 240 px, entry 36 px, group label 12 px uppercase-free, 13 px muted |
| Page header | breadcrumb 13 px, title 24 px/600, description 14 px muted, 24 px gap to content |
| Radii | 6 px controls and badges, 8 px cards/dialogs/popovers |
| Text | 12 / 13 / 14 / 16 / 24 px; weights 400/500/600; `tabular-nums` for numbers |
| Monospace | IDs, SHAs, branch names, error codes, correlation IDs, code/diff only |
| Content width | fluid, max 1280 px, 24 px padding (16 px below 768 px) |

## Decisions

| ID | Decision | Rationale |
| --- | --- | --- |
| Q18-01 | Keep shadcn token names, add `sidebar`, `sidebar-accent`, `selected`, `danger`, `success`, `pending`, `merged`, `shadow-popover` | Primitives keep working |
| Q18-02 | Separate `destructive` (fill) and `danger` (text/dot) | Dark contrast for both |
| Q18-03 | Theme default "Sistema", cookie `agentlab_ui` | Conservative; no storage APIs |
| Q18-04 | `/theme-init.js` in `apps/web/public` | CSP forbids inline scripts |
| Q18-05 | Font from the pnpm package `@fontsource-variable/inter@5.3.0` with an own Latin-only `@font-face` (D-2 option A, resuelta 2026-12-13, decidido por Javier) | Owner choice; versioned and reproducible; Latin covers es-CL; avoids the package's all-subsets CSS |
| Q18-06 | Custom `Sidebar` instead of the shadcn sidebar block | Avoids new Radix packages (tooltip, collapsible) that labels-always-visible no longer needs |
| Q18-07 | No collapse at >= 1024 px; drawer below | Admins need visible labels; simpler state (no persisted collapse) |
| Q18-08 | Comfortable density 32/36/40 controls, 40 px rows | Admin readability; still >= 24 px targets |
| Q18-09 | Breadcrumbs from `featureRoutes` + optional detail crumb passed by the page | No route change; detail crumbs via search param in 019 |
| Q18-10 | `PageHeader` actions slot: one primary + secondaries, each wrapped in `Can` | Visible main task; hidden when not allowed |
| Q18-11 | Dashboard reads `total` with `pageSize=1` from existing endpoints in `features/home/api` | No backend; no cross-feature import |
| Q18-12 | Dashboard cards hidden without ability; endpoint not called | Avoids 403 noise (D-8) |
| Q18-13 | Card failure isolated (one `useQuery` per card) | One failing endpoint does not blank the page |
| Q18-14 | Quick links navigate only | Opening forms by URL would need new search params in contracts |
| Q18-15 | No command palette, no shortcuts, no `cmdk` | Admin focus; WCAG 2.1.4 risk removed (D-7) |
| Q18-16 | Icons only beside nav labels and in icon buttons | Anti-AI aesthetic |
| Q18-17 | `check-design-policy.mjs` with self-test | Enforces the visual rules in CI |
| Q18-18 | Title "AgentLab" | Current "Notas" is a skeleton leftover |
| Q18-19 | Three visual baselines | Human sign-off with minimal screenshots |
| Q18-20 | Home sample helpers (RUT/date demo) removed from the page; helpers stay if used elsewhere | Home becomes the dashboard |

## Project Structure

```text
apps/web/
  package.json                       # + @fontsource-variable/inter 5.3.0 (exact pin)
  index.html                         # title, /theme-init.js
  public/theme-init.js               # new
  src/index.css                      # tokens, density, reduced motion, forced colors
  src/feature-routes.ts              # + groupKey, icon, descriptionKey
  src/shell/
    app-shell.tsx                    # sidebar layout
    sidebar.tsx, sidebar-nav.tsx     # new
    mobile-nav.tsx                   # new (Dialog)
    breadcrumbs.tsx                  # new
    page-header.tsx                  # new
    page-layout.tsx                  # new (single main + h1 + live region)
    ui-preferences.ts, theme-menu.tsx  # new
  src/features/home/
    api/dashboard.ts                 # new
    components/summary-card.tsx, recent-activity.tsx, frequent-tasks.tsx  # new
    home-page.tsx                    # rewritten
  src/locales/es-CL.json
  e2e/shell.spec.ts, e2e/home-dashboard.spec.ts, e2e/primitives.spec.ts  # new
  e2e/visual/fidelity-map.json       # + 3 screens
packages/ui/src/components/*.tsx     # variants retokened
scripts/check-design-policy.mjs (+ fixtures, self-test)
quality-gates.json                   # + OFL-1.1 in deps.allowedLicenses (T001, authorized 2026-12-13)
pnpm-lock.yaml
```

## Language Strings

All new keys are listed in spec "User-Facing Copy". Plain es-CL; `labelKey`/`descriptionKey` resolved in render.

## Complexity Tracking

None. Removing the palette, shortcuts and collapse reduced the surface (no `cmdk`, no key handler, no persisted collapse state).

## Owner confirmations

See spec "Decisiones pendientes del owner". Blocking: none. D-2 resuelta 2026-12-13, decidido por Javier: option A (pnpm package 5.3.0 + `OFL-1.1` in the allowlist).

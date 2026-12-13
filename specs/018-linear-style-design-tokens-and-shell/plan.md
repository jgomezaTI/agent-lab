# Implementation Plan: Linear-Style Design Tokens and Application Shell

**Branch**: `018-linear-style-design-tokens-and-shell` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/018-linear-style-design-tokens-and-shell/spec.md`; owner choice of Linear as the visual base (2026-12-13) after the reference review (Supabase, Geist, Primer, Carbon, Pajamas, Atlassian, Grafana, Linear).

## Summary

Web-only refresh of the console foundation. Nothing in the API, contracts, database, routes or permissions changes.

1. **Tokens** in `apps/web/src/index.css`: one neutral ramp (hue 265, chroma <= 0.012), one accent (hue 272, chroma 0.15), four status colors used only for dots and thin marks, a single popover shadow, 4/6/8 px radii, light and dark. Values below are the starting proposal; the contrast test (AC-01) is the authority and may move a lightness by at most 0.02 per token.
2. **Typography**: Inter Variable (weight axis, Latin subset) self-hosted, system monospace for IDs and data, a 12/13/14/16/20 scale, tabular numerals in data.
3. **Shell**: `AppShell` becomes sidebar + content. Sidebar (240/48 px, three groups, footer menu with theme, shortcuts switch and sign out), `PageHeader` + `PageLayout` (one `main`, one `h1`, skip link), drawer below 768 px on the existing `Dialog`.
4. **Keyboard**: lazy command palette (`cmdk` via `shadcn add command`, pending D-3), `G`-then-letter navigation with an off switch (WCAG 2.1.4), `Ctrl/Cmd+K` and `Ctrl/Cmd+.` always on.
5. **Preferences**: one `agentlab_ui` cookie (theme, sidebar, shortcuts) validated with zod; `/theme-init.js` sets the `dark` class before first paint without inline script (CSP).
6. **Primitives**: variants of the existing shadcn files in `packages/ui` moved to the tokens (heights 28/32/36, hairline borders, flat surfaces, ring), no hand-built primitive.
7. **Gate**: `scripts/check-design-policy.mjs` rejects gradients, blur/backdrop, glows, large shadows and emoji; it is the machine-checkable form of "no AI aesthetic".

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA); this feature touches only the SPA and `packages/ui`.

**Language/Version**: TypeScript 6.0.3 strict, React 19.3.1, Vite 8.3.8, Tailwind 4.3.5 (`@tailwindcss/vite`), shadcn 4.23.0 ("new-york", base color neutral), Node 26 LTS, pnpm 12.18.0 (unchanged).

**Primary Dependencies**: no change to the approved set. Candidates, each a pending owner decision (see spec D-2, D-3, D-4): `@fontsource-variable/inter` 5.3.0 (OFL-1.1) **or** vendored woff2; `cmdk` 1.1.1 (MIT; `@radix-ui/react-dialog` 1.3.1, `react-id` 1.1.4, `react-primitive` 2.x and `react-compose-refs` 1.1.x already resolve in `pnpm-lock.yaml`, so `check-new-deps` should report only `cmdk` itself); optional `@radix-ui/react-tooltip` (not proposed). Not added: `next-themes` (the theme is 30 lines and must run before React), `zustand`, `framer-motion`, any icon set, any CSS-in-JS.

**Storage**: none on the server. Browser cookie `agentlab_ui`.

**Testing**: Vitest 5.1.0 + Testing Library (preferences, theme, shortcuts, sidebar, palette, page layout, contrast math); Playwright 1.65.1 + `@axe-core/playwright` 4.14.0 (shell, computed styles, themes, reduced motion, forced colors, fonts/network); opted-in visual baselines in `apps/web/e2e/visual/`. No test calls a live service; the API stays mocked as in the existing specs.

**Target Platform**: evergreen desktop browsers (Chromium, Firefox, WebKit current); desktop-first >= 1024 px, drawer < 768 px.

**Project Type**: pnpm monorepo web slice (`apps/web`, `packages/ui`).

**Performance Goals**: initial JS within the existing 500 kB budget; palette in a lazy chunk; no layout shift from the font beyond the fallback swap; theme applied before first paint.

**Constraints**: 300 lines per file, 60 per function, <= 3 params; no lint suppression; no literal color outside `index.css`; `t()` never at module scope; `fetch` only in feature `api/`; `packages/ui` generic only; no screenshot outside `e2e/visual`; no ad hoc screenshots by agents.

**Scale/Scope**: 9 pages (8 authenticated + login), 12 primitives, 1 shell.

## Constitution Check

| Gate | Status | Evidence |
| --- | --- | --- |
| I. Security | PASS | No token or identifier in the preferences cookie; no `localStorage`; no inline script (CSP `default-src 'self'` in `deploy/web-server.mjs` is untouched, so the theme bootstrap is a same-origin file); no `dangerouslySetInnerHTML`; fonts same-origin; palette makes no API call. Hiding a nav entry never authorizes: entries are not permission-filtered today and stay unfiltered (the API decides). |
| II. Traceability | N/A (recorded) | No backend behavior, no audit event; preferences are not personal data. |
| III. Data models | N/A | No data model. |
| IV. Performance | PASS | Lazy palette chunk, one font file per used subset, no runtime CSS generation; size gate `check-size-budget` stays. |
| V. Unit testing | PASS | Unit files listed in tasks (preferences, theme, shortcuts, sidebar, page layout, palette, contrast math, design-policy gate self-test). |
| VI. Administrative usability | PASS | Clear active state, grouped navigation, keyboard paths, persistent preferences, safe defaults. |
| VII. Error handling | PASS | Malformed cookie, missing `matchMedia` or blocked cookies fall back to defaults without throwing; font failure falls back to the system stack. |
| VIII. Stack-constrained | PASS | React + Vite + Tailwind + shadcn kept; no stack change. |
| IX. Maintainability | PASS | Shell split by responsibility; tokens in one file; one gate for the aesthetic policy. |
| X. Controlled delivery / rollback | PASS | Pure web change, no migration; rollback is a revert. No feature flag (no flag infrastructure exists; adding one is out of scope). |
| XI. Conventional Commits | PASS | Every commit checked with `.specify/scripts/bash/check-commit-msg.sh`. |
| XII/XIII. Hygiene, clean code | PASS | File/function budgets, no suppressions, no dead exports (knip). |
| Frontend Stack | PASS | shadcn primitives edited (variants), not re-implemented; `command` added with `shadcn add --yes`; Tailwind only for layout/spacing/custom; `@source` unchanged; computed-style Playwright spec present (AC-07). |
| i18n (Locale resolution) | PASS | All copy through `t()` with keys in `es-CL.json`; `labelKey` in nav constants; `i18n:check` green. |
| Colors / icons | PASS | `mas/no-literal-color`, `check-colors.mjs`, `mas/icon-library` (`lucide-react` fallback, `ui.icons.json` unchanged), `mas/reduced-motion-animations`. |
| Prototype fidelity | N/A (recorded) | There is no HTML prototype from product; Linear is a public reference only, so `prototype-tokens.json`, `brand-manifest.json` and a `fidelity-map.json` for `pnpm test:fidelity` are not required. The visual baselines of the opted-in `e2e/visual` job cover the look. |
| No screenshots | PASS | Only `shell-light` / `shell-dark` in `apps/web/e2e/visual/`, generated by `scripts/generate-visual-baseline.mjs`; `check-visual-policy.mjs` stays green. |
| B–E MCP / tenant / secure pipeline | N/A | No MCP, tenant or generated-code behavior. |

## MAS Stack Validation

| Topic | Decision |
| --- | --- |
| Shell registration | PASS: `feature-routes.ts` stays the single registration point; the shell receives items by props. |
| Sidebar primitive | shadcn `sidebar` is **not** used: it pulls `sheet`, `tooltip`, `separator` and a mobile hook (new Radix packages) for behavior this console does not need. A purpose-built `Sidebar` in `apps/web/src/shell/` uses `Button` and `Dialog` that already exist (Tailwind for layout only). |
| Font/icon policy | Self-hosted font; `lucide-react` stays the icon library. |
| `security-guidelines.md` vs spec | Guidelines win: no inline script, no storage of tokens, cookie flags as above. |

## Reutilización

The capability is generic UI infrastructure, so it lives in common modules, not in a business feature: tokens in `index.css`, primitives in `packages/ui`, shell and preferences in `apps/web/src/shell/`, contrast math in `apps/web/src/shared/testing/`. Existing common pieces reused: `useWindowEvent` (`shared/hooks`), `useApplyLocale` and the locale cookie helpers (`i18n/locale.ts`, same cookie style), `SessionGate` and `useLogout` (`features/auth`), `Dialog` and `DropdownMenu` (`packages/ui`), `featureRoutes`. None of the three common-module guides (tabular import, file upload, mail) applies.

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
| `input` (control border) | `0.6 0.008 265` | `0.5 0.01 265` |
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
| P23 | `input` on `background` | indicator 3 | 3.78 | 3.19 |
| P24 | `input` on `card` | indicator 3 | 3.95 | 3.02 |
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

## Decisions (ambiguities resolved before coding)

Each item is an author decision under the "most conservative option" rule and is open to owner confirmation (spec "Decisiones pendientes del owner").

| ID | Question | Decision |
| --- | --- | --- |
| Q18-01 | Dark as default or toggle | Three-way switch, default "Sistema" (D-1). |
| Q18-02 | Preference storage | Cookie `agentlab_ui` (JSON, zod-validated, `SameSite=Lax`, one year, `Secure` on HTTPS); no `localStorage`. It mirrors the locale cookie module style and holds nothing sensitive. |
| Q18-03 | Theme before first paint under a CSP without inline script | `apps/web/public/theme-init.js` (same-origin, blocking `<script src>` in `<head>`, no dependency, < 1 kB) sets `dark` and `color-scheme`; the React hook then owns the state. Test AC-06. |
| Q18-04 | Tokens as JSON or CSS | CSS only (`index.css` is the sole color file per the colors gate). The JSON/generator of "Prototype fidelity" applies to HTML prototypes, which do not exist here. |
| Q18-05 | Accent | One accent hue 272, chroma 0.15 (D-5). Used for primary buttons, links, focus ring, active indicator and the `selected` tint. Nothing else is colored except the four status marks. |
| Q18-06 | Font delivery | Default (B): vendor the Inter Variable woff2 (OFL-1.1, license text next to the files) under `apps/web/src/assets/fonts/` because `@fontsource-variable/inter` is OFL-1.1, which is not in `quality-gates.json` `allowedLicenses`, and relaxing a gate needs the owner (D-2). The files come from the 5.3.0 package tarball (not installed as a dependency). If the owner approves (A), the same CSS loads from the package. |
| Q18-07 | Font subsets and axes | `latin` subset, weight axis only (covers ñ, á, é, í, ó, ú, ü); no `latin-ext`, no `opsz`, no Inter Display. Vite `assetsInlineLimit` is set to 0 for fonts so no `data:` URL appears (CSP `default-src 'self'` forbids it). |
| Q18-08 | Monospace | System stack, no download. |
| Q18-09 | Sidebar implementation | Custom `Sidebar` over existing primitives; native `title` + `aria-label` for the collapsed rail (D-4). |
| Q18-10 | Mobile | Drawer on the existing `Dialog` < 768 px; no dedicated mobile layouts; tables scroll inside their container. |
| Q18-11 | Landmarks | Pages today render their own `<main>` (e.g. `approvals-page.tsx`, `home-page.tsx`); `PageLayout` owns `<main id="main-content">` so a shell wrapper never nests a second one; pages migrate mechanically. |
| Q18-12 | Single-key shortcuts | Allowed because they can be turned off (WCAG 2.1.4); ignored in editable targets, with modifiers, on repeat, and while a dialog is open; the `G` sequence expires after 1.5 s (a `setTimeout` in the browser; the `mas/no-timer-scheduling` rule applies to the API only). |
| Q18-13 | Palette scope | Static commands only (navigation, preferences, sign out). No server search, no data command, no permission logic: authorization stays in the API. |
| Q18-14 | Aesthetic policy gate | New `check-design-policy.mjs` (regexes over `apps/web/src`, `packages/ui/src`, `index.html`; Extended_Pictographic via `\p{Extended_Pictographic}`), wired into `pnpm lint` after `check-colors.mjs` with self-test fixtures under `scripts/design-policy-fixtures/`. The existing "✓/✗" glyphs in `proposal-detail.tsx` are not Extended_Pictographic but are replaced by 019 anyway. |
| Q18-15 | Existing tests that assert old markup | Updated, never deleted: any test that looks for the horizontal `nav` links or page-level `<main>` (listed in tasks T043 once found by running the suites). Assertions are kept or strengthened. |
| Q18-16 | Visual baselines | Two screens (`shell-light`, `shell-dark`) with the mocked API, fixed clock (2026-01-15), `es-CL`, reduced motion; baselines generated by the repo script and approved by the owner. The job stays informative if it cannot finish in two minutes (constitution). |
| Q18-17 | Brand | Text "AgentLab" only; no logo is invented. |
| Q18-18 | Document title | `<title>AgentLab</title>` (was "Notas"). |
| Q18-19 | Order of entries | Spec order: Inicio, Clientes y Repositorios, Bóveda de Secretos; then Herramientas MCP, Fábrica MCP, Aprobaciones y PR; then Integraciones, Actividad (the old bar order differed; URLs unchanged). |
| Q18-20 | Rollback | Revert the merge; no data or contract to undo. |

## Project Structure

```text
apps/web/
├── index.html                     # title, theme-init script, font preload (no CDN)
├── public/theme-init.js           # sets .dark + color-scheme before first paint
├── src/index.css                  # tokens (light/dark), @theme mapping, base layer, reduced motion
├── src/assets/fonts/              # Inter Variable woff2 + OFL.txt (default D-2 B)
├── src/feature-routes.ts          # + groupKey, icon, shortcutKey
├── src/icons/index.ts             # + sidebar, palette and toggle icons
├── src/locales/es-CL.json         # + shell.*, nav.groups.*
├── src/shell/
│   ├── app-shell.tsx              # session gate + locale + layout
│   ├── sidebar.tsx, sidebar-nav.tsx, sidebar-footer.tsx
│   ├── page-header.tsx, page-layout.tsx, skip-link.tsx
│   ├── command-palette.tsx        # lazy
│   ├── use-nav-shortcuts.ts, use-global-hotkeys.ts
│   └── preferences/{ui-preferences.ts, use-ui-preferences.tsx, theme.ts}
├── src/shared/testing/oklch-contrast.ts
├── src/shared/styles/tokens.contrast.test.ts
├── e2e/shell.spec.ts, e2e/primitives-styles.spec.ts, e2e/fonts.spec.ts
└── e2e/visual/{shell-light,shell-dark}.spec.ts (+ snapshots, fidelity-map.json entry)
packages/ui/src/components/        # retoken: button input label native-select select textarea badge card
                                   # dialog dropdown-menu table skeleton form; new: command (shadcn add)
scripts/check-design-policy.mjs    # + scripts/design-policy-fixtures/
package.json                       # verify: + traceability for 018 (and the new gate in lint)
```

## Language Strings & User-Facing Copy (es-CL)

The strings in the spec "User-Facing Copy" table are used verbatim under the keys shown. `i18n:check` requires every key used in source to exist in `es-CL.json` and the reverse; palette command labels reuse `nav.*` keys (no duplicate copy). Shortcut hints are rendered from `shortcutKey` and are not translated (they are key names).

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Custom `Sidebar` instead of shadcn `sidebar` | Avoids three new Radix packages and a mobile hook; behavior needed is small | Installing the block would add dependencies the owner did not approve |
| A static `public/theme-init.js` plus a React theme hook | The CSP forbids inline scripts; avoiding a flash of the wrong theme needs code before React | Theming only inside React flashes the wrong theme on every load |
| New lint gate `check-design-policy.mjs` | Makes "no AI aesthetic" enforceable instead of a review opinion | Relying on reviewers lets gradients and emoji creep back |
| Vendored font (default) | Keeps the license allow-list gate intact | Adding `OFL-1.1` to `allowedLicenses` is a gate change that needs owner approval |

## Owner confirmations needed

The list is the "Decisiones pendientes del owner" table in `spec.md` (D-1 to D-10). Blocking before code: D-2 (font), D-3 (`cmdk`). Everything else has a conservative default recorded above.

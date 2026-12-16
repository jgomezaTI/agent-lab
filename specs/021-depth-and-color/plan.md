# Implementation Plan: Depth and Color (spec 021)

**Branch**: `021-depth-and-color` (stacked on `020-page-layout-polish`, HEAD `118c256`, in review, not merged) | **Date**: 2026-12-15 | **Spec**: `specs/021-depth-and-color/spec.md` (Revisor Front draft)
**Planner**: Planificador Specs. **Mode**: planning only. The repo was read-only (Read, ls, rg); nothing was built, installed, run or committed.
**Stack**: `nestjs-react`, web only (`apps/web` + `packages/ui`). No API, contract, Prisma, CASL, route or OpenAPI change.

## 1. Summary

021 adds depth (three surface levels and a three-level shadow scale), a brand accent limited to four roles, soft status badges, central icons, avatars, a pulse on Inicio (sparkline + weekly trend), relative times, a common 150 ms transition, skeleton loading and toasts, on top of the 020 layout. Javier approved DV-1..DV-6, **lucide-react and a toast library**, and **3 new baselines** on 2026-12-15 22:08 (UTC-3); that flips three defaults of the spec ("no dependencies", "in-house icons", "own toast").

Delivery: **51 tasks in 13 phases** (`tasks.md`). Phases 1-2 are tokens and gates, 3-8 apply them component by component, 9 is the toast, 10-11 are type and verification, 12 is the visual baselines and needs Javier. The only new dependencies are `lucide-react@1.72.0` (web) and `@radix-ui/react-toast@1.3.1` (ui), exact pins, one new lockfile pin each.

## 2. Inputs

Read: spec.md, notes.md (mockups listed; one viewed, see `9 R17). Repo at `/home/javier/Documentos/Github/agent-lab` (working tree on `020-page-layout-polish`, ref `118c256`): AGENTS.md, apps/web/AGENTS.md, `.specify/memory/` (constitution: Frontend Stack, No Screenshots, No Ad Hoc Screenshots, Librerías de producto, Latest Stable Versions; stack.md; security-guidelines `Dependency and Supply Chain`; language-policy), `approved-libraries.md`, specs 018/019/020 (plan, tasks), `packages/ui/src`, `apps/web/src` (index.css, shared components, shell, features home/audit/clients/vault/integrations/mcp-*/auth/pr-governance), `apps/web/e2e` incl. visual, scripts `check-design-policy`, `check-new-deps`, `check-size-budget`, `check-visual-policy`, `check-colors`, `check-gate-gaming`, `check-spec-traceability`, eslint rules `icons-color.js` and `package2-rules.js`, `.size-limit.json`, `quality-gates.json`, `pnpm-workspace.yaml`, lockfile. **Never opened**: `.env*`, `deploy/staging.env`, `.agentlab/`.

## 3. Decisions and corrections

### 3.1 Javier's decisions (2026-12-15 22:08)

| Decision | Effect on the spec |
| --- | --- |
| DV-1..DV-6 approved | FR-002/003 (shadows), FR-012 (empty-state icon), FR-016/017 (sparkline), FR-022 (toast replaces "<Entidad> creado"), FR-006/008 (soft badges, tinted active item), FR-006 (neutral Home links) are all in scope; their "conservative alternatives" are dropped. |
| "Sí, lucide-react y una librería de toasts" | FR-010/FR-013: `Icon` wraps `lucide-react` (not in-house paths); `ui.icons.json` keeps `"library": "lucide-react"` (no change). FR-022: `@radix-ui/react-toast` (recommended, `8`), not a hand-written provider. |
| "Sí, súmalas" | Three new baselines: `toast-light`, `empty-state-light`, `activity-avatars-dark`. |
| (not decided) D-3 relative times in Auditoría, D-4 prose links, existing-baseline approval (D-5) | Defaults used; see `11. |

### 3.2 The spec versus the code at 118c256

The spec was measured on `master 0c45dfe` (before 020). The plan follows the code.

| Spec says | Code at 118c256 | Consequence |
| --- | --- | --- |
| EmptyState has no icon; gates `empty-state-art`/`empty-state-prop-art` forbid svg (FR-012) | 020 already ships one literal 20 px `<svg aria-hidden>` in `empty-state.tsx` and rules `empty-state-image` / `empty-state-svg-visible` | FR-012 replaces the literal svg by `<Icon>` in a 32 px pill; the gate change is a **stricter** new rule `empty-state-icon-only` (no literal `<svg>`/`<img>` in `empty-state*.tsx`), not a relaxation (T053). |
| Home cards are text links in `text-primary` with a "Ver" link (FR-006, DV-6) | 020: the whole card is a link, no "Ver"; frequent-task links already `text-foreground`; only "Ver toda la actividad" is `text-primary` | DV-6 shrinks to one link (T043). The mockups still show "Ver" and blue links because they were taken on pre-020 master: do not copy them. |
| 7 baselines change | The tree has **10** baselines (020 added `mcp-tools-empty-light`, `activity-mobile-dark`, `login-light`) | All 10 will shift (`9 R2`). |
| Sidebar active state is a grey tile; PageHeader has no icon | Sidebar uses `aria-[current=page]:bg-sidebar-accent`; `nav-icon.tsx` holds the 8 in-house paths; PageHeader has none | T042, T051, T052. |
| Skeleton/Badge/Card line numbers (`card.tsx:12`, `master-detail.tsx:206`, `create-section.tsx:276`…) | Shifted by 020 (e.g. MasterDetail section is at line 40, the saved line at ~52) | Use the symbols, not the line numbers. |
| `text-[12px]` (avatar, trend badge) and `gap-1.5` (StatusBadge) | `layout-scale` in `check-design-policy.mjs` rejects any text size but 13 px as an arbitrary value and any gap/padding step outside 0,1,2,3,4,6,8,12 (`1.5` fails) | Use `text-xs` (12 px) and keep `gap-2` (StatusBadge already uses it). No gate change. |
| "Contrast spec already measures pairs" | `contrast.spec.ts` reads **the 51 pairs of the 018 plan table** and only parses tokens named `[a-z-]+` whose value starts with `oklch(` | Tokens with digits (`brand-600`, `avatar-1-bg`) need the regex widened (T010); semantic tokens must be **literal** oklch, not `var()`; 021 pairs live in a new `contrast-021.spec.ts`. |
| `dependency-scope.spec.ts` not mentioned | 019 AC-12 pins the exact dependency lists; 020 AC-18 counts them (18 web, 10 ui) and lists the 10 visual screens | Amended in place with the 2 approved packages and the 3 new screens (T090, T120), cited in "Excepciones de gates". |
| FR-011: active icon `text-brand-600` | brand-600 (0.5) on the **dark** selected tint (0.28) is **2.36:1** (planner computation, same formula); brand-400 is 5.58:1 | Icon is `text-brand-600 dark:text-brand-400` (T042). |
| AC-16: toasts have `role="status"` / `role="alert"` | Radix Toast does not put a role on the toast; it announces through its own hidden region (`role="status"` with `aria-live` assertive for `foreground`, polite for `background`) | AC-16 is tested on that live region (T095); see `11 Q2. |
| `--shadow-card` "value" in AC-01 | Existing pattern is `--shadow-popover-value` mapped by `@theme inline` | New tokens are `--shadow-card-value`, `--shadow-dialog-value`; tests read those. |
| "Ícono... ui.icons.json → in-house" | Superseded by the lucide decision | `ui.icons.json` untouched. |

## 4. Constitution and stack validation

| Check | Verdict |
| --- | --- |
| Stack `nestjs-react` web-only, no backend, API, DB, CASL, routes | Pass. Home series come from existing list endpoints (all five accept `sort=createdAt`, `order`, `pageSize ≤ 100` in `packages/contracts`). |
| `packages/ui` is generic primitives, no app imports; shadcn-style primitives, not hand-rebuilt | Pass: toast wrappers around Radix in `packages/ui`; icons stay in `apps/web`; ui keeps its inlined glyphs. |
| Approved libraries (AGENTS.md: "Solo librerías de esta lista") | **Needs a recorded approval**: neither package is in `approved-libraries.md`. Javier approved them in words; T002 adds the two rows (Q8). |
| `mas/icon-library` | Already errors on any import of the configured library outside `apps/web/src/icons/index.ts` (and per-icon subpaths); T050 adds negative fixtures, and a `no-restricted-imports` entry only if the packages/ui fixture does not fail. |
| Charts: Recharts only (`mas/no-handmade-charts`) | The sparkline is a `<polyline>`; the rule only inspects `path/rect/circle/line` with computed attributes, so it stays silent. Intent still says "Recharts": Q1. |
| Dates: date-fns approved but not installed in web | Plan uses `Intl` only (no extra dependency); avoids `getTime()`±day arithmetic (`mas/no-manual-date-math`). |
| Constitution "no ad hoc screenshots by AI agents" | The plan has the Developer produce only the opted-in Playwright baselines; before/after screenshots for Javier are the Revisor Front's job. |
| `no-magic-numbers`, 300-line files, complexity 10, `no-literal-copy`, `no-literal-color` | Called out per task; every colour lives in `index.css`. |
| Latest Stable Versions | Tension: Javier's "≥ 30 days" rule pins older patch versions than "latest". Q8. |
| Security (dependency supply chain) | New pins must pass `check-new-deps` (package first published ≥ 30 days ago, allowed license, integrity matches the lockfile) and `pnpm audit --prod`; see `8`. |

## 5. Architecture

### 5.1 Tokens (`apps/web/src/index.css`, the only file with colour literals)

- **Pattern kept**: runtime values in `:root`/`.dark`, utilities exposed with `@theme inline` (`--color-x: var(--x)`). All colour tokens are literal `oklch(...)` so `contrast-math` can read them.
- **Surfaces** (FR-001): replace `--background`, `--card`, `--sidebar`, `--popover`, `--muted`, `--accent`, `--border` with the spec table. Steps: light sidebar 0.94 < canvas 0.965 < card 1; dark 0.13 < 0.16 < card 0.21 < popover 0.25. Pre-check done by the planner: all 51 existing 018 pairs still pass with the new values in both themes.
- **Elevation** (FR-002): `--shadow-card-value`, `--shadow-popover-value` (name already exists), `--shadow-dialog-value` per theme (first component is a 1 px ring that replaces the border; dark ring uses white at 0.07-0.10); utilities `shadow-card`/`shadow-popover`/`shadow-dialog` via `@theme inline`. `@media (forced-colors: active)` adds `border: 1px solid CanvasText` to the three classes (FR-004).
- **Brand and accent** (FR-005/006): `--brand-50…950` in `:root` + `--color-brand-*`; semantic `--primary`, `--primary-hover`, `--ring`, `--selected`, `--selected-foreground` as literals; `--sidebar-accent: var(--selected)`; `::selection` and `accent-color`. The accent is allowed in exactly: primary button, current nav item, focus ring, selected row/option, selection.
- **Soft/ink/dot** (FR-007): six tones. The spec's "advertencia" tone is named `pending` in code (it is the existing tone key); `info` and `neutral` dots are new. `Tone` in `StatusBadge` is not extended (an info tone would need a sixth distinct shape; Q4).
- **Avatar** (FR-014): `--avatar-1…8-bg/fg`, mapped as `bg-avatar-1`, `text-avatar-1-fg` and used through a literal 8-entry class lookup (Tailwind cannot see built class names).
- **Motion/type**: `--duration-fast`, `@utility transition-ui` (color, background-color, border-color, box-shadow, opacity, 150 ms ease-out; never transform/size), `--tracking-title`.
- **Contrast harness**: `theme/contrast-math.ts` (extracted, regex `[a-z0-9-]+`), `contrast.spec.ts` unchanged in behaviour, new `contrast-021.spec.ts` with the FR-009 pairs as a typed array. The planner re-computed the spec's tables with the same formula: surfaces, ink/soft (all ≥ 9.1), dot/soft (min 3.21 light pending, others ≥ 4.1), avatar worst case 7.90 / 9.17, primary-foreground pairs, muted-foreground on selected (6.04 / 5.92). One gap: the dark active-icon (above).

### 5.2 Icons

- `apps/web/src/icons/index.ts` is the only file importing the library and uses **per-icon deep imports** (`lucide-react/icons/house` → `dist/esm/icons/house.mjs`, listed in the package exports) so Vite's dev pre-bundle and the production bundle do not carry the ~1 700-icon barrel; the `ui.icons.json` message "per-icon imports stay in that module" is respected.
- Names → lucide files (all 20 verified to exist in 1.72.0): home→`house`, folder, lock, link, grid→`layout-grid`, box, git-branch, pulse→`activity`, inbox, search, user, building→`building-2`, check, alert→`triangle-alert`, info, x, chevron-right, download, plus, more→`ellipsis`.
- `Icon({ name, size = 16 })` is built with `createElement` (the file is `.ts`), forcing `strokeWidth=1.5`, `aria-hidden="true"`, `focusable="false"`, `currentColor`.
- Sidebar reads `featureRoutes[].icon`; `PageHeader` takes `icon`; `EmptyState` takes inbox/search; `nav-icon.tsx` is deleted. `packages/ui` keeps its six inlined glyphs (it must not depend on the icon package); the sort arrow in `DataTable` stays inline (out of scope).

### 5.3 Toast: recommendation and wiring

**Recommendation: `@radix-ui/react-toast@1.3.1`** (same Radix family and exact-pin style as the other five Radix packages in `packages/ui`). Why: it adds **one** lockfile pin (all its twelve dependencies are already pinned in `pnpm-lock.yaml` at identical versions, via dialog/dropdown/select); it is unstyled, so shadows, radii and colours come from the new tokens and the sober look with no injected CSS; the a11y behaviour the spec asks for is built in (timer pause on pointer-move, focus-in and window blur, Escape to close, F8 hotkey to reach the region, live-region announcement without moving focus); and it fits the constitution rule to keep primitives in `packages/ui`. Sonner 2.0.8 (MIT, 174 kB unpacked, no dependencies, published 2026-08-09) is the alternative: smaller API, but it ships its own stylesheet/animation opinions that must be fought to stay Linear-sober, has no Radix-style region/hotkey semantics we can test against, and is outside the family. Not recommended.

Structure:

- `packages/ui/src/components/toast.tsx`: generic wrappers `ToastProvider`, `ToastViewport`, `Toast`, `ToastTitle`, `ToastDescription`, `ToastClose` (no i18n, no app imports). Viewport `fixed bottom-6 right-6`, `max-w-[360px]`, `gap-2`, `left-4 right-4` under 640 px, z-index above the dialog overlay. Toast `rounded-lg bg-popover p-3 shadow-popover`; fade 150 ms; the slide is `motion-safe:` only so reduced motion has no translate.
- `apps/web/src/shared/hooks/toast-store.ts`: framework-free store (`useSyncExternalStore`): `push`, `dismiss`, max 3 open (oldest evicted), closed toasts removed after the exit.
- `apps/web/src/shared/hooks/use-toast.ts`: `useToast()` → `{ success, danger, info }`; **outside a provider it is a no-op**, so the ~40 existing tests that render forms are unaffected.
- `apps/web/src/shared/components/toast.tsx`: `Toaster` renders the store through the ui wrappers. success/info: `type="background"` (polite), 5 000 ms; danger: `type="foreground"` (assertive), `duration=Infinity`. Icon per tone through `<Icon>` (check / triangle-alert / info) in the tone's ink colour; close button `size-8` (32 px) with `aria-label` from `t()`; viewport label from `t()` ("Avisos ({hotkey})"); no literal copy.
- Mount: **once in `AppShell`**, wrapping the `SessionGate` subtree, so a toast survives a form unmounting (approving a proposal removes the form).
- Events (FR-022): creation (8 `CreateSection` call sites get an `entity` prop, the saved line and its i18n key are removed), approve, reject, secret rotate, secret revoke (copy "Secreto revocado" is new), knowledge-server sync, save failure (danger, cause from the existing `problemKey` es-CL mapping; the form keeps its server message). Publish and repository scan are not in the spec's list and get no toast.
- Copy per entity key so gender agrees ("Cliente creado", "Conexión creada", "Regla creada"); the spec's "{{entity}} creado" would give "Conexión creado" (Q5).

### 5.4 Identity

Pure module `avatar-model.ts` (`initials`, `avatarBucket` = FNV-1a 32-bit modulo 8 with named constants, `isOpaqueActor` for empty/UUID/`anonymous`) tested to AC-09 (the planner pre-ran the hash: the four example names map to buckets 4, 7, 0, 2 and four generators of 1 000 names stayed at 12.2-12.9 % per bucket). `Avatar` is a decorative `aria-hidden` span (no image). Used beside client names in the Clientes list and in every "Cliente" column, and beside the actor in Auditoría and Inicio. The audit API gives only `actorId`, so UUID/`anonymous` actors get the neutral avatar (spec limitation kept).

### 5.5 Inicio pulse

- `features/home/day-series.ts` (pure, `Intl` only, Santiago calendar days, DST-safe): 7 counts from `createdAt`.
- `dashboard.ts`: `useCount` → `useCardSeries`, one request per card (same filters + `sort=createdAt&order=desc&pageSize=100`), `total` still the big number, series from the latest 100 items, badge capped at "+99". Semantics stay "created per day", never "pending per day" (R-4 of the spec).
- `Sparkline` (96×24 `<polyline>`, `aria-hidden`, hidden under 640 px), `TrendBadge` (soft tone), `SummaryCard` keeps the 020 structure (one link, name = label + number, "No disponible"/"Reintentar" on failure) and puts the trend text in its accessible name.
- `RelativeTime`: `Intl.RelativeTimeFormat("es-CL", { numeric: "auto" })`, `<time dateTime title>`, **one** module-level 60 s ticker shared through `useSyncExternalStore`.

### 5.6 Interaction and type

`transition-ui` replaces loose `transition-colors`; link-card hover is a background step, never elevation. Skeletons: shell skeleton in `SessionGate`, `Skeleton` neutral (`bg-muted`, no `primary`), "Cargando" only as `aria-label`/`sr-only` on an `aria-busy` container. Type: h1 24/32 `tracking-title`, h2 16/24 `tracking-title`, no tracking ≤ 14 px, weights 400/500/600.

### 5.7 Gates (FR-025)

`check-design-policy.mjs` rules become objects with `pattern` **or** `test(line)`: new `shadow-allowlist` (only `shadow-none|card|popover|dialog`), `glow` (function: blur > 32 px or non-grey colour in `box-shadow` / `shadow-[…]`), `accent-scope` (`(bg|text|border|ring|fill|stroke|outline)-(primary|primary-hover|brand-N)` only in `button.tsx`, `sidebar-nav.tsx` and tests), `empty-state-icon-only`. Each has `bad`/`ok` fixtures and a self-test entry. `check-colors`, `check-gate-gaming` thresholds untouched. D-4 has no occurrence today (no prose-link component exists), so the allowlist does not name one.

### 5.8 Existing tests amended in place

(same test, older AC id kept, new expectation, `021 AC-NN` added; never skipped): `borders.test.tsx` (020 AC-01), `e2e/primitives.spec.ts` (018 AC-07 card, table), `empty-state.test.tsx` and `e2e/layout-lists.spec.ts` (020 AC-07/08), `e2e/patterns-forms.spec.ts` (019 AC-08 saved line → toast), `e2e/home-dashboard.spec.ts` and the visual `shell.spec.ts` mocks (`pageSize=1` routes), `summary-card.test.tsx`, `recent-activity.test.tsx`, `status-badge.test.tsx`, `tone-maps.spec.ts`, `e2e/patterns-status.spec.ts` (019 AC-06), `data-table.test.tsx`, `sidebar-nav.test.tsx`, `page-header.test.tsx`, `create-section.test.tsx`, `e2e/shell.spec.ts`:83 (`button.bg-primary` count), `dependency-scope.spec.ts`, `design-policy.spec.ts`. Locators like `getByRole("status")` (e.g. `clients.spec.ts`:32) must be scoped while a toast can be on screen.

## 6. Files per FR

| FR | Files |
| --- | --- |
| FR-001 | `apps/web/src/index.css`, `theme/contrast-021.spec.ts` |
| FR-002 | `index.css` |
| FR-003 | `packages/ui/src/components/{card,dialog,dropdown-menu,select,table}.tsx`, `shared/components/{data-table,create-section,master-detail}.tsx`, `features/home/components/{summary-card,recent-activity,frequent-tasks}.tsx`, `features/vault/components/vault-page.tsx`, `features/auth/components/login-page.tsx` |
| FR-004 | `index.css` |
| FR-005 | `index.css`, `theme/contrast-021.spec.ts` |
| FR-006 | `index.css`, `packages/ui/.../button.tsx`, `skeleton.tsx`, `badge.tsx`, `shell/sidebar-nav.tsx`, `shared/components/data-table.tsx`, `shell/theme-select.tsx`, `features/home/components/recent-activity.tsx`, `e2e/accent-scope.spec.ts` |
| FR-007 | `index.css`, `theme/contrast-021.spec.ts` |
| FR-008 | `shared/components/status-badge.tsx`, `packages/ui/.../badge.tsx` |
| FR-009 | `theme/contrast-math.ts`, `theme/contrast-021.spec.ts` |
| FR-010, FR-013 | `apps/web/src/icons/index.ts`, `apps/web/package.json`, `pnpm-lock.yaml`, `lint-fixtures/icons/`, `scripts/check-lint-fixtures.mjs` |
| FR-011 | `feature-routes.ts`, `shell/{types,sidebar-nav}.ts(x)`, `shell/nav-icon.tsx` (deleted), `shared/components/{page-header,page-layout}.tsx`, the 8 page components |
| FR-012 | `shared/components/{empty-state,filtered-empty-state}.tsx`, `scripts/check-design-policy.mjs` + fixtures |
| FR-014 | `index.css`, `shared/components/{avatar-model.ts,avatar.tsx}` |
| FR-015 | `features/{clients,mcp-catalog,integrations,vault,audit,home}/components` (customer/actor columns) |
| FR-016, FR-017 | `features/home/api/dashboard.ts`, `features/home/day-series.ts`, `features/home/components/{summary-card,sparkline,trend-badge}.tsx` |
| FR-018 | `shared/components/relative-time.tsx`, `features/home/components/recent-activity.tsx`, `features/audit/components/activity-page.tsx` |
| FR-019, FR-020 | `index.css`, ui primitives, `sidebar-nav.tsx`, `data-table.tsx` |
| FR-021 | `features/auth/components/session-gate.tsx`, `integrations-page.tsx`, `mcp-factory/components/proposal-detail.tsx`, `skeleton.tsx` |
| FR-022, FR-023 | `packages/ui/src/components/toast.tsx`, `shared/{hooks,components}/toast*`, `shell/app-shell.tsx`, `create-section.tsx`, create/decision/vault/sync components, `locales/es-CL.json` |
| FR-024 | `page-header.tsx`, `page-section.tsx`, `create-section.tsx`, Home components, `data-table.tsx` |
| FR-025 | `scripts/check-design-policy.mjs` + `scripts/fixtures/design-policy/`, `design-policy.spec.ts` |
| FR-026 | `.specify/feature.json`, root `package.json` (`verify`), `specs/021-depth-and-color/` |
| FR-027 | `dependency-scope.spec.ts`, diff audit (`10`) |

## 7. Implementation order

1. **Phase 0** (T001-T002): branch from 020, record size/test baselines, create the spec folder, record decisions, wire traceability.
2. **Phase 1** (T010-T015): contrast harness first (so every token change is checked at once), then surfaces, elevation, brand, soft tones, motion/type tokens. Pure CSS plus tests; the app barely changes visually.
3. **Phase 2** (T020): gates that the current code already satisfies (`shadow-allowlist`, `glow`) go in early so every later task runs under them. `accent-scope` goes in only after the code stops using the accent (T044).
4. **Phases 3-4** (T030-T045): apply elevation component by component, then accent/selection/status.
5. **Phases 5-8** (T050-T081): icons (dependency + first import together because knip flags unused dependencies), identity, Inicio pulse, interaction.
6. **Phase 9** (T090-T095): toast primitive (dependency + first import), store/Toaster/AppShell, creation, failure and action events, e2e.
7. **Phases 10-11** (T100-T113): type, measurement e2e, a11y matrix, traceability, size.
8. **Phase 12** (T120-T123): 3 new baselines, compare the 10 existing, **stop for Javier**, regenerate only what he approves, final verify and a draft PR.

Critical path: T001 → T010 → T011 → T012 → T030 → T032 → T062/T063 → T120; the toast chain T090 → T091 → T092 → T095 is independent of the home chain T070 → T071 → T073 and can run in either order. No task depends on a later one.

## 8. Dependency vetting (registry.npmjs.org, fetched 2026-12-15 UTC-3)

Rule from Javier: ≥ 30 days since publish, allowed license, bundle gate. `check-new-deps.mjs` itself checks the **first publication date of the package**, an allowed license for the **pinned version**, strict semver and lockfile integrity equal to the registry's; it checks every new lockfile pin, transitive ones included. The pins below also satisfy the stricter version-age rule.

| Package | Pin | Pinned version published (age on 2026-12-15) | Package first published | License (allowlist: MIT, Apache-2.0, BSD-2/3, ISC, 0BSD, BlueOak-1.0.0, OFL-1.1) | Dependencies | Size | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `lucide-react` (web) | `1.72.0` exact | 2026-11-11T06:15:40Z (34 days) | 2020-10-19 | ISC, allowed | none (peer `react ^16.5.1…^19`, `@types/react *`) | 39.0 MB unpacked on disk, `sideEffects: false`; per-icon imports leave about 20 small modules plus the shared icon factory in the bundle | **Pass**. Newer versions are too young: 1.73.0 is 31 days, 1.74.0+ under 30, latest 1.92.0 was published today. Integrity `sha512-fbF5i1GU8GODETa3Q7rXqrJrcx3iPYrQtxthom103zGx+Z0BGwKYAW9s+9435ohYJ7hQm0av0PoZcqI1CRwNrg==` |
| `@radix-ui/react-toast` (ui) | `1.3.1` exact | 2026-10-12T21:04:36Z (64 days) | 2022-02-23 | MIT, allowed | `@radix-ui/primitive 1.2.0, react-portal 1.2.0, react-context 1.3.0, react-presence 1.1.11, react-primitive 2.2.0, react-collection 1.2.0, react-compose-refs 1.1.5, react-visually-hidden 1.2.13, react-use-callback-ref 1.1.5, react-dismissable-layer 1.2.1, react-use-layout-effect 1.1.4, react-use-controllable-state 1.3.0`: **all twelve already pinned in the lockfile at these versions** | 193 kB unpacked, `sideEffects: false`; shares dismissable-layer, portal, presence, collection with dialog/menu | **Pass**, exactly one new pin. 1.3.2-1.3.4 are 8-11 days old (too young). Integrity `sha512-iQvL0J7XK4HtJNGkkWMyYrboNseI7vtotFeUkIno8YNxVA9oM7B6//fh0Mc6TSKI96+zioLWi98lQLso88yJmQ==` |
| `sonner` (alternative, not chosen) | 2.0.8 | 2026-08-09 (128 days) | 2023-02-05 | MIT | none (peers react, react-dom) | 174 kB unpacked | Would pass the gates; rejected on fit (above). |

Not covered by this table: `pnpm audit --prod` (a gate in verify, T113) and a malware/typosquat review beyond the registry facts above (both are well-known packages with long histories). Exact pins match the repo style (no carets). The new-deps gate and the size gate are rechecked in T113.

**Bundle**: `.size-limit.json` allows 500 kB for `apps/web/dist/assets/*.js` (all chunks, compressed by size-limit). The `dist` in the tree is from 2026-12-14 and the headroom was not measured (no builds allowed). T001 records the real headroom before any change and T113 the delta; if the delta does not fit, the Developer stops and reports (lazy-loading the Toaster is the first fallback). The limit is never edited.

## 9. Risks

| # | Risk | Mitigation / owner |
| --- | --- | --- |
| R1 | **Clash with 020.** 021 edits ~35 files 020 just rewrote (PageHeader, EmptyState, SummaryCard, DataTable, CreateSection, sidebar). 020 is not merged and can still change during the Revisor Front review; a squash merge makes a plain rebase conflict-prone. | Branch from 118c256; rebase onto master with `git rebase --onto master 118c256` once 020 lands (merge-commit) or ask Haru for the strategy first (T001); re-run verify after any rebase. |
| R2 | **Existing baselines shift.** All 10 move: `shell-light`, `shell-dark` (surfaces, accent tint, icons, headers), `home-dashboard-light` and `home-card` (cards, sparkline, avatars), `table-light` (shadow container, muted header, soft badges), `approvals-master-detail-dark` (level-2 panel, selected row), `create-section-light` (shadow, no border), `mcp-tools-empty-light` (canvas tone, icon pill), `activity-mobile-dark` (avatars, soft badges, relative time), `login-light` (canvas tone, card shadow). The spec lists only 7. | None is regenerated without Javier's explicit approval (T121 stops, T122 regenerates only approved screens). Only the 3 approved new ones are created, with `--update-snapshots=missing`. 020's own baseline approval does not cover 021. |
| R3 | **Tests and gates that encode the flat design** (borders, card shadow none, saved status line, 20 px icon, `pageSize=1`, exact dependency sets) look like gate tampering when edited. | `5.8` lists them; amended in place, ids kept, none skipped; `dependency-scope.spec.ts` named under "Excepciones de gates"; `check-gate-gaming` must be clean. |
| R4 | **Bundle size** with unknown headroom (see `8`). | Measure first and last; fallback lazy Toaster; never touch `.size-limit.json`. |
| R5 | **Dark mode**: shadows vanish on dark surfaces (the 1 px translucent ring in the shadow does the separation; check in `activity-avatars-dark` and `approvals-master-detail-dark`); active icon brand-600 is 2.36:1 on the dark tint (use brand-400); the light `pending` dot on its soft tint is only 3.21:1 (minimum 3, passes narrowly, checked by test); popover is only 0.04 lighter than card. | Contrast tests in both themes (T011-T015), human baseline review. |
| R6 | **Toast a11y.** (a) The toast `<li>` has `tabIndex=0` and Radix adds hidden focus proxies, so toasts join the Tab order while open: the Tab-order assertions in T095/T111 must pass and focus must never be moved by the toast. (b) The F8 region label must be translated. (c) Timers pause on hover and focus-in (WCAG 2.2.1) and the danger toast never auto-closes (T091/T095). (d) With `forced-colors` the shadow disappears, so the `.shadow-popover` border rule is required (T012). | T091, T095, T111 |
| R7 | **AC-16 literal wording.** Radix has no `role="alert"`: the danger toast is announced by an assertive live region, the others by a polite one. Adding `role="alert"` to the toast body would double-announce. | Test the live region (T095); amend AC-16 text in the spec copy (T002); Q2. |
| R8 | **Toast under a modal.** An open Radix dialog marks outside content `aria-hidden`, so a toast raised while the reject-confirm dialog is open would not be announced. | Raise the "rechazada" toast when the dialog closes; test it (T094); toast z-index above the overlay. |
| R9 | **Inicio load**: five requests of up to 100 items on every load (≈ 5 × 50 kB order of magnitude, not measured) instead of five `pageSize=1`. The series covers only the latest 100 items ("+99" cap), and means "created", not "pending". | `staleTime` 30 s, one request per card, failure isolated per card, copy says "nuevas/esta semana". |
| R10 | **Spec literals that fail existing gates** (`text-[12px]`, `gap-1.5`, sparkline vs `no-handmade-charts` intent, empty-state rules). | Adapted in the plan (`3.2`, `5.7`); no gate is weakened. |
| R11 | **Contrast harness limits**: pairs come from a markdown table (018), regex only reads `oklch(...)` literals, `.dark` block parsing stops at the first `}`. | T010 widens the regex and moves pairs for 021 into a typed array; semantic tokens stay literal. |
| R12 | **Tailwind generation**: avatar classes must be literal strings; `@utility transition-ui` and `@theme inline` names must exist before components use them. | Lookup table in `avatar.tsx`; tokens land in Phase 1 before use. |
| R13 | **knip / no-literal-copy / no-magic-numbers / file limits** break verify late: an unused dependency, copy in components, FNV constants, `toast.tsx` or `summary-card.tsx` over 300 lines. | Dependency and first import in the same commit (T050, T090); constants named; split files early. |
| R14 | **Versions**: constitution says "latest stable"; Javier's rule needs ≥ 30 days. Renovate will move the pins later. | Pin the 30-day versions, mention in the PR; Q8. |
| R15 | **Time zones**: weekly buckets in `America/Santiago` across DST and midnight. | Pure helper with fixed-clock tests (T070). |
| R16 | **Heavy verify cost** (`verify:e2e` needs the e2e database through `with-env-local.sh`, Playwright, builds). | One heavy command at a time, `nice -n 19 ionice -c 3`, logs in `~/.cache/agentlab-021/`. |
| R17 | **Mockups are approximations** of master before 020 (they still show "Ver" and blue Home links; the "after" is injected CSS). | Spec text and tokens win over the pictures; the real baselines are what Javier approves. (Only `home-oscuro-despues.png` was viewed.) |
| R18 | **Tree state unknown.** The laptop tree is on 020 but uncommitted changes (Haru's 014 work, if any) could not be checked without git. | T001 requires a clean tree. |

## 10. Verification

### 10.1 Fixed AgentLab rules and where they are enforced

| Rule | How |
| --- | --- |
| Deterministic tests, mocks, no external APIs | Vitest with fixed clocks and fake timers; Playwright with `mockApi` and `page.clock`; the series and relative-time helpers take `now` as a parameter. |
| Conventional Commits | One header per task in `tasks.md`; `check-commits` in verify. |
| No gate relaxed; no ESLint disable comments, no TypeScript ignore directives, no `.skip`, no baseline update without approval | `check-gate-gaming`; baselines only via T120 (3 new, `missing` mode) and T122 (after Javier). Changing any of the 10 existing baselines is listed as risk R2. |
| Never touch `.env` | Not read, not edited; `scripts/with-env-local.sh` is the only loader (`pnpm verify` calls it). |
| Sober Linear-like style; shadows subtle and tokenised | `shadow-allowlist` + `glow` gates, token values from FR-002 (blur ≤ 12 px except the dialog's 32 px, chroma ≤ 0.02, alpha ≤ 0.16), `accent-scope` gate, `gradient/backdrop/blur` gates unchanged, T110 measures the computed shadows. |
| Heavy verifies with nice/ionice, one at a time, logs in `~/.cache/agentlab-021/` | See commands below. |
| WCAG contrast for soft badges and tinted item, light and dark | `contrast-021.spec.ts` (ink/soft ≥ 4.5, dot/soft ≥ 3, selected-foreground/selected, muted/selected, brand-400 icon) plus axe in T111. |

### 10.2 Commands

```bash
mkdir -p ~/.cache/agentlab-021
# fast loop (any time)
pnpm lint:fast && pnpm typecheck
pnpm --filter @agentlab/web exec vitest run src/theme src/shared/components src/features/home
node scripts/check-design-policy.mjs --self-test && node scripts/check-design-policy.mjs
node scripts/check-colors.mjs && node scripts/check-i18n.mjs && node scripts/check-lint-fixtures.mjs
node scripts/check-spec-traceability.mjs --spec specs/021-depth-and-color
# heavy, one at a time
nice -n 19 ionice -c 3 pnpm lint        2>&1 | tee ~/.cache/agentlab-021/lint.log
nice -n 19 ionice -c 3 pnpm build       2>&1 | tee ~/.cache/agentlab-021/build.log
node scripts/check-size-budget.mjs --require-bundle 2>&1 | tee ~/.cache/agentlab-021/size.log
node scripts/check-new-deps.mjs --base origin/master 2>&1 | tee ~/.cache/agentlab-021/deps.log
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test e2e/depth-surfaces.spec.ts e2e/toast.spec.ts --workers=1 2>&1 | tee ~/.cache/agentlab-021/e2e.log
# visual: compare only (the 10 existing screens must fail until Javier approves)
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts 2>&1 | tee ~/.cache/agentlab-021/visual.log
# visual: create only the 3 approved new baselines (never overwrites an existing PNG)
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts --update-snapshots=missing -g "toast-light|empty-state-light|activity-avatars-dark"
# final
nice -n 19 ionice -c 3 pnpm verify      2>&1 | tee ~/.cache/agentlab-021/verify.log
# scope audit (AC-19): must print nothing
git diff --name-only origin/master...HEAD -- apps/api packages/contracts apps/web/src/routeTree.gen.ts
```

### 10.3 Acceptance criteria to proof

Mapped task by task in `tasks.md` (coverage tables at the end). The measurable ones: AC-01/02 computed styles and shadow tokens in both themes (T110), AC-04 contrast pairs (T011-T015, T060), AC-05 hue sweep (T045), AC-09 avatar model (T060), AC-11 one request per card and no `pageSize=1` (T071), AC-12 relative times with a fixed clock (T074), AC-13 durations and reduced motion (T080), AC-16 toast timing and live regions (T091, T095), AC-18 axe and keyboard matrix (T111), AC-19 scope, dependencies, size and baselines (T112, T113, T120-T122).

## 11. Open questions for Javier

| # | Question | Plan default |
| --- | --- | --- |
| Q1 | The sparkline is hand-drawn SVG (`<polyline>`, spec DEP-3). Approved-libraries says Recharts is the only chart library and `mas/no-handmade-charts` exists; the rule does not flag a polyline, but its intent might. Accept the hand-drawn 96×24 sparkline, or want Recharts (new dependency, bigger bundle)? | Hand-drawn polyline, no new dependency. |
| Q2 | AC-16 says toasts have `role="status"` / `role="alert"`. Radix announces through its own live region (polite for success, assertive for errors). OK to reword AC-16 to "announced politely/assertively through a live region"? | Yes (T002 edits the spec copy; Javier's original stays in the PR body). |
| Q3 | Dark theme: active sidebar icon uses brand-400 (5.58:1) instead of brand-600 (2.36:1). OK? | Yes. |
| Q4 | The spec adds an "info" tone to the tokens but StatusBadge has no info shape (each tone has its own shape, 019 AC-06). Tokens only for now, no StatusBadge tone? | Tokens only. |
| Q5 | Toast copy: one key per entity ("Cliente creado", "Conexión creada", "Regla creada", "Propuesta creada", "Producto creado", "Repositorio registrado/creado?", "Secreto creado", "Servidor creado") instead of "{{entity}} creado"; new copy "Secreto revocado". Approve the list? | Per-entity keys; revoke text as written. Publish and scan get no toast. |
| Q6 | D-3 (relative times in Auditoría) and D-4 (links in prose) were not in your answer. | D-3: relative under 24 h, absolute after, full date in `title`. D-4: no prose link exists today, nothing to decide. |
| Q7 | All 10 existing baselines will change, not 7 (`9 R2`). Review them once at the end (T121), after 020's merge? The new `empty-state-light` overlaps 020's `mcp-tools-empty-light`; both are kept as you approved. | One review at the end; T121 stops and reports. |
| Q8 | Two housekeeping approvals: (a) record the two libraries in `approved-libraries.md` (preset copy), (b) pin the 30-day-old versions (lucide-react 1.72.0, toast 1.3.1) instead of "latest stable". | Yes to both. |
| Q9 | Badge variants: the spec only names `outline`, but only `secondary` and `destructive` are used and `default` uses `bg-primary` (forbidden by accent-scope). The plan turns all variants into soft pills (neutral, danger). OK? | Yes. |
| Q10 | 020 merge strategy (merge commit or squash) decides how 021 is rebased. | Ask Haru at T001. |

## 12. Not verified

- No command was run: tests, lint, build, size-limit, `pnpm audit`, Playwright. The size headroom, whether `mas/icon-library` also covers `packages/ui` files (eslint config scope not fully read), and TypeScript resolution of `lucide-react/icons/*` typings are therefore unconfirmed (tasks T001, T050, T113 prove them).
- `git status` was not run (git is off limits); only `.git/HEAD` and the branch ref files were read (HEAD = 020, ref `118c256`, master `0c45dfe`).
- Radix behaviour was read from the published `dist/index.mjs` of 1.3.1 (live regions, `tabIndex`, hotkey label, pause listeners); `Infinity` duration and the exit animation timing must be confirmed by the T091 tests.
- Mockups: only `home-oscuro-despues.png` was viewed; the others were taken from the spec's description.
- Whether 020 changes during review.

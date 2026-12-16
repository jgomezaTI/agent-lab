# Tasks: Depth and Color (spec 021)

**Input**: `specs/021-depth-and-color/{spec.md, plan.md}` (planner: Planificador Specs, 2026-12-15 UTC-3)
**Base**: `master` at `6115993` (020 was merged to master with `--no-ff` on 2026-12-16, so 021 branches from master; no rebase). Original plan base: `020-page-layout-polish` at `118c256`.
**Tasks**: 51 (T001–T123, numbered by phase, in dependency order; every dependency listed in "Depends on" appears earlier in this file)
**Language**: artifacts in English; user-facing copy stays es-CL, quoted verbatim.
**Traceability**: tests cite ids as `021 AC-NN`; `node scripts/check-spec-traceability.mjs --spec specs/021-depth-and-color` in `verify` (T002).

## Working rules (apply to every task)

1. One task = one focused commit with a Conventional Commit header (suggested header on each task, ≤ 100 chars). Commit locally; **do not push** until Javier says so (AGENTS.md).
2. Test first when the task adds logic. Fast loop while iterating: `pnpm lint:fast`, `pnpm typecheck`, `pnpm --filter @agentlab/web exec vitest run <files>`. Heavy runs (`pnpm build`, `pnpm lint`, Playwright, `pnpm verify`) go one at a time as `nice -n 19 ionice -c 3 <cmd> 2>&1 | tee ~/.cache/agentlab-021/<name>.log`.
3. Never relax a gate: no ESLint disable comments, no TypeScript ignore directives, no `.skip`/`.only`, no threshold or baseline-count change, no `.size-limit.json` change. An existing test that encodes behaviour 021 replaces (borders, flat card, saved status line, 20 px empty-state icon, `pageSize=1`, exact dependency sets) is **amended in place**: same test, same older AC id kept in its name, new expected value, plus the `021 AC-NN` id. Never deleted, never skipped.
4. Never read or edit `.env*` or `deploy/staging.env`; the local env is loaded only by `scripts/with-env-local.sh` (`pnpm verify` already calls it).
5. Visual rules: sober Linear-like, no gradient, glow or glass; shadows only through `shadow-card|popover|dialog` tokens. The agent does not take screenshots (constitution: no ad hoc screenshots); only the opted-in Playwright baselines under `apps/web/e2e/visual/` exist, and no existing baseline is regenerated without Javier's explicit approval (T121/T122).
6. New files stay ≤ 300 lines, functions ≤ 60 lines, ≤ 3 parameters, complexity ≤ 10; numbers go in named constants (`no-magic-numbers`); copy goes through `t()`.
7. Out of scope for every task: `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL, `routeTree.gen.ts`, any other dependency.

## Phase 0 — Setup

- [x] **T001** Branch from 020 and record baselines  
  **Tags**: AC-19 · **Depends on**: — · **Commit**: `chore(web): start 021 depth and color on top of 020`  
  **Files**: `(git only)`, `~/.cache/agentlab-021/baseline.txt`  
  **Done when**:
  - Branch `021-depth-and-color` exists, created from `020-page-layout-polish` at `118c256` (or from `master` if 020 was merged meanwhile; if 020 was squash-merged, STOP and ask Haru before rebasing).
  - `git status` is clean before the first edit; no commit touches `apps/api`, `packages/contracts`, `prisma` or `routeTree.gen.ts` at any point.
  - `pnpm build` then `node scripts/check-size-budget.mjs --require-bundle` run once (nice/ionice, log in `~/.cache/agentlab-021/`); the compressed JS total and the headroom under the 500 kB `web initial` limit are written to `baseline.txt`.
  - `pnpm typecheck` and `pnpm --filter @agentlab/web test` are green on the untouched branch (log kept).

- [x] **T002** Create the 021 spec folder, record Javier's decisions, wire traceability  
  **Tags**: FR-026 · **Depends on**: T001 · **Commit**: `docs(spec): record 021 decisions and wire traceability`  
  **Files**: `specs/021-depth-and-color/spec.md`, `specs/021-depth-and-color/plan.md`, `specs/021-depth-and-color/tasks.md`, `.specify/feature.json`, `package.json (root `verify` script)`, `.specify/presets/mas-stack-nestjs-react/templates/approved-libraries.md`  
  **Done when**:
  - `spec.md` copied from the Revisor Front draft; Status set to Approved; the decisions of 2026-12-15 22:08 (UTC-3) quoted: DV-1..DV-6 approved, "Sí, lucide-react y una librería de toasts", "Sí, súmalas" (3 new baselines).
  - Spec text amended where the decisions or the code at `118c256` override it (see plan.md `3): FR-010/FR-013 (lucide-react, not in-house), FR-022 (`@radix-ui/react-toast`), FR-011/FR-006 dark-theme icon colour, FR-012 gate text, AC-16 live-region wording, baseline list (all 10 shift), `text-[12px]` and `gap-1.5` replaced by gate-legal classes. No AC id is added or removed.
  - `.specify/feature.json` points to `specs/021-depth-and-color`; root `verify` runs `node scripts/check-spec-traceability.mjs --spec specs/021-depth-and-color` next to the 020 entry.
  - Short "Superseded by 021 (DV-n)" notes appended to the affected FR lines of specs 018/019/020 (text only, no AC id changed).
  - `approved-libraries.md` gets two rows (UI section): `lucide-react` (icons, only through `apps/web/src/icons/index.ts`) and `@radix-ui/react-toast` (toast primitive in `packages/ui`), both citing Javier's approval of 2026-12-15 22:08 (confirm with Haru that editing the preset copy is acceptable, plan.md `11 Q8).


## Phase 1 — Tokens and contrast harness (FR-001, 002, 004, 005, 007, 009, 019, 024)

- [x] **T010** Extract the contrast math so 021 can reuse it  
  **Tags**: FR-009, AC-04 · **Depends on**: T001 · **Commit**: `refactor(web): share the WCAG contrast helpers between specs`  
  **Files**: `apps/web/src/theme/contrast-math.ts (new)`, `apps/web/src/theme/contrast.spec.ts`  
  **Done when**:
  - `readTokens`, `luminance`, `contrast` move to `contrast-math.ts` (exported); the token regex accepts digits (`[a-z0-9-]+`) so `brand-600` and `avatar-1-bg` parse.
  - `contrast.spec.ts` only imports them; its 018 AC-01 tests are untouched and still read the 51 pairs of the 018 plan.
  - `pnpm --filter @agentlab/web exec vitest run src/theme` green; no test skipped, no threshold changed.

- [x] **T011** Surface tokens (canvas, sidebar, card, popover, muted, accent, border)  
  **Tags**: FR-001, AC-01, AC-04 · **Depends on**: T010 · **Commit**: `feat(web): layered surface tokens`  
  **Files**: `apps/web/src/index.css`, `apps/web/src/theme/contrast-021.spec.ts (new)`  
  **Done when**:
  - `:root` and `.dark` carry exactly the FR-001 values (hue 265, chroma 0.005-0.012); nothing else in those blocks changes in this task.
  - `contrast-021.spec.ts` asserts the lightness steps (light: sidebar < canvas < card; dark: sidebar < canvas < card < popover) and SC-001 (canvas→card ≥ 0.035 light, ≥ 0.05 dark), citing `021 AC-01` and `021 AC-04`.
  - The 51 existing 018 pairs still pass with the new values (pre-checked by the planner against the FR-001/005 values: 0 failures in both themes); if one fails, STOP and report: do not edit the pair table.

- [x] **T012** Elevation tokens, utilities and forced-colors border  
  **Tags**: FR-002, FR-004, AC-02, AC-01 · **Depends on**: T011 · **Commit**: `feat(web): three-level elevation tokens`  
  **Files**: `apps/web/src/index.css`  
  **Done when**:
  - `--shadow-card-value`, `--shadow-popover-value` (existing name, new value) and `--shadow-dialog-value` defined in `:root` and `.dark` with the exact FR-002 strings; `@theme inline` maps `--shadow-card`, `--shadow-popover`, `--shadow-dialog` so `shadow-card`, `shadow-popover`, `shadow-dialog` exist.
  - `@media (forced-colors: active)` adds `border: 1px solid CanvasText` to `.shadow-card`, `.shadow-popover`, `.shadow-dialog`; focus ring does not depend on the shadow.
  - No blur above 32 px, no chroma above 0.03, no colour other than neutral grey/black/white in any shadow (checked by T020 once the gate exists).

- [x] **T013** Brand scale and accent tokens  
  **Tags**: FR-005, AC-05, AC-04 · **Depends on**: T011 · **Commit**: `feat(web): brand scale and accent tokens`  
  **Files**: `apps/web/src/index.css`, `apps/web/src/theme/contrast-021.spec.ts`  
  **Done when**:
  - `--brand-50…950` in `:root` with the FR-005 values, plus `--color-brand-*` in `@theme inline`.
  - Semantic tokens use literal `oklch(...)` (not `var()`) so `contrast-math` can read them: light `--primary` = brand-600, `--primary-hover` = brand-700, `--ring` = brand-600, `--selected` `oklch(0.93 0.03 272)`, `--selected-foreground` = brand-700; dark `--primary-hover` `oklch(0.70 0.15 272)`, `--selected` `oklch(0.28 0.05 272)`, `--selected-foreground` `oklch(0.90 0.05 272)`. A test asserts `--primary` light equals `--brand-600`.
  - `--sidebar-accent` is an alias of `--selected`; `::selection` uses `bg-selected`; `accent-color: var(--primary)` on `:root`; `--color-selected-foreground`, `--color-primary-hover` mapped in `@theme inline`.
  - Pairs added to `contrast-021.spec.ts`: muted-foreground on selected (6.04 / 5.92), selected-foreground on selected (6.87 / 10.85), primary-foreground on primary and on primary-hover, ring on card/canvas/sidebar, brand-600 on selected (light 5.06).

- [x] **T014** Soft/ink/dot tokens for the six tones  
  **Tags**: FR-007, AC-04, AC-06 · **Depends on**: T011 · **Commit**: `feat(web): soft semantic tone tokens`  
  **Files**: `apps/web/src/index.css`, `apps/web/src/theme/contrast-021.spec.ts`  
  **Done when**:
  - `--<tone>-soft`, `--<tone>-ink` for success, pending (the "advertencia" tone), danger, info, neutral, merged in both themes with the FR-007 values; dots `--success`, `--pending`, `--danger`, `--merged` unchanged; `--info` and `--neutral` added; all mapped in `@theme inline` (`bg-success-soft`, `text-success-ink` …).
  - Pairs added: ink on soft (6 tones × 2 themes, min 4.5) and dot on soft (6 × 2, min 3). The planner re-computed the table: all pass; the tightest is the light pending dot on soft at 3.21.
  - No `Tone` value is added to `StatusBadge` in this task (see plan.md `11 Q4).

- [x] **T015** Motion and typography tokens  
  **Tags**: FR-019, FR-024, AC-13, AC-17 · **Depends on**: T011 · **Commit**: `feat(web): transition and tracking utilities`  
  **Files**: `apps/web/src/index.css`  
  **Done when**:
  - `--duration-fast: 150ms` and an `@utility transition-ui` (properties: color, background-color, border-color, box-shadow, opacity; 150 ms ease-out) exist; the utility never lists width, height, margin or transform.
  - `--tracking-title: -0.02em` is in `@theme inline` so `tracking-title` exists.
  - The global `prefers-reduced-motion` block is kept as is.


## Phase 2 — Gates that cannot fail the current code (FR-025)

- [x] **T020** Design-policy gates: shadow-allowlist and glow  
  **Tags**: FR-025, AC-03 · **Depends on**: T012 · **Commit**: `test(web): add shadow-allowlist and glow design-policy rules`  
  **Files**: `scripts/check-design-policy.mjs`, `scripts/fixtures/design-policy/bad/*`, `scripts/fixtures/design-policy/ok/*`, `apps/web/src/design-policy.spec.ts`  
  **Done when**:
  - `shadow-allowlist` accepts only `shadow-none|card|popover|dialog` as a class (custom properties like `--shadow-card-value` are not matched); `shadow-md|lg|xl|2xl` keep failing as `large-shadow`.
  - `glow` is a function-based rule (the rule objects accept `test(line)` next to `pattern`): it parses `box-shadow` values and `shadow-[…]` arbitraries and fails on blur > 32 px or a colour that is not black/white/grey (chroma > 0.03).
  - Every new rule has a `bad` and an `ok` fixture; `node scripts/check-design-policy.mjs --self-test` fails if a rule is missing from `bad`; existing offenders (if any) are fixed in the same commit, not exempted.
  - `design-policy.spec.ts` (020 AC-04 list of rule ids) extended with the new ids, same assertions kept.


## Phase 3 — Apply elevation (FR-003)

- [x] **T030** Card primitive without border, with shadow-card  
  **Tags**: FR-003, AC-01 · **Depends on**: T012 · **Commit**: `feat(ui): borderless card with level-1 shadow`  
  **Files**: `packages/ui/src/components/card.tsx`, `apps/web/src/shared/components/borders.test.tsx`, `apps/web/e2e/primitives.spec.ts`  
  **Done when**:
  - `Card` = `rounded-lg bg-card text-card-foreground shadow-card`, no `border` class.
  - `borders.test.tsx` (020 AC-01) keeps its id but now expects `shadow-card` and no `border-border` on Card; the Table assertions stay until T033.
  - `e2e/primitives.spec.ts` (018 AC-07) card expectation changes from `["none","1px","8px"]` to the token value, `0px` border and `8px` radius; the test keeps its AC id and is not skipped.

- [x] **T031** Home cards, create section, vault section and login card on the card surface  
  **Tags**: FR-003, AC-01 · **Depends on**: T030 · **Commit**: `feat(web): move card-like blocks to the elevated surface`  
  **Files**: `apps/web/src/features/home/components/summary-card.tsx`, `apps/web/src/features/home/components/recent-activity.tsx`, `apps/web/src/features/home/components/frequent-tasks.tsx`, `apps/web/src/shared/components/create-section.tsx`, `apps/web/src/features/vault/components/vault-page.tsx`, `apps/web/src/features/auth/components/login-page.tsx`  
  **Done when**:
  - Every `rounded-lg border border-border bg-card` becomes `rounded-lg bg-card shadow-card` (find them with `rg "border border-border" apps/web/src packages/ui/src`; sidebar `border-r/border-b/border-t`, inputs and list separators stay).
  - `ProblemMessage` and the sticky decision panel in `approvals-page.tsx` keep their hairline (they are not cards); this is listed in the PR as a choice.
  - Existing component tests that assert the old classes are updated, same ids, none skipped.

- [x] **T032** DataTable container on shadow-card, header bg-muted, hairlines between rows  
  **Tags**: FR-003, AC-01 · **Depends on**: T030 · **Commit**: `feat(web): elevated data table container`  
  **Files**: `apps/web/src/shared/components/data-table.tsx`, `packages/ui/src/components/table.tsx`, `apps/web/src/shared/components/borders.test.tsx`, `apps/web/src/shared/components/data-table.test.tsx`, `apps/web/e2e/primitives.spec.ts`  
  **Done when**:
  - The table region wrapper is `overflow-hidden rounded-lg bg-card shadow-card` (keeps the named focusable scroll region of 020); header row `bg-muted`; separators `border-border` only between rows, none on the outer edge.
  - `e2e/primitives.spec.ts` measures the region wrapper (the `<table>` itself still has `box-shadow: none`).
  - 020 AC-01 (table uses `border-border` between rows) still holds; horizontal scroll at 375 px still works (`overflow-hidden` must not clip the scrollable inner).

- [x] **T033** Overlays: menus, select and dialog on popover/dialog surfaces  
  **Tags**: FR-003, AC-02 · **Depends on**: T012 · **Commit**: `feat(ui): popover and dialog elevation`  
  **Files**: `packages/ui/src/components/dropdown-menu.tsx`, `packages/ui/src/components/select.tsx`, `packages/ui/src/components/dialog.tsx`  
  **Done when**:
  - `DropdownMenuContent`, `DropdownMenuSubContent`, `SelectContent`: `bg-popover shadow-popover`, no `border`. `DialogContent`: `bg-popover shadow-dialog rounded-lg`, no `border` (the mobile nav override `bg-sidebar rounded-none` in `sidebar.tsx` keeps working).
  - Unit tests of the primitives updated to the new classes; overlay colour untouched.

- [x] **T034** MasterDetail panel at level 2  
  **Tags**: FR-003, AC-02 · **Depends on**: T012 · **Commit**: `feat(web): elevate the master-detail panel`  
  **Files**: `apps/web/src/shared/components/master-detail.tsx`, `apps/web/src/shared/components/master-detail.test.tsx`  
  **Done when**:
  - The detail `<section>` is `rounded-lg bg-card shadow-popover` with `p-4` inner padding; width stays 480 px from 1280 px (`xl:w-120` on the list column is untouched) and it stays sticky.
  - Inner blocks of `proposal-detail.tsx` that drew their own border are reviewed with `rg` and left unframed so the panel is the only frame.


## Phase 4 — Accent, selection and status (FR-005..008, 020, 025)

- [x] **T040** Button hover token, neutral skeleton, soft Badge variants  
  **Tags**: FR-006, FR-007, FR-008, AC-05, AC-15 · **Depends on**: T013, T014 · **Commit**: `feat(ui): accent hover token and soft badges`  
  **Files**: `packages/ui/src/components/button.tsx`, `packages/ui/src/components/skeleton.tsx`, `packages/ui/src/components/badge.tsx`, `apps/web/src/shared/components/borders.test.tsx`, `apps/web/src/theme/primitives.spec.ts`  
  **Done when**:
  - `Button` default: `bg-primary hover:bg-primary-hover` (no `/90`).
  - `Skeleton` = `motion-safe:animate-pulse rounded-md bg-muted`.
  - `Badge`: every variant is a soft pill with no accent fill (`default` and `outline` → `bg-neutral-soft text-neutral-ink border-transparent`, `secondary` → neutral soft, `destructive` → `bg-danger-soft text-danger-ink border-transparent`); `bg-primary` no longer appears in `badge.tsx` (the two variants in use are `secondary` and `destructive`).
  - `borders.test.tsx` Badge expectations moved to `border-transparent` with the same AC ids.

- [x] **T041** StatusBadge as soft pill that keeps its shape dot  
  **Tags**: FR-008, AC-06 · **Depends on**: T014 · **Commit**: `feat(web): soft status badge pill`  
  **Files**: `apps/web/src/shared/components/status-badge.tsx`, `apps/web/src/shared/components/status-badge.test.tsx`, `apps/web/src/tone-maps.spec.ts`, `apps/web/e2e/patterns-status.spec.ts`  
  **Done when**:
  - Root is `inline-flex h-6 items-center gap-2 rounded-full px-2 text-[13px] font-medium whitespace-nowrap` with `bg-<tone>-soft text-<tone>-ink` per tone (`gap-2`, not `gap-1.5`: 6 px is outside the 020 spacing scale and fails `layout-scale`); the `data-tone` and `data-tone-shape` hooks and the five shapes are unchanged.
  - The forced-colors rules in `index.css` still apply (shape keeps its border/background).
  - Component test and e2e assert height 24 px, soft background and ink colour equal to the tokens in light and dark (AC-06), and ink/soft ≥ 4.5.

- [x] **T042** Selected and active states use the selected tint  
  **Tags**: FR-006, FR-020, AC-05, AC-14 · **Depends on**: T013, T015 · **Commit**: `feat(web): selected tint for active nav item and rows`  
  **Files**: `apps/web/src/shell/sidebar-nav.tsx`, `apps/web/src/shared/components/data-table.tsx`, `packages/ui/src/components/table.tsx`, `apps/web/src/shell/theme-select.tsx`, `apps/web/src/shell/sidebar-nav.test.tsx`, `apps/web/src/shared/components/data-table.test.tsx`  
  **Done when**:
  - Sidebar link: inactive `text-muted-foreground`, hover `bg-accent`, current `aria-[current=page]:bg-selected aria-[current=page]:text-selected-foreground font-medium`; its icon is `text-brand-600 dark:text-brand-400` when current (planner check: brand-600 on the dark selected tint is only 2.36:1, brand-400 is 5.58:1).
  - DataTable row `aria-[current=true]:bg-selected` plus `font-medium` on the main cell; `TableRow` `data-[state=selected]:bg-selected`; hover stays `bg-accent` and is visibly different from selected (AC-14 asserts the two computed colours differ).
  - Selected option of the theme segmented control uses `bg-selected`.

- [x] **T043** Neutral Home links  
  **Tags**: FR-006, AC-05 · **Depends on**: T013 · **Commit**: `feat(web): neutral links on Inicio`  
  **Files**: `apps/web/src/features/home/components/recent-activity.tsx`, `apps/web/src/features/home/components/frequent-tasks.tsx`, `apps/web/src/features/home/components/summary-card.tsx`  
  **Done when**:
  - "Ver toda la actividad" is `text-foreground underline-offset-4 hover:underline` (the only remaining `text-primary` outside the button); frequent-task links and summary cards already use `text-foreground` / `hover:bg-accent` at 118c256, confirm with `rg`.
  - No prose link exists in the app today, so D-4 has no occurrence; the accent-scope allowlist therefore names only `button.tsx` and `sidebar-nav.tsx` (plus tests).

- [x] **T044** Gate accent-scope  
  **Tags**: FR-025, FR-006, AC-03, AC-05 · **Depends on**: T040, T042, T043 · **Commit**: `test(web): add accent-scope design-policy rule`  
  **Files**: `scripts/check-design-policy.mjs`, `scripts/fixtures/design-policy/bad/*`, `scripts/fixtures/design-policy/ok/*`, `apps/web/src/design-policy.spec.ts`  
  **Done when**:
  - Pattern flags `(bg|text|border|ring|fill|stroke|outline)-(primary|primary-hover|brand-<n>)` (with any variant prefix) outside `packages/ui/src/components/button.tsx`, `apps/web/src/shell/sidebar-nav.tsx` and `*.test.tsx|*.spec.ts`; `primary-foreground` is not flagged.
  - Bad/ok fixtures and self-test updated; the repo passes with zero exemptions.

- [x] **T045** Accent sweep over the eight views and login  
  **Tags**: FR-006, AC-05 · **Depends on**: T044 · **Commit**: `test(web): sweep accent usage across views`  
  **Files**: `apps/web/e2e/accent-scope.spec.ts (new)`  
  **Done when**:
  - For each of the 8 routes + login, light and dark, a computed-style sweep fails when any element outside the allowed roles (primary button, current nav item, focused element, `aria-current="true"` row, `aria-hidden` avatars) has hue 272 with chroma > 0.05; offenders are printed with tag and class.
  - Mocked API, no screenshots, no skips; test names cite `021 AC-05`.


## Phase 5 — Icons (FR-010..013)

- [x] **T050** Central icon module on lucide-react (dependency and first import together)  
  **Tags**: FR-010, FR-013, AC-07 · **Depends on**: T001 · **Commit**: `feat(web): central icon module on lucide-react`  
  **Files**: `apps/web/src/icons/index.ts`, `apps/web/src/icons/icons.test.tsx (new)`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/lint-fixtures/icons/deep-import.tsx (new)`, `scripts/check-lint-fixtures.mjs`  
  **Done when**:
  - `pnpm --filter @agentlab/web add lucide-react@1.72.0 --save-exact`: the lockfile diff adds exactly one pin (`lucide-react@1.72.0`, no dependencies of its own); `node scripts/check-new-deps.mjs --base origin/master` passes. The dependency and its first import land in the same commit (knip flags an unused dependency).
  - `icons/index.ts` (the only file that may import the library, `apps/web/ui.icons.json` stays `lucide-react`) imports per icon, e.g. `import House from "lucide-react/icons/house"`, and exports `IconName` and `Icon({ name, size = 16 })` for the 20 names: home→house, folder, lock, link, grid→layout-grid, box, git-branch, pulse→activity, inbox, search, user, building→building-2, check, alert→triangle-alert, info, x, chevron-right, download, plus, more→ellipsis (all 20 files exist in 1.72.0, checked by the planner).
  - Rendered svg has `width="16" height="16" stroke-width="1.5" aria-hidden="true" focusable="false"` and `stroke="currentColor"`; no CDN, no literal colour.
  - Lint enforcement: the existing `mas/icon-library` already makes any import of `lucide-react` or `lucide-react/*` outside `icons/index.ts` an error. A new negative fixture (a feature file importing `lucide-react/icons/house`, and one under `packages/ui`) is registered in `check-lint-fixtures.mjs` and must fail with `mas/icon-library`. Only if the packages/ui fixture does not fail, add a `no-restricted-imports` pattern for `lucide-react` in `eslint.config.js` (documented in the PR).

- [x] **T051** Sidebar icons from the central module; remove nav-icon.tsx  
  **Tags**: FR-011, AC-07 · **Depends on**: T050, T042 · **Commit**: `refactor(web): sidebar uses the central icon module`  
  **Files**: `apps/web/src/feature-routes.ts`, `apps/web/src/shell/types.ts`, `apps/web/src/shell/sidebar-nav.tsx`, `apps/web/src/shell/nav-icon.tsx (delete)`, `apps/web/src/shell/sidebar-nav.test.tsx`  
  **Done when**:
  - Each `featureRoutes` entry gains `icon: IconName` (/ house, /clients folder, /vault lock, /integrations link, /mcp-tools grid, /mcp-factory box, /approvals git-branch, /activity pulse) and `NavItem` carries it; the sidebar renders `<Icon name={item.icon} />`.
  - `nav-icon.tsx` is deleted with no remaining import; the 8 links keep their 16 px, 1.5 stroke svg, `aria-hidden`; a unit test asserts every route has an icon.

- [x] **T052** PageHeader icon pill and the eight pages  
  **Tags**: FR-011, AC-07 · **Depends on**: T050, T012 · **Commit**: `feat(web): icon pill in page headers`  
  **Files**: `apps/web/src/shared/components/page-header.tsx`, `apps/web/src/shared/components/page-layout.tsx`, `apps/web/src/shared/components/page-header.test.tsx`, `apps/web/src/features/*/components/*-page.tsx (8 pages)`  
  **Done when**:
  - `PageHeaderProps.icon: IconName` (required for the 8 views; Inicio uses house); pill `size-8 rounded-lg bg-card shadow-card` with a 16 px `text-muted-foreground` icon, 12 px (`gap-3`) before the title, as the first child of the title row; description stays under the title; the page still has exactly one `h1`.
  - Each of the 8 pages passes the same icon name as its `featureRoutes` entry; the pill is `aria-hidden` content only.
  - Header actions still align at the top edge and stack under 640 px (020 AC-03 assertions unchanged).

- [x] **T053** EmptyState with Icon in a 32 px pill; amend the empty-state gates  
  **Tags**: FR-012, FR-025, AC-08, AC-03 · **Depends on**: T050, T012, T020 · **Commit**: `feat(web): icon pill in empty states`  
  **Files**: `apps/web/src/shared/components/empty-state.tsx`, `apps/web/src/shared/components/filtered-empty-state.tsx`, `apps/web/src/shared/components/empty-state.test.tsx`, `scripts/check-design-policy.mjs`, `scripts/fixtures/design-policy/bad/*`, `scripts/fixtures/design-policy/ok/*`, `apps/web/e2e/layout-lists.spec.ts`  
  **Done when**:
  - `EmptyState` renders the pill `size-8 rounded-lg bg-card shadow-card` with `<Icon name="inbox">` (`search` in `FilteredEmptyState`) above the title; the literal 20 px `<svg>` at `empty-state.tsx` is removed.
  - Gate amendment (stricter, not looser): new rule `empty-state-icon-only` forbids a literal `<svg` or `<img` in `empty-state*.tsx`; `empty-state-prop-art` keeps rejecting `<svg>`/`<img>` passed as children of `<EmptyState>`; `<Icon>` is allowed. Fixtures and self-test updated. `empty-state-art` (list-state, problem-message) and `empty-state-image` stay.
  - 020 AC-07 tests (component and `layout-lists.spec.ts`:88) keep their ids and now expect a 32 px pill with a 16 px icon, no border, 48 px vertical padding.


## Phase 6 — Identity (FR-014, 015)

- [x] **T060** Avatar tokens and the pure avatar model  
  **Tags**: FR-014, AC-09, AC-04 · **Depends on**: T010, T011 · **Commit**: `feat(web): avatar tokens and deterministic initials`  
  **Files**: `apps/web/src/index.css`, `apps/web/src/shared/components/avatar-model.ts (new)`, `apps/web/src/shared/components/avatar-model.test.ts (new)`, `apps/web/src/theme/contrast-021.spec.ts`  
  **Done when**:
  - `--avatar-1-bg…8-fg` in both themes from the FR-014 formulas (hues 272, 155, 27, 235, 75, 330, 195, 305), mapped as `bg-avatar-1`/`text-avatar-1-fg`… in `@theme inline`; the worst text/background pair is added to the contrast spec (≥ 4.5; spec says 7.90 light / 9.00 dark).
  - `initials(name)`, `avatarBucket(name)` (FNV-1a 32-bit over the lower-cased, space-stripped name, modulo 8, with named constants for the offset basis and prime because `no-magic-numbers` is an error) and `isOpaqueActor(value)` (empty, UUID, `anonymous`) are pure.
  - Tests cite `021 AC-09`: "Enaex"→EN, "Banco Internacional"→BI, "ana.rojas"→AR, "javier.gomez"→JG, "", a UUID and "anonymous"→neutral; 100 repeats give the same bucket; 1 000 generated names use all 8 buckets and none exceeds 25 % (the planner pre-ran `cliente-N`, `user.N`, `Empresa N` generators: every bucket 12.2-12.9 %).

- [x] **T061** Avatar component  
  **Tags**: FR-014, AC-09, AC-10 · **Depends on**: T060, T050 · **Commit**: `feat(web): avatar component`  
  **Files**: `apps/web/src/shared/components/avatar.tsx (new)`, `apps/web/src/shared/components/avatar.test.tsx (new)`  
  **Done when**:
  - `Avatar({ name, size = 24 })` renders `<span aria-hidden="true">` `inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold` (`size-8` for 32; `text-xs` because `text-[12px]` fails `layout-scale`); bucket classes come from a literal 8-entry lookup so Tailwind sees them; the neutral variant is `bg-muted text-muted-foreground` with `<Icon name="user">`. No `<img>`.
  - Component test covers initials, neutral cases and both sizes.

- [x] **T062** Avatars next to client names  
  **Tags**: FR-015, AC-10 · **Depends on**: T061, T032 · **Commit**: `feat(web): avatars beside client names`  
  **Files**: `apps/web/src/features/clients/components/clients-page.tsx`, `apps/web/src/features/mcp-catalog/components/knowledge-servers.tsx`, `apps/web/src/features/integrations/components/integration-tables.tsx`, `apps/web/src/features/vault/components/vault-page.tsx`  
  **Done when**:
  - Avatar (24 px) + the unchanged visible name in the Clientes list and in every "Cliente" column of knowledge servers, connections, rules, deliveries and secrets (confirm each column with `rg "customer" apps/web/src/features`; the vault table column, if it exists, is included).
  - Rows still measure 40 px (e2e assertion on a seeded table); the name text stays in the DOM.

- [x] **T063** Avatars beside the actor in Auditoría  
  **Tags**: FR-015, AC-10 · **Depends on**: T061, T032 · **Commit**: `feat(web): avatar beside the audit actor`  
  **Files**: `apps/web/src/features/audit/components/activity-page.tsx`, `apps/web/src/features/audit/components/activity-page.test.tsx`  
  **Done when**:
  - Actor column renders Avatar + the actor text; opaque actors (UUID, `anonymous`) get the neutral avatar; the column stays `priority: "secondary"` (hidden under 768 px); rows keep 40 px.


## Phase 7 — Inicio with pulse (FR-016..018)

- [x] **T070** Daily series helper in America/Santiago  
  **Tags**: FR-017, AC-11 · **Depends on**: T001 · **Commit**: `feat(web): seven-day series helper`  
  **Files**: `apps/web/src/features/home/day-series.ts (new)`, `apps/web/src/features/home/day-series.test.ts (new)`  
  **Done when**:
  - `buildSeries(createdAts, now)` returns 7 counts, oldest to newest, bucketed by the Santiago calendar day with `Intl.DateTimeFormat` only (no new date library, no `getTime()`±day arithmetic: `mas/no-manual-date-math` stays silent).
  - Tests with a fixed clock cover: empty input, items older than 7 days ignored, a Chile DST-change week (no duplicated or skipped day), midnight boundaries, and the 100-item cap behaviour (+99 cap helper).

- [x] **T071** One list query per Home card  
  **Tags**: FR-017, AC-11 · **Depends on**: T070 · **Commit**: `feat(web): derive weekly series from existing list endpoints`  
  **Files**: `apps/web/src/features/home/api/dashboard.ts`, `apps/web/e2e/home-dashboard.spec.ts`, `apps/web/e2e/visual/shell.spec.ts`, `apps/web/e2e/layout-views.spec.ts`  
  **Done when**:
  - `useCount` becomes `useCardSeries` returning `{ total, series, weekCount }`; one request per card to the same endpoint with the card's filters plus `sort=createdAt&order=desc&pageSize=100`; `staleTime` 30 s and `retry: false` unchanged; a failing card does not affect the others.
  - Each `CountCard` gains its trend tone: clients success, secrets success, connections success, approvals pending ("nuevas"), failed deliveries danger; zero → neutral "Sin cambios".
  - `home-dashboard.spec.ts` asserts the new query by `URLSearchParams` (not by string order) and that no request has `pageSize=1`; the visual and layout mocks keep answering with `total`.

- [x] **T072** Sparkline component  
  **Tags**: FR-016, AC-11 · **Depends on**: T070 · **Commit**: `feat(web): seven-point sparkline`  
  **Files**: `apps/web/src/features/home/components/sparkline.tsx (new)`, `apps/web/src/features/home/components/sparkline.test.tsx (new)`  
  **Done when**:
  - 96×24 `<svg aria-hidden>` with one `<polyline fill="none" stroke="currentColor" strokeWidth="1.5">` in `text-muted-foreground`, no axes, 7 points, flat line when all zeros; `polyline` (not `path`/`rect`/`circle`/`line`) so `mas/no-handmade-charts` stays silent: the planner read the rule; the file carries no ESLint disable comment (see plan.md `11 Q1).
  - Hidden below 640 px (`hidden sm:block`).

- [x] **T073** SummaryCard with number, sparkline and trend badge  
  **Tags**: FR-016, AC-11 · **Depends on**: T071, T072, T014, T031 · **Commit**: `feat(web): pulse on the Inicio summary cards`  
  **Files**: `apps/web/src/features/home/components/summary-card.tsx`, `apps/web/src/features/home/components/trend-badge.tsx (new)`, `apps/web/src/features/home/components/summary-card.test.tsx`, `apps/web/src/locales/es-CL.json`  
  **Done when**:
  - Order inside the card (`gap-2`): label 13 px muted, number `text-2xl font-semibold leading-8 tracking-title tabular-nums`, sparkline, badge `h-5 rounded-full px-2 text-xs font-medium` with `bg-<tone>-soft text-<tone>-ink`; no accent colour; the whole card remains one link named like "Clientes activos: 3, 2 nuevos esta semana".
  - Copy keys `dashboard.trend.new`, `dashboard.trend.none` and the per-card variants ("+{{n}} esta semana", "{{n}} nuevas esta semana", "{{n}} esta semana", "Sin cambios"); badge capped at `+99`.
  - Zero-total hint kept; the failing card still shows "No disponible" + "Reintentar" and no sparkline; 020 AC-12 assertions (24 px number, no visible "Ver") still hold.

- [x] **T074** RelativeTime with one shared ticker  
  **Tags**: FR-018, AC-12 · **Depends on**: T001 · **Commit**: `feat(web): shared relative time`  
  **Files**: `apps/web/src/shared/components/relative-time.tsx (new)`, `apps/web/src/shared/components/relative-time.test.tsx (new)`, `apps/web/src/locales/es-CL.json`  
  **Done when**:
  - `<time dateTime title>` formatted with `Intl.RelativeTimeFormat("es-CL", { numeric: "auto" })`: 30 s → "ahora", 9 min → "hace 9 min", 3 h → "hace 3 h", 2 days → "hace 2 días", 10 days → short date (`formatDateTime`); `title` is the full date-time, `dateTime` the ISO string.
  - One module-level interval (60 s) shared by all instances through `useSyncExternalStore`, started on first subscriber and cleared on last; tests use a fixed clock and fake timers.

- [x] **T075** Recent activity rows and Auditoría date column  
  **Tags**: FR-018, AC-12, AC-10 · **Depends on**: T074, T061, T041, T031 · **Commit**: `feat(web): relative times and avatars in activity`  
  **Files**: `apps/web/src/features/home/components/recent-activity.tsx`, `apps/web/src/features/home/components/recent-activity.test.tsx`, `apps/web/src/features/audit/components/activity-page.tsx`  
  **Done when**:
  - Rows keep `min-h-10`: Avatar + event + StatusBadge on the left, actor and RelativeTime on the right; the short-id label for UUID actors stays.
  - Auditoría "Fecha" column: RelativeTime under 24 h, absolute short date after, full date always in `title` (D-3 default; Javier has not decided it, see plan.md `11 Q6).


## Phase 8 — Interaction (FR-019, 021, 023)

- [x] **T080** Apply transition-ui  
  **Tags**: FR-019, FR-023, AC-13 · **Depends on**: T015 · **Commit**: `feat(ui): common 150 ms transition`  
  **Files**: `packages/ui/src/components/button.tsx`, `packages/ui/src/components/input.tsx`, `packages/ui/src/components/native-select.tsx`, `packages/ui/src/components/textarea.tsx`, `packages/ui/src/components/table.tsx`, `packages/ui/src/components/dropdown-menu.tsx`, `packages/ui/src/components/select.tsx`, `apps/web/src/shell/sidebar-nav.tsx`, `apps/web/src/features/home/components/summary-card.tsx`, `apps/web/e2e/depth-surfaces.spec.ts (new)`  
  **Done when**:
  - `transition-ui` replaces the loose `transition-colors`/`transition-opacity` on Button, sidebar links, `TableRow`, link cards, Input/NativeSelect/Textarea, menu and select items; nothing animates width, height, margin or transform on hover; link-card hover is `hover:bg-accent`.
  - e2e (computed style): `transition-duration: 0.15s` and only the five properties; with `reducedMotion: "reduce"` the duration is ≤ 0.01 ms and no element has `animate-pulse` running.

- [x] **T081** Skeletons instead of "Cargando…"  
  **Tags**: FR-021, AC-15 · **Depends on**: T040 · **Commit**: `feat(web): skeleton loading states`  
  **Files**: `apps/web/src/features/auth/components/session-gate.tsx`, `apps/web/src/features/integrations/components/integrations-page.tsx`, `apps/web/src/features/mcp-factory/components/proposal-detail.tsx`, `apps/web/src/locales/es-CL.json`  
  **Done when**:
  - `session-gate`: shell skeleton (240 px sidebar with 8 bars of 36 px, header with 24 px and 16 px bars) in a container `aria-busy="true"` with an `sr-only` "Cargando"; `integrations-page`: two `Skeleton h-5 w-48`; `proposal-detail`: skeleton of its sections.
  - No visible "Cargando…" remains: the `common.loading` value drops the ellipsis and is only used as `aria-label`/`sr-only`; component tests and an e2e DOM check (`021 AC-15`) pass.


## Phase 9 — Toasts (FR-022, 023)

- [x] **T090** Toast primitive in packages/ui (dependency and first import together)  
  **Tags**: FR-022, AC-02, AC-16 · **Depends on**: T012, T015 · **Commit**: `feat(ui): toast primitive on @radix-ui/react-toast`  
  **Files**: `packages/ui/src/components/toast.tsx (new)`, `packages/ui/package.json`, `pnpm-lock.yaml`, `apps/web/src/dependency-scope.spec.ts`  
  **Done when**:
  - `pnpm --filter @agentlab/ui add @radix-ui/react-toast@1.3.1 --save-exact`: the lockfile diff adds exactly one pin; every transitive Radix pin it needs is already in the lockfile at the same version (checked by the planner); `check-new-deps` passes; the new export `./components/toast` is added to `packages/ui/package.json`.
  - `toast.tsx` (shadcn-style wrappers, generic, no i18n, no app imports): `ToastProvider`, `ToastViewport` (`fixed bottom-6 right-6`, max 360 px, `left-4 right-4` under 640 px, `gap-2`, high z-index above the dialog overlay), `Toast` (`rounded-lg bg-popover p-3 shadow-popover`, fade in 150 ms; the slide is `motion-safe:` only), `ToastTitle` (`text-sm font-medium`), `ToastDescription` (`text-[13px] text-muted-foreground`), `ToastClose` (`size-8`).
  - `dependency-scope.spec.ts`: the 019 AC-12 and 020 AC-18 set assertions are rewritten as "previous set plus the two 021-approved packages" (web 19 deps, ui 11) with a comment quoting Javier's approval; the PR body lists the file under "Excepciones de gates".

- [x] **T091** Toast store, hook, Toaster and AppShell mount  
  **Tags**: FR-022, FR-023, AC-16, AC-18 · **Depends on**: T090, T050 · **Commit**: `feat(web): toast provider and useToast hook`  
  **Files**: `apps/web/src/shared/hooks/toast-store.ts (new)`, `apps/web/src/shared/hooks/use-toast.ts (new)`, `apps/web/src/shared/components/toast.tsx (new)`, `apps/web/src/shell/app-shell.tsx`, `apps/web/src/shell/app-shell.test.tsx`, `apps/web/src/locales/es-CL.json`  
  **Done when**:
  - Framework-free store (`useSyncExternalStore`): `push({ tone, title, description })`, `dismiss(id)`, at most 3 open toasts (the oldest is dismissed first), closed toasts removed from the store shortly after closing.
  - `useToast()` returns `{ success, danger, info }`; outside a provider it is a no-op so the ~40 existing tests that render forms keep passing.
  - `Toaster` in `shared/components/toast.tsx`: Radix provider with `label=t("toast.region")` (viewport region, F8 hotkey kept), success/info `type="background"` with 5 000 ms, danger `type="foreground"` with `Infinity`; tone icon via `<Icon>` (check / triangle-alert / info) in the tone's ink colour; close button `aria-label=t("toast.dismiss")`; the timer pauses on hover and on focus (Radix viewport behaviour, asserted in a test); nothing moves focus.
  - Mounted once in `AppShell` around `SessionGate` children. Copy keys per spec: `toast.dismiss` "Cerrar aviso", `toast.region`; no literal copy in components (`mas/no-literal-copy`).
  - Tests (fake timers): auto-close at 5 s, danger persists, pause on hover/focus, 4th toast evicts the oldest, reduced motion leaves no `translate` class applied.

- [x] **T092** Creation toasts replace the saved status line  
  **Tags**: FR-022, AC-16 · **Depends on**: T091, T031 · **Commit**: `feat(web): creation toast`  
  **Files**: `apps/web/src/shared/components/create-section.tsx`, `apps/web/src/shared/hooks/use-create-section.ts`, `apps/web/src/features/clients/components/clients-page.tsx`, `apps/web/src/features/vault/components/vault-page.tsx`, `apps/web/src/features/integrations/components/integrations-page.tsx`, `apps/web/src/features/mcp-catalog/components/knowledge-servers.tsx`, `apps/web/src/features/mcp-factory/components/mcp-factory-page.tsx`, `apps/web/src/locales/es-CL.json`, `apps/web/src/shared/components/create-section.test.tsx`, `apps/web/e2e/patterns-forms.spec.ts`  
  **Done when**:
  - `CreateSection` gets an `entity` prop (customer, product, repository, secret, connection, rule, proposal, knowledgeServer; 8 call sites) and its announcer pushes `toast.created.<entity>` instead of setting `isSaved`; the `<p role="status">` line and the key `createSection.saved` are removed (`check-i18n` flags unused keys). The seven form files that call `useAnnounceCreated()` stay unchanged.
  - Copy is one key per entity so gender agrees ("Cliente creado", "Conexión creada", "Regla creada", …); see plan.md `11 Q5.
  - `patterns-forms.spec.ts`:100 (019 AC-08) now expects the toast; both ids are cited.

- [x] **T093** Save-failure toasts  
  **Tags**: FR-022, AC-16 · **Depends on**: T092 · **Commit**: `feat(web): danger toast on failed saves`  
  **Files**: `apps/web/src/features/clients/hooks/use-create-submit.ts`, `apps/web/src/features/integrations/hooks/create-submit.ts`, `apps/web/src/features/vault/components/secret-form.tsx`, `apps/web/src/features/mcp-factory/components/proposal-form.tsx`, `apps/web/src/features/mcp-catalog/components/knowledge-server-form.tsx`, `apps/web/src/features/clients/components/repository-form.tsx`, `apps/web/src/shared/components/problem-message.tsx`, `apps/web/src/locales/es-CL.json`  
  **Done when**:
  - On a failed create the form still shows its server message AND a danger toast with a short es-CL cause built from the existing `problemKey(error)` mapping; the toast does not auto-close.
  - A 500 on save is covered by a component test per hook and by the e2e in T095.

- [x] **T094** Approve, reject, rotate, revoke and sync toasts  
  **Tags**: FR-022, AC-16 · **Depends on**: T091 · **Commit**: `feat(web): action toasts for decisions, secrets and sync`  
  **Files**: `apps/web/src/features/pr-governance/components/decision-panel.tsx`, `apps/web/src/features/vault/components/vault-page.tsx`, `apps/web/src/features/mcp-catalog/components/knowledge-servers.tsx`, `apps/web/src/locales/es-CL.json`, `apps/web/src/features/pr-governance/components/decision-panel.test.tsx`  
  **Done when**:
  - Success toasts: `toast.approved` "Propuesta aprobada", `toast.rejected` "Propuesta rechazada", `toast.rotated` "Secreto rotado", `toast.revoked` "Secreto revocado" (new copy, spec lists revoke without text), `toast.syncStarted` "Sincronización iniciada"; failures raise the danger toast from T093.
  - The reject toast fires when the confirm dialog has closed or while it closes; a test proves it is announced (a modal Radix dialog marks outside content `aria-hidden`, see plan.md `9 R8).

- [x] **T095** Toast e2e: live region, timing, size, focus  
  **Tags**: FR-022, FR-023, AC-16, AC-18, AC-02 · **Depends on**: T092, T093, T094 · **Commit**: `test(web): toast behaviour and accessibility`  
  **Files**: `apps/web/e2e/toast.spec.ts (new)`  
  **Done when**:
  - Approve a proposal and create a client: toasts appear; the visible toast uses `shadow-popover`; the live announcement is polite (`role="status" aria-live="polite"`) for success and assertive (`aria-live="assertive"`) for the 500 error (Radix announces through its own region: see plan.md `9 R7); with `page.clock` both success toasts close at 5 s, pause on hover and on keyboard focus, the error one stays; close button ≥ 32 px; 4 toasts leave 3; Tab order is unchanged and focus never jumps to the toast; reduced motion has no translate; 375 px width is viewport − 32 px.
  - axe: zero violations with a toast on screen, both themes.


## Phase 10 — Typography (FR-024)

- [x] **T100** Type hierarchy and tracking  
  **Tags**: FR-024, AC-17 · **Depends on**: T015, T052 · **Commit**: `feat(web): title weight and tracking`  
  **Files**: `apps/web/src/shared/components/page-header.tsx`, `apps/web/src/shared/components/page-section.tsx`, `apps/web/src/shared/components/create-section.tsx`, `apps/web/src/features/home/components/*.tsx`, `apps/web/src/shared/components/data-table.tsx`, `apps/web/e2e/depth-surfaces.spec.ts (extend)`  
  **Done when**:
  - `h1` `text-2xl font-semibold leading-8 tracking-title`; section `h2` `text-base font-semibold leading-6 tracking-title`; `h3` `text-sm font-semibold`; secondary text `text-muted-foreground`; first-column names `font-medium text-foreground`; form labels `text-[13px] font-medium`; no tracking on text ≤ 14 px.
  - e2e sweep on the 8 views: weights 400/500/600 only, `h1` 24 px / −0.48 px, `h2` 16 px / −0.32 px, every font-size in {12, 13, 14, 16, 24} px.


## Phase 11 — Verification and guards

- [x] **T110** Surface and elevation e2e in both themes  
  **Tags**: FR-001, FR-002, FR-003, FR-004, AC-01, AC-02 · **Depends on**: T030, T031, T032, T033, T034 · **Commit**: `test(web): surface and elevation measurements`  
  **Files**: `apps/web/e2e/depth-surfaces.spec.ts (extend)`  
  **Done when**:
  - On Inicio, Herramientas MCP and Auditoría, light and dark: canvas, sidebar and card computed backgrounds equal the FR-001 values (converted to rgb) and differ pairwise; card `border-top-width: 0px` and `box-shadow` equals the `--shadow-card-value` token read through a probe element.
  - Open row menu, dialog and the master-detail panel: `box-shadow` equals popover/dialog tokens, no blur above 32 px; `forced-colors: active` adds a 1 px border to card, popover and dialog.

- [x] **T111** Accessibility matrix  
  **Tags**: FR-006, FR-024, AC-18 · **Depends on**: T095, T100, T081 · **Commit**: `test(web): axe and keyboard matrix for 021`  
  **Files**: `apps/web/e2e/depth-a11y.spec.ts (new)`  
  **Done when**:
  - axe, zero violations, on the 8 routes + login × light/dark × 1440/375 px with mocked data (reuse `layout-helpers`).
  - Keyboard: Tab goes filters → table → pager with a visible focus ring (2 px, `--ring`) on the new surfaces; Escape closes a toast only when focus is inside it.

- [x] **T112** Traceability and scope guard  
  **Tags**: FR-026, FR-027, AC-19 · **Depends on**: T095, T110, T111, T045 · **Commit**: `test(web): 021 traceability and dependency scope`  
  **Files**: `apps/web/src/dependency-scope.spec.ts`, `specs/021-depth-and-color/tasks.md`  
  **Done when**:
  - `node scripts/check-spec-traceability.mjs --spec specs/021-depth-and-color` passes: every AC-01…AC-19 has at least one test whose name cites `021 AC-NN`.
  - `dependency-scope.spec.ts` has a 021 block asserting the exact dependency delta (`lucide-react` in web, `@radix-ui/react-toast` in ui, versions exact).
  - Diff audit (command in plan.md `10): nothing changed under `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts` or CASL.

- [x] **T113** Size and dependency gates  
  **Tags**: FR-027, AC-19 · **Depends on**: T090, T050, T073, T112 · **Commit**: `chore(web): record size and dependency gates`  
  **Files**: `~/.cache/agentlab-021/size-after.txt`  
  **Done when**:
  - `pnpm build` then `node scripts/check-size-budget.mjs --require-bundle` passes with `.size-limit.json` untouched; the compressed delta against `baseline.txt` is recorded (planner estimate: single-digit to low-double-digit kB). If the headroom is smaller than the delta, STOP and report; do not raise the limit, and consider lazy-loading `Toaster`.
  - `node scripts/check-new-deps.mjs --base origin/master` reports exactly 2 new pins (`lucide-react`, `@radix-ui/react-toast`); `pnpm audit --prod` shows no new advisory.


## Phase 12 — Visual baselines and close (needs Javier)

- [x] **T120** Add the three approved visual baselines  
  **Tags**: FR-022, FR-012, FR-014, AC-19 · **Depends on**: T095, T053, T063 · **Commit**: `test(web): add toast, empty state and activity avatar baselines`  
  **Files**: `apps/web/e2e/visual/depth.spec.ts (new)`, `apps/web/e2e/visual/fidelity-map.json`, `apps/web/e2e/visual/depth.spec.ts-snapshots/toast-light-linux.png`, `apps/web/e2e/visual/depth.spec.ts-snapshots/empty-state-light-linux.png`, `apps/web/e2e/visual/depth.spec.ts-snapshots/activity-avatars-dark-linux.png`, `apps/web/src/dependency-scope.spec.ts`  
  **Done when**:
  - Three screens opted in: `toast-light` (success toast on screen; the page clock is frozen with `page.clock` so the 5 s timer cannot fire), `empty-state-light`, `activity-avatars-dark` (Auditoría with avatars and soft badges); the `fidelity-map.json` list and the 020 AC-18 list test grow by those three names.
  - Generated only with `--update-snapshots=missing` so no existing PNG is rewritten; `git status` afterwards shows exactly three new PNGs and no modified PNG (these three are the ones Javier approved: "Sí, súmalas").

- [x] **T121** Visual comparison of the ten existing baselines, then stop for approval  
  **Tags**: AC-19 · **Depends on**: T120, T113 · **Commit**: `(no commit)`  
  **Files**: `~/.cache/agentlab-021/visual-diff.txt`  
  **Done when**:
  - Run the visual compare (no `--update-snapshots`) twice: at the committed tolerance (per-pixel threshold 0.2, `maxDiffPixelRatio` 0.01) and at threshold 0 (computed outside the repo, the config is not changed). Measured 2026-12-16 (UTC-3) at `c2b8bdc`, after the review fixes: at the default tolerance **5 of the 10 existing baselines fail** (`home-dashboard-light`, `approvals-master-detail-dark`, `create-section-light`, `mcp-tools-empty-light`, `activity-mobile-dark`) and the other five pass only because their change stays under 1 % of the pixels; at threshold 0 **9 of the 10 change** and only `home-card` is identical; the 3 new baselines pass at the default tolerance and differ by 0.4 % at threshold 0. Per-baseline counts in ``/.cache/agentlab-021/t121-r2/summary.md`. The list of failing screens and the cropped diffs (`scripts/visual-diff-for-agent.mjs`, at most two rounds) are saved; nothing is regenerated and no ad hoc screenshot is taken by the agent (constitution: no ad hoc screenshots).
  - Report to Haru for Javier: the ten screens, why each changed, and the three new baselines. This task ends here until Javier answers in his own words.
  - Closed 2026-12-16 15:42 (UTC-3): Javier answered "Sí, regenera esas 9 y las 3 nuevas" (see T122).

- [x] **T122** Regenerate only the baselines Javier approves  
  **Tags**: AC-04, AC-19 · **Depends on**: T121 · **Commit**: `test(web): regenerate visual baselines approved by Javier`  
  **Files**: `apps/web/e2e/visual/*-snapshots/*.png (only the approved ones)`  
  **Done when**:
  - Only after Javier's explicit approval (SC-006, D-5), regenerate the approved screens with `--update-snapshots -g "<name>"` one by one; a screen he rejects is not regenerated and its test stays red until fixed.
  - Separate commit; its message and the PR body quote the approval.
  - Closed 2026-12-16: Javier approved at 15:42 (UTC-3), answering the question card about regenerating the 9 existing baselines that changed and the 3 new ones, without touching the thresholds or home-card: "Sí, regenera esas 9 y las 3 nuevas". Regenerated exactly those 12 (`shell-light`, `shell-dark`, `home-dashboard-light`, `table-light`, `login-light`, `approvals-master-detail-dark`, `create-section-light`, `mcp-tools-empty-light`, `activity-mobile-dark`, `toast-light`, `empty-state-light`, `activity-avatars-dark`) in one run of the visual config that excluded home-card by grep (the listed run held exactly those 12 tests). `home-card-linux.png` is byte-identical (sha256 `d1a7a94c…`), and `playwright.visual.config.ts` and the tolerances are unchanged. The new PNGs are byte-identical to the T121 round 2 actuals, and a compare run afterwards passes 13 of 13.

- [ ] **T123** Final verify and PR draft  
  **Tags**: AC-03, AC-19 · **Depends on**: T122 · **Commit**: `(PR)`  
  **Files**: `(PR body)`  
  **Done when**:
  - `nice -n 19 ionice -c 3 pnpm verify` exits 0 (it loads `.env.local` itself through `scripts/with-env-local.sh`); log in `~/.cache/agentlab-021/verify.log`; no ESLint disable comments, TypeScript ignore directives, `.skip` or `.only` in the diff (`check-gate-gaming` clean).
  - Draft PR (not Ready for review) with What / Why / How to test / Tests, an empty "Excepciones de gates" apart from `dependency-scope.spec.ts`, and the risks list; no push until Javier says so (AGENTS.md).


## Coverage

### Functional requirements → tasks

| FR | Topic | Tasks |
| --- | --- | --- |
| FR-001 | surface tokens | T011, T110 |
| FR-002 | elevation scale | T012, T110 |
| FR-003 | where each surface applies | T030, T031, T032, T033, T034, T110 |
| FR-004 | forced-colors border | T012, T110 |
| FR-005 | brand scale and tokens | T013 |
| FR-006 | accent in four places | T040, T042, T043, T044, T045, T111 |
| FR-007 | soft semantic tokens | T014, T040 |
| FR-008 | StatusBadge soft pill | T040, T041 |
| FR-009 | contrast pairs | T010 |
| FR-010 | icon module | T050 |
| FR-011 | sidebar and PageHeader icons | T051, T052 |
| FR-012 | empty-state icon | T053, T120 |
| FR-013 | icon library | T050 |
| FR-014 | Avatar | T060, T061, T120 |
| FR-015 | where avatars go | T062, T063 |
| FR-016 | summary card | T072, T073 |
| FR-017 | series without backend | T070, T071 |
| FR-018 | recent activity and relative time | T074, T075 |
| FR-019 | transitions | T015, T080 |
| FR-020 | active row and item | T042 |
| FR-021 | skeletons | T081 |
| FR-022 | toasts | T090, T091, T092, T093, T094, T095, T120 |
| FR-023 | reduced motion | T080, T091, T095 |
| FR-024 | type hierarchy | T015, T100, T111 |
| FR-025 | gates | T020, T044, T053 |
| FR-026 | traceability | T002, T112 |
| FR-027 | no backend, deps delta only | T112, T113 |

### Acceptance criteria → tasks → tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T011, T012, T030, T031, T032, T110 | contrast-021.spec.ts, borders.test.tsx, e2e/primitives.spec.ts, e2e/depth-surfaces.spec.ts |
| AC-02 | T012, T033, T034, T090, T095, T110 | e2e/depth-surfaces.spec.ts, e2e/toast.spec.ts, master-detail.test.tsx |
| AC-03 | T020, T044, T053, T123 | design-policy.spec.ts, `check-design-policy --self-test`, `pnpm lint` |
| AC-04 | T010, T011, T013, T014, T060, T122 | contrast-021.spec.ts, avatar-model.test.ts |
| AC-05 | T013, T040, T042, T043, T044, T045 | e2e/accent-scope.spec.ts, design-policy.spec.ts, sidebar-nav.test.tsx |
| AC-06 | T014, T041 | status-badge.test.tsx, tone-maps.spec.ts, e2e/patterns-status.spec.ts |
| AC-07 | T050, T051, T052 | icons.test.tsx, sidebar-nav.test.tsx, page-header.test.tsx, e2e/layout.spec.ts |
| AC-08 | T053 | empty-state.test.tsx, e2e/layout-lists.spec.ts, e2e/visual/depth.spec.ts |
| AC-09 | T060, T061 | avatar-model.test.ts, avatar.test.tsx |
| AC-10 | T061, T062, T063, T075 | avatar.test.tsx, activity-page.test.tsx, e2e/layout-lists.spec.ts |
| AC-11 | T070, T071, T072, T073 | day-series.test.ts, summary-card.test.tsx, sparkline.test.tsx, e2e/home-dashboard.spec.ts |
| AC-12 | T074, T075 | relative-time.test.tsx, recent-activity.test.tsx |
| AC-13 | T015, T080 | e2e/depth-surfaces.spec.ts |
| AC-14 | T042 | data-table.test.tsx, sidebar-nav.test.tsx, e2e/depth-surfaces.spec.ts |
| AC-15 | T040, T081 | session-gate / integrations-page / proposal-detail tests, e2e DOM check |
| AC-16 | T090, T091, T092, T093, T094, T095 | toast-store tests, toast.tsx tests, create-section.test.tsx, e2e/toast.spec.ts |
| AC-17 | T015, T100 | e2e/depth-surfaces.spec.ts |
| AC-18 | T091, T095, T111 | e2e/depth-a11y.spec.ts, e2e/toast.spec.ts |
| AC-19 | T001, T112, T113, T120, T121, T122, T123 | dependency-scope.spec.ts, `check-new-deps`, `check-size-budget`, diff audit, visual compare |

### Approved deviations and decisions → tasks

| Decision | Tasks |
| --- | --- |
| DV-1 shadows on cards and tables | T012, T030, T031, T032, T033, T034 |
| DV-2 icon in the empty state | T053 |
| DV-3 sparkline and trend on Inicio | T070, T071, T072, T073 |
| DV-4 toast instead of "<Entidad> creado" | T090, T091, T092 |
| DV-5 soft badges and tinted active item | T014, T041, T042 |
| DV-6 neutral Inicio links | T043 |
| Dependencies (lucide-react, toast library) | T050, T090, T113 |
| Baselines (3 new approved; 10 existing need approval) | T120, T121, T122 |

Every FR-001…FR-027 and AC-01…AC-19 appears in at least one task (checked by script when this file was generated).

## Implementation notes and deviations (Developer, 2026-12-16)
- T001: branch created from `master` at 6115993 (020 merged with `--no-ff`), not from 118c256. No tracked file changed, so there is no T001 commit; the baselines are in `~/.cache/agentlab-021/baseline.txt` (size-limit 309477 B of 500000 B, headroom 190523 B; typecheck green; web tests 62 files / 218 tests green).
- T002: `.specify/` is in `.gitignore`, so the `.specify/feature.json` switch to 021 and the two `approved-libraries.md` rows (lucide-react, @radix-ui/react-toast, citing Javier 2026-12-15 22:08; Haru confirmed editing the preset copy is allowed) are local only and not part of any commit. The spec references `019 US3 AC-1` / `US2 AC-1` were reworded to `escenario 1` so the traceability gate does not require a `021 AC-1` test; 021's own AC-01..AC-19 are unchanged.
- T013: `--sidebar-accent` is the literal value of `--selected` (not `var(--selected)`) in both themes, because the 018 contrast harness reads only literal oklch tokens and its pairs P08/P16/P30/P50 use `sidebar-accent`; a test asserts the two tokens are equal (the alias).
- T020: `shadow-allowlist` ignores `*.test.*`/`*.spec.*` files (a test names classes and the rule id itself without styling anything); `glow` also reads `--shadow-*` custom-property values in CSS, so the FR-002 token values in `index.css` are checked.
- T031: `ProblemMessage` and the sticky decision panel in `approvals-page.tsx` keep their hairline border (they are not cards); to be listed in the PR as a choice.
- T032: the elevated surface is the named scroll region itself (`overflow-x-auto rounded-lg bg-card shadow-card`) instead of an `overflow-hidden` wrapper: `overflow-x-auto` already clips the rounded corners, horizontal scroll at 375 px keeps working, and the region's own focus ring is not clipped by an `overflow-hidden` parent. The pinned actions column uses `bg-muted` (header) and `bg-card` (cells) to match the new surfaces.
- T033: no unit tests existed for the overlay primitives, so `apps/web/src/shared/components/overlays.test.tsx` (new) asserts the Dialog and DropdownMenu classes (`021 AC-02`) and that the mobile navigation override (`rounded-none bg-sidebar`) still wins.
- T034: `rg border` found no bordered inner block in `proposal-detail.tsx`, but its outer `Card` now draws `shadow-card`, which would frame the content a second time inside the level-2 panel; the outer wrapper became a plain `div` (same `aria-label`, same `CardHeader`/`CardContent` spacing) so the panel is the only frame.
- T041: `tone-maps.spec.ts` needed no change (tone maps are unchanged); the colour checks of the e2e use a new shared helper `apps/web/e2e/color-helpers.ts` (oklch/rgb to WCAG luminance on the Node side) because canvas pixel reads trip `mas/no-handmade-charts`.
- T042: the theme segmented control's track moved from `bg-sidebar-accent` (now the brand selected tint) to `bg-background`, and its checked option uses `bg-selected text-selected-foreground`. The current nav item's icon colour is set on a wrapper `span` (`group-aria-[current=page]:text-brand-600 dark:...:text-brand-400`). Sidebar hover is `bg-accent`.
- T043: confirmed with `rg` that frequent-task links and the summary cards already used `text-foreground`/`hover:bg-accent`; only "Ver toda la actividad" changed.
- T045: the sweep found the theme-select checked option using selected-foreground (brand-700, chroma 0.15) in light; it now uses text-foreground on bg-selected (chroma 0.03), so the accent stays in its four roles. Avatars are exempt through [aria-hidden=true][data-avatar], so T061 adds data-avatar. Also fixed a typecheck error left by T042 in data-table.test.tsx (separate commit e4f1adf).
- T050: icons/index.ts keeps the .ts name that ui.icons.json and mas/icon-library point at, so Icon uses createElement instead of JSX. Both deep-import fixtures (apps/web and packages/ui) fail with mas/icon-library, so no extra no-restricted-imports pattern was needed. knip flagged contrast-math luminance as an unused export left by T011; it is now private (commit 42c4311).
- T050/T052: tasks.md amends dependency-scope.spec.ts only at T090, but lucide-react lands in T050, so the web half (19 deps, with lucide-react pinned to 1.72.0) was amended in place right away (commit after T051). The ui half waits for T090. home-page.test 018 AC-05 'without icons' now ignores the decorative header pill ([data-page-icon]). page-header.test 020 AC-03 walks one more level because the h1 sits in the pill row.
- T053: empty-state-svg-visible and empty-state-image stay; the new empty-state-icon-only rule is stricter (no literal svg or img at all). The ok fixture shows <Icon> is allowed. layout-lists.spec.ts also carries the 020 AC-09 header-band amendment: T032 made the header row bg-muted, and that e2e still expected transparent. layout.spec.ts 020 AC-11 now expects the pill at x=16 and the h1 at 60 (separate test commit).
- T060: vitest only collects src/**/*.spec.ts and *.test.tsx, so the pure test is avatar-model.spec.ts, not avatar-model.test.ts.
- T061: Avatar carries data-avatar, which the T045 sweep uses to exempt decorative avatars (bucket 1 is hue 272).
- T062: no secrets (vault) table has a Cliente column (the customer is only a filter), so only the Clientes list, knowledge servers, connections, rules and deliveries got the avatar. A small AvatarName helper (avatar plus the visible name with its title) lives in avatar.tsx. The e2e/avatars.spec.ts row-height check (40 px) passed together with layout-lists and layout (29 passed, e2e-avatars.log). Also: oxlint --deny-warnings flagged complexity/max-params in accent-scope.spec.ts, color-helpers.ts and empty-state.test.tsx, fixed in a separate test commit.
- T070: the test is day-series.spec.ts (vitest collects only *.spec.ts for .ts). mas/no-fixed-locale forbids a pinned locale such as en-CA, so the day key is built from formatToParts on a locale-less Intl.DateTimeFormat. weekTotal() is the +99 cap helper.
- T071: the visual shell.spec.ts and layout-views.spec.ts mocks match by path prefix and already answer with total and items [], so they needed no edit; the series is all zeros there, which keeps the visual references deterministic. The tone lives on each CountCard as trend (success/pending/danger). e2e home-dashboard and layout-views: 13 passed (e2e-t071.log).
- T073: the card's accessible name comes from its visible content (label, number, badge text, for example 'Clientes activos 12 Sin cambios'), not an aria-label. An aria-label 'Clientes activos: 12, Sin cambios' failed axe label-content-name-mismatch, so no dashboard.cardName key was added. Badge copy: dashboard.trend.new '{{n}} esta semana' (success shows '+n'), dashboard.trend.newPending '{{n}} nuevas esta semana', dashboard.trend.none 'Sin cambios'; danger reads 'n esta semana'; '+99' when capped. The home-dashboard e2e now expects 5 sparklines and 5 badges instead of 0 svg. e2e: home-dashboard, layout-views and accent-scope gave 28 passed; the 3 failures were an axe-sweep timeout under load plus the known port-respawn refusals after it, and layout-views alone then gave 9 passed (e2e-t073.log, e2e-t073b.log).
- T074: with numeric 'auto', Intl gives 'anteayer' for two days ago, but the task expects 'hace 2 días'. So 'auto' is used only for the under-a-minute case ('ahora'), and 'always' with style 'short' everywhere else ('hace 9 min', 'hace 3 h', 'hace 2 días'). The shared ticker is a class instance, because mas/no-module-state forbids module-level let/Set. No new locale keys were needed. RelativeTime also takes a fallback prop, which T075 uses for the Auditoría absolute date.
- T075: the Auditoría date column keeps its responsive absolute date (short without year under 768 px) as the RelativeTime fallback after 24 h, and the full date sits in the time title. Recent-activity rows show the Avatar for the actorId; UUID actors keep the short 'Usuario xxxxxxxx' label and get the neutral avatar. e2e layout-lists, home-dashboard and avatars: 28 passed (e2e-t075.log). Relative times depend on the clock, so the visual specs get a fixed page clock in T120.
- T080: Badge, the Dialog close button and the theme segmented control also moved from transition-colors/opacity to transition-ui, so no loose transition-colors is left anywhere. e2e depth-surfaces and primitives: 6 passed (e2e-t080.log).
- T081: the 021 AC-15 e2e DOM check lives in e2e/depth-surfaces.spec.ts: it holds /me with a route gate, sees the busy shell skeleton and no 'Cargando…', then releases it (14 passed with shell.spec, e2e-t081.log). The new component test is session-gate.test.tsx; proposal-detail and integrations-page each gained a 021 AC-15 test.
- T090: the lockfile adds only the @radix-ui/react-toast 1.3.1 pin; its Radix dependencies were already pinned. check-new-deps: 'check-new-deps ok (2 nuevos)'. ToastClose takes a label prop, like DialogContent's closeLabel, so the primitive carries no copy.
- T091: the store is a ToastStore class, because mas/no-module-state forbids module-level state; ToastHost owns one instance per shell. Item flag is isOpen (naming-convention). Copy keys: toast.label 'Aviso' (Radix provider label), toast.region 'Avisos ({hotkey})' (the viewport region, F8), toast.dismiss 'Cerrar aviso'. The pure store test is toast-store.spec.ts. check-i18n also flagged the T073 trend keys as orphans, because they were chosen through a ternary; fixed with literal t() calls (separate fix commit).
- T092: CreateSection takes a required entity prop; created copy lives in toast.created.<entity> through a literal i18nKey map (check-i18n needs literal keys). The saved status line and createSection.saved are gone; create-section.test wraps the harness in ToastHost; patterns-forms 019 AC-08 now also cites 021 AC-16 and expects 'Secreto creado' in the Avisos region and no status inside the section.
- T093: new shared hook use-failure-toast.ts (useFailureToast) raises toast.saveFailed 'No se pudo guardar' with t(problemKey(error)) as description; problem-message.tsx itself unchanged. createSubmit takes a failed callback, so rule-form.tsx and connection-form.tsx (not in the task's file list) pass useFailureToast(). Component tests: use-create-submit.test.tsx (500) and create-submit.test.tsx (409).
- T094: toasts toast.approved/rejected/rotated/revoked/syncStarted; failures use useFailureToast. New shared/hooks/use-after-close.ts defers the reject AND revoke toasts (success or danger) until the confirm dialog's onOpenChange(false), so they are not raised under aria-hidden content (plan R8). decision-panel.test adds 3 021 AC-16 tests. Found while running mcp-factory e2e: a T042 regression (dark compact proposal link text-primary on bg-selected = 4.22:1, axe color-contrast) fixed in a separate commit with group-aria-[current=true]:text-selected-foreground on that link; e2e-t094b.log 15 passed.
- T095: e2e/toast.spec.ts (7 tests, e2e-t095c.log 7 passed). The page clock is installed then paused (pauseAt), and timers are moved with runFor; axe needs page.clock.resume() first or it hangs. Live regions are asserted through Radix's own announce spans ([role=status][aria-live=polite|assertive]). Reduced motion is checked through the --tw-enter-translate-y custom property being unset; the 4-toast stack checks data-state=open count 3 and that focus stays on the submit button.
- T100: tracking-title on h1 and section h2s (page-header, page-section, create-section, recent-activity, frequent-tasks, vault rotate, proposal-detail crumb h2); h3 text-sm in proposal-detail and approvals-page; ui Label text-sm -> text-[13px] (packages/ui/src/components/label.tsx, outside the task's file list). Every first column is now font-medium text-foreground, so the open row's main cell became font-semibold to keep FR-020's stronger weight; the 021 AC-14 data-table test was amended in place. The e2e sweep (depth-surfaces, 8 views, e2e-t100.log 8 passed) checks h2 size/tracking only on semibold h2s, because the Inicio summary-card labels are 13 px medium h2s.
- T110: depth-surfaces gains AC-01 (Inicio, Herramientas MCP, Auditoría × light/dark) and AC-02 (row menu, revoke dialog, master-detail panel per theme, plus forced colors). Expected colours and shadows are resolved by the browser on a probe element from the FR-001 literals and the --shadow-*-value tokens. Tailwind v4 prepends four transparent ring/inset layers to every box-shadow, so they are dropped before comparing. On Herramientas MCP with empty data the 'card' sampled is the first main .shadow-card (the page-header icon pill). e2e-t110b.log 9 passed.
- T111: new e2e/depth-a11y.spec.ts with 38 tests: axe on the 8 views (with mocked data) plus login × light/dark × 1440/375; Tab order filters → table → pager with a 2 px solid outline in the browser-resolved --ring colour; and Escape closes a toast only with focus inside it. e2e-t111.log 38 passed.
- T112: check-spec-traceability passes (spec-traceability ok). dependency-scope.spec.ts gains a 021 AC-19 block: exact pins, each package in only its own manifest, and in no dev or api manifest; the ui path is now a UI_PACKAGE constant (sonarjs). Scope audit is empty: ~/.cache/agentlab-021/scope-audit.txt. Open item for T123, not fixed here: check-gate-gaming exits 1 on spec prose that names the forbidden tokens as prohibitions (5 lines in specs/021-depth-and-color/{plan,spec,tasks}.md). The gate's own mechanism is the PR body's '## Excepciones de gates'; the spec docs were not edited to dodge it.
- T113: size 319880 B vs baseline 309477 B (+10.4 kB, limit 500 kB untouched); check-new-deps ok (2 nuevos). pnpm audit --prod exits 1 on one LOW advisory (minimatch via shadcn>ts-morph), which predates 021: the lockfile diff only adds the two pins. Recorded in ~/.cache/agentlab-021/size-after.txt. No commit file in the repo besides tasks.md.
- T120: e2e/visual/depth.spec.ts adds toast-light (clock installed then paused, so the 5 s timer cannot fire), empty-state-light (clients list empty) and activity-avatars-dark (named actors plus anonymous; success/failure/denied soft badges). New e2e/visual/visual-clock.ts fixes Date at 2026-12-10T18:00Z (STAMP + 3 h). The four existing visual specs get a beforeEach that calls it so relative times and the 7-day series are deterministic; their baselines were not touched. fidelity-map.json and the 020 AC-18 list test now list 13 names. Generated with --update-snapshots=missing (t120-baselines.log, 3 passed). git status shows exactly 3 new PNGs, sha256 -c of the 10 existing PNGs is all OK, and a recheck without update passes 3/3 (t120-recheck.log). pnpm test:fidelity cannot run on this laptop (Node 22.22.1 'ERR_NO_TYPESCRIPT' for --experimental-strip-types), an environment issue unrelated to 021.

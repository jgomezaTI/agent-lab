---
description: "Task list for Linear-Style Design Tokens and Admin Panel Shell"
---

# Tasks: Linear-Style Design Tokens and Admin Panel Shell

**Input**: `specs/018-linear-style-design-tokens-and-shell/{spec.md, plan.md}`
**Required MAS Inputs**: constitution, language policy, stack `nestjs-react`, `apps/web/AGENTS.md`, `quality-gates.json`
**Tests**: required (contrast unit test, component tests for components with logic, one Playwright + axe spec per user story, opted-in visual baselines)
**Traceability**: `node scripts/check-spec-traceability.mjs --spec specs/018-linear-style-design-tokens-and-shell` in `verify` (tests cite ids as `018 AC-NN`, see A16)
**Decisiones resueltas 2026-12-13 (decidido por Javier)**: D-2 option A (pnpm `@fontsource-variable/inter@5.3.0` + `OFL-1.1` in `allowedLicenses`).

> **Cambio de enfoque 2026-12-13: panel admin.** Replaces the task list of commit `977b150`. Removed: `cmdk` install, command palette, shortcut handler and help, collapse state. Added: breadcrumbs, page header with primary actions, Home dashboard.

## AC -> tasks -> tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T010, T011 | `apps/web/src/theme/contrast.spec.ts` |
| AC-02 | T003, T012 | `e2e/primitives.spec.ts` (font) |
| AC-03 | T020-T024 | `e2e/shell.spec.ts`, `shell/sidebar-nav.test.tsx` |
| AC-04 | T025-T028 | `e2e/shell.spec.ts`, `shared/components/breadcrumbs.test.tsx`, `shared/components/page-header.test.tsx` |
| AC-05 | T040-T045 | `e2e/home-dashboard.spec.ts`, `home/components/summary-card.test.tsx`, `home/components/recent-activity.test.tsx`, `home/components/home-page.test.tsx`, `home/api/dashboard.spec.ts` |
| AC-06 | T013-T015 | `shared/theme/ui-preferences.spec.ts`, `shell/theme-select.test.tsx`, `shell/app-shell.test.tsx`, `e2e/shell.spec.ts` (theme) |
| AC-07 | T030-T033 | `theme/primitives.spec.ts`, `e2e/primitives.spec.ts` |
| AC-08 | T024, T034, T046 | axe in the three e2e specs; keyboard-only and forced-colors cases |
| AC-09 | T004, T005 | `scripts/check-design-policy.mjs --self-test`, `src/design-policy.spec.ts` |
| AC-10 | T001, T003, T047, T052 | diff check, `src/dependency-scope.spec.ts`, `pnpm i18n:check`, `pnpm casl`, existing suites |
| AC-11 | T050, T051 | `e2e/visual/shell.spec.ts` (visual config) |

| SC | Covered by |
| --- | --- |
| SC-001 | AC-01, AC-08 |
| SC-002 | AC-08 keyboard-only run |
| SC-003 | AC-04 (header action in viewport at 1280x800) |
| SC-004 | AC-05 request assertions, `size-limit` |
| SC-005 | AC-09, AC-10 |
| SC-006 | T051 owner review |

## Phase 1: Setup

- [x] T001 Add `OFL-1.1` (only that value) to `quality-gates.json` `deps.allowedLicenses`. Justification for the commit body and PR: font license, permissive for bundling and redistribution with the app; authorized by Javier Gómez on 2026-12-13 (D-2, FR-018). Run `node scripts/check-new-deps.mjs --self-test`
- [x] T002 Add `node scripts/check-spec-traceability.mjs --spec specs/018-linear-style-design-tokens-and-shell` to `verify` in `package.json`
- [x] T003 Re-check on the npm registry that `5.3.0` is still the latest version at least 30 days old, then add `@fontsource-variable/inter@5.3.0` with an exact pin to the web app (`pnpm add -E` in `apps/web`); own `@font-face` (Latin, weight axis, `font-display: swap`) in `index.css` pointing at the package's `files/inter-latin-wght-normal.woff2`; `node scripts/check-new-deps.mjs` green (no vendored copy)
- [x] T004 [P] Write `scripts/check-design-policy.mjs` (gradients, blur/backdrop, drop/large shadows, Extended_Pictographic) and wire it into `pnpm lint`
- [x] T005 [P] Negative fixtures and `check-design-policy.selftest.mjs`; verify `check-colors.mjs` covers `packages/ui/src`

## Phase 2: Foundational (tokens and theme)

- [x] T010 Tokens for `:root` and `.dark` in `index.css` per plan.md; map through `@theme inline`; density and radius variables
- [x] T011 Contrast unit test parsing `index.css` (oklch -> sRGB, WCAG ratios) over the declared pairs
- [x] T012 Base typography (Inter stack, scale, `tabular-nums` utility, mono utility restricted by convention), reduced-motion and forced-colors rules
- [x] T013 `ui-preferences.ts` (zod cookie read/write, defaults) + unit test
- [x] T014 `apps/web/public/theme-init.js` (cookie + `prefers-color-scheme`, sets class and `color-scheme`); include in `index.html`; title "AgentLab"
- [x] T015 `theme-menu.tsx` (DropdownMenu Claro/Oscuro/Sistema, follows OS in `system`) + component test

## Phase 3: US1 Navigation and page header (P1)

- [x] T020 Extend `feature-routes.ts` with `groupKey`, `icon`, `descriptionKey` (labels unchanged)
- [x] T021 `sidebar.tsx` / `sidebar-nav.tsx`: 240 px, groups, labels always visible, active surface + `aria-current`, footer with theme menu and "Salir"
- [x] T022 `mobile-nav.tsx`: "Menú" button + Dialog below 1024 px, focus restore
- [x] T023 Rewrite `app-shell.tsx` layout (sidebar + content) keeping `SessionGate` and locale behavior
- [x] T024 `e2e/shell.spec.ts`: eight routes x two themes, widths 1280/1023/320, skip link, keyboard-only run, `g` then `c` does nothing, axe
- [x] T025 `breadcrumbs.tsx` (nav/ol, ancestors as links, current with `aria-current`, optional detail crumb prop) + component test
- [x] T026 `page-header.tsx` (title h1, description, actions slot: one primary + secondaries) + component test
- [x] T027 `page-layout.tsx` (single `main#main-content`, header, live region); migrate the eight pages from their own `<main>` to `PageLayout` and add descriptions
- [x] T028 Wire FR-007 header actions with `Can` on each page (the button target is defined by 019; until then it focuses/opens the page's existing create form)

## Phase 4: US3 Primitives (P2)

- [x] T030 [P] Button variants and sizes (32/36/40, icon 36) on tokens
- [x] T031 [P] Input, Textarea, NativeSelect, Select at 36 px with `input` border and focus ring
- [x] T032 [P] Card, Table (structure), Badge (neutral), Skeleton (motion-safe) flat on tokens
- [x] T033 [P] Dialog and DropdownMenu with `shadow-popover` and overlay token
- [x] T034 `e2e/primitives.spec.ts`: computed heights, borders, radii, shadows in both themes; font checks (AC-02); axe on login

## Phase 5: US2 Home dashboard (P1)

- [x] T040 Verify the ability names of plan.md against the CASL catalog (no new permission)
- [x] T041 `features/home/api/dashboard.ts`: one query per card (`pageSize=1`, filters of plan.md) and recent activity (`pageSize=5`), contract schemas, keys `["home", ...]` + unit test of the built paths
- [x] T042 `summary-card.tsx` (label, number, hint for 0, "Ver" link, skeleton, "No disponible" + "Reintentar") + component test
- [x] T043 `recent-activity.tsx` (five events: label, actor, date; "Ver toda la actividad") + component test
- [x] T044 `frequent-tasks.tsx` (links gated by `Can`) and rewritten `home-page.tsx` in `PageLayout`; remove the sample content
- [x] T045 `e2e/home-dashboard.spec.ts`: exact requests, totals, isolated 500 + retry, missing ability hides card and skips request, no `svg` in cards, axe both themes
- [x] T046 Keyboard-only path over the dashboard links in T045

## Phase 6: Polish

- [x] T047 Update existing tests that assert old markup (nav bar, own `<main>`, "Notas"); list each in the PR body; payloads untouched
- [x] T050 Add `shell-light`, `shell-dark`, `home-dashboard-light` to `fidelity-map.json`; generate with `generate-visual-baseline.mjs`
- [x] T051 Owner review of the baselines and tokens (D-9)
- [x] T052 Run `pnpm verify` under `nice -n 19 ionice -c3` (logs in `~/.cache/agentlab-dev/`); confirm the AC-10 diff scope

## Dependencies

- T001 -> T003. Phase 2 -> Phases 3-5. T020 -> T021, T025. T026, T027 -> T028, T044. T040 -> T041 -> T042-T045. Phases 3-5 -> T047-T052.
- 019 starts after T027 (PageLayout/PageHeader exist) and T030-T033.

## Analysis (speckit-analyze, before coding)

| ID | Category | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | Scope | Palette, shortcuts, `cmdk` and collapse were in FR-007/FR-008, AC-04/AC-05 and T002/T030-T033 of the first draft | Removed; D-7 records the option; AC-08 asserts no shortcut |
| A2 | Data | "Integraciones activas" requested by the owner has no backing field (connections lack status/enabled) | Card shows "Conexiones Jira" (configured count); D-5 |
| A3 | Data | All dashboard counts come from `Page.total` with existing filters (clients, secrets, proposals, deliveries status) | Exact requests in plan.md; asserted in AC-05 |
| A4 | Modularity | Home must not import other features' hooks (only pages are exported for most) | Own `home/api` with contract schemas |
| A5 | Authorization | Calling endpoints the user cannot read would produce 403s | Cards gated by `Can`; request skipped (D-8) |
| A6 | Routes | Quick links that open forms directly would need new search params in contracts | Links navigate only (Q18-14) |
| A7 | Density | 36 px controls and 40 px rows exceed the 24 px target rule | AC-07 asserts sizes; 2.5.8 satisfied |
| A8 | A11y | Removing roving and shortcuts leaves Tab/Enter/Space/Esc | AC-08 keyboard-only run covers all shell actions |
| A9 | CSP | Theme init cannot be inline | `/theme-init.js` same-origin (AC-06) |
| A10 | License | Inter is OFL-1.1, not in `allowedLicenses` | Resuelta 2026-12-13 (D-2, decidido por Javier): T001 adds `OFL-1.1`, T003 installs 5.3.0 |
| A16 | Traceability | `check-spec-traceability.mjs` matches bare `AC-NN` ids across the repo, so 018 ids are already "cited" by 014-017 tests and `--spec` passes before any 018 test exists | Every 018 test names its id as `018 AC-NN` in the test title; namespacing the gate by spec is a gap to raise with the owner (not changed by this spec) |
| A11 | Tests | Existing e2e assert the old nav and per-page `<main>` | T047 updates markup assertions only |
| A12 | Copy | New keys must be plain language; existing labels unchanged | FR-016, D-6 |
| A13 | Layout | Long labels with always-visible sidebar | Wrap, never truncate (edge case) |
| A14 | Coupling with 019 | Header action targets (dialog vs inline) are decided in 019 | T028 wires a temporary focus target; 019 replaces it |
| A15 | Gate coverage | `check-colors.mjs` may not scan `packages/ui/src` | T005 verifies/strengthens |

## Implementation notes

- No commit touches `main`; branch merges by PR after owner review.
- Heavy commands under `nice -n 19 ionice -c3` with logs in `~/.cache/agentlab-dev/`.

## Implementation deviations (2026-12-13)

Conservative choices made during implementation; each one keeps the gates unchanged.

- T005: the self-test is the `--self-test` flag of `scripts/check-design-policy.mjs` (fixtures in `scripts/fixtures/design-policy/{bad,ok}`), not a separate `.selftest.mjs`. Both runs are part of `pnpm lint`.
- T015: the theme switch is a labelled `NativeSelect` (`shell/theme-select.tsx`), not a DropdownMenu. It has the same three options and is simpler to use with the keyboard.
- T020: no `icon` field. `lucide-react` is not installed and no new dependency is allowed (FR-011 only allows icons). The `groupKey` field became `group: { labelKey }` so check-i18n detects the keys.
- T022: `MobileNav` lives in `shell/sidebar.tsx`.
- T025-T027: `Breadcrumbs`, `PageHeader`, `PageLayout` and `HeaderAction` live in `shared/components`, and `use-theme` lives in `shared/hooks`, as the lint rules (`mas/no-use-effect`, boundaries) require.
- T028: header actions focus the existing creation forms (`#create-*`). Activity has its export links (CSV, JSONL) as secondary header actions (FR-007). Spec 019 replaces the focus targets with creation sections.
- T014: `public/theme-init.js` matches the same URL-encoded cookie shape as `ui-preferences.ts`, using a regex with no JSON.parse. It is linted and type-checked: `apps/web/tsconfig.json` includes it with `allowJs` + `checkJs`.
- T011: the contrast math lives inside `theme/contrast.spec.ts`, because it is test-only code.
- T044: the old home sample content is removed. The format helpers stay, covered by `format.spec.ts`.
- T050: `playwright.visual.config.ts` builds and previews the SPA on port 4319 with a mocked API (CI builds once in its own step and sets VISUAL_PREBUILT=1). The `home-card` setContent spec is unchanged. The baselines `shell-light`, `shell-dark` and `home-dashboard-light` were generated with `generate-visual-baseline.mjs` and approved by Javier (T051). The visual job limit is 11 min (sum of step budgets; compare step keeps 2 min).

- T052 (2026-12-13): pnpm verify green (exit 0). T051 approved afterwards (see next line).
- T051 (2026-12-13 22:39): Javier approved the visual baselines shell-light, shell-dark and home-dashboard-light. Recorded on the 018 branch after the review.

## Review fixes (Revisor Specs, 2026-12-13)

- M1: the visual job builds contracts and web in their own step (3 min) before the compare step (2 min); job 11 min = sum of step budgets. Local run: contracts 2 s, web build < 1 s, compare 2.5 s.
- M2: `e2e/shell.spec.ts` checks the header action on all five create pages with and without the ability, at most one primary button and a description of 140 characters or less.
- M3: one `useTheme` in `AppShell`, passed to both footers (`shell/app-shell.test.tsx`).
- Low: `gradient-stop` rule (from-/via-/to-) with self-test; dark `--input` L 0.56 (P49/P50 added); theme select in the keyboard-only run; `ui-preferences` moved to `shared/theme` (no shared -> shell import); frequent tasks use `usePermission`; FR-007 export links moved to the Actividad header; traceability table file names corrected.
- Actor names: the audit API returns only `actorId` (no name or email), so the home shows it as is and shortens a raw UUID to "Usuario <8 chars>". A real name needs an API change (out of scope).
- The shell-dark baseline still passes after the dark input change (diff under the 1% threshold), so it was not regenerated.

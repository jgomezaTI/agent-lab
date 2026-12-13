---
description: "Task list for 018 Linear-style design tokens and application shell"
---

# Tasks: Linear-Style Design Tokens and Application Shell

**Input**: `specs/018-linear-style-design-tokens-and-shell/` (spec.md, plan.md)

**Required MAS Inputs**: `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md` (wins on conflict), `.specify/memory/language-policy.md`.

**Tests**: required. Deterministic only: the API is mocked in Playwright (`apps/web/e2e/api-mock.ts` style), clocks and locale are fixed, no live service. Unit tests use Testing Library with a fake `matchMedia` and a fake cookie jar. Playwright and Vitest take **no** screenshots except the two opted-in baselines in `apps/web/e2e/visual/` (generated with `scripts/generate-visual-baseline.mjs`; no ad hoc screenshots by an agent).

**Traceability**: every AC is cited (`// covers: AC-0X`, describe or test title `018/AC-0X`) in at least one test; `pnpm verify` gains `node scripts/check-spec-traceability.mjs --spec specs/018-linear-style-design-tokens-and-shell` (T004).

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T010, T011 | `apps/web/src/shared/styles/tokens.contrast.test.ts` |
| AC-02 | T003, T012 | `apps/web/e2e/fonts.spec.ts` |
| AC-03 | T020–T028 | `apps/web/e2e/shell.spec.ts`, `apps/web/src/shell/sidebar.test.tsx`, `apps/web/src/shell/page-layout.test.tsx` |
| AC-04 | T030–T033 | `apps/web/src/shell/command-palette.test.tsx`, `apps/web/e2e/shell.spec.ts` |
| AC-05 | T032, T033 | `apps/web/src/shell/use-nav-shortcuts.test.tsx`, `apps/web/e2e/shell.spec.ts` |
| AC-06 | T021 | `apps/web/src/shell/preferences/theme.test.ts`, `apps/web/e2e/shell.spec.ts` |
| AC-07 | T040, T041 | `apps/web/e2e/primitives-styles.spec.ts` |
| AC-08 | T028, T042 | `apps/web/e2e/shell.spec.ts` (axe 9 pages x 2 themes), `apps/web/e2e/primitives-styles.spec.ts` |
| AC-09 | T014 | `scripts/check-design-policy.mjs --self-test`, `pnpm lint` |
| AC-10 | T043, T052 | `apps/web/src/feature-routes.test.ts` (eight routes and URLs unchanged), diff-scope evidence in `018-verify-r1.txt` |
| AC-11 | T050 | `apps/web/e2e/visual/shell-light.spec.ts`, `apps/web/e2e/visual/shell-dark.spec.ts` |

| SC | Evidence |
| --- | --- |
| SC-001 | `tokens.contrast.test.ts` (48 pairs, minimum ratios printed), `shell.spec.ts` axe 18 combinations |
| SC-002 | `shell.spec.ts` keyboard-only flow (no pointer events) |
| SC-003 | `node scripts/check-size-budget.mjs` output in the evidence file |
| SC-004 | `check-design-policy.mjs`, `check-colors.mjs`, `pnpm skips:check` |
| SC-005 | full `pnpm test` and `pnpm test:e2e:web` logs |
| SC-006 | owner review of the two baselines (D-10) |

## Phase 1: Setup (blocked by owner decisions)

- [ ] T001 Branch `018-linear-style-design-tokens-and-shell` from the local `main` (2dc8593), created with `.specify/scripts/bash/create-new-feature.sh --number 018`; `main` untouched and never pushed.
- [ ] T002 **Blocked by D-3.** Add `cmdk` 1.1.1 to `packages/ui` through `pnpm --filter @agentlab/ui exec shadcn add command --yes` (non-interactive, `components.json` aliases unchanged); run `node scripts/check-new-deps.mjs --base main` and expect only `cmdk` as new. Without approval, skip T030–T033 palette tasks and keep the shortcuts.
- [ ] T003 **Blocked by D-2.** Default (B): copy the Latin Inter Variable woff2 and its OFL text from the `@fontsource-variable/inter@5.3.0` tarball (downloaded to `~/.cache/agentlab-018/`, not added to `package.json`) into `apps/web/src/assets/fonts/`; `@font-face` in `index.css` with `font-display: swap`, `font-weight: 100 900`; `vite.config.ts` keeps fonts out of `assetsInlineLimit`. If (A) is approved: add the package, extend `quality-gates.json` `deps.allowedLicenses` with `OFL-1.1` in its own reviewed commit, import the `latin` CSS only.
- [ ] T004 `package.json` `verify`: add `node scripts/check-spec-traceability.mjs --spec specs/018-linear-style-design-tokens-and-shell` next to the 014–017 lines.
- [ ] T005 Read-only inventory: confirm `scripts/check-colors.mjs` and `mas/no-literal-color` cover `packages/ui/src`; if either does not, extend it (strengthening only) with a negative fixture.

## Phase 2: Foundation — tokens, typography, base layer (blocks every story)

- [ ] T010 `apps/web/src/index.css`: tokens of the plan table in `:root` and `.dark`, `@theme inline` mapping for the new tokens (`sidebar`, `sidebar-accent`, `selected`, `danger`, `success`, `pending`, `merged`, `shadow-popover`, radii 4/6/8, font families), `color-scheme` per mode. Keep the shadcn names.
- [ ] T011 `apps/web/src/shared/testing/oklch-contrast.ts` (oklch to linear sRGB to WCAG ratio, no dependency) and `apps/web/src/shared/styles/tokens.contrast.test.ts`: parse `index.css`, assert the 48 pairs P01–P48 of the plan and token presence in both modes; unit tests of the converter against known values. AC-01.
- [ ] T012 Base layer in `index.css`: body font stack and size, `code, kbd, pre, .font-mono` stack, `tabular-nums` utility for data, `:focus-visible` outline, `@media (prefers-reduced-motion: reduce)` rule, `@media (forced-colors: active)` rules, selection color from tokens. `apps/web/e2e/fonts.spec.ts` (same-origin requests only, font 200, `document.fonts.check`, computed `font-family`). AC-02, AC-08.
- [ ] T013 `apps/web/index.html`: title "AgentLab" (FR-015), `<script src="/theme-init.js">`, font preload for the Latin file; no inline script.
- [ ] T014 `scripts/check-design-policy.mjs` + `scripts/design-policy-fixtures/` (one negative fixture per rule: each gradient form, `backdrop-*`, `blur-*`, `drop-shadow`, `shadow-md|lg|xl|2xl`, an emoji) + `--self-test`; wire into `pnpm lint` after `check-colors.mjs`. AC-09.

## Phase 3: US1 shell with sidebar (P1)

- [ ] T020 `apps/web/src/shell/preferences/ui-preferences.ts`: zod schema, cookie read/write (`agentlab_ui`, flags per FR-010), defaults on any parse failure; `ui-preferences.test.ts` (missing, malformed, unknown values, `Secure` on https). 
- [ ] T021 `theme.ts`, `use-ui-preferences.tsx` and `apps/web/public/theme-init.js` (<= 1 kB, same parsing rules): resolve `system` with `matchMedia`, set `dark` and `color-scheme`, follow OS changes; `theme.test.ts`, hook test with a fake `matchMedia`. AC-06.
- [ ] T022 `apps/web/src/feature-routes.ts` gains `groupKey`, `icon`, `shortcutKey` and the specified order (URLs unchanged); `apps/web/src/icons/index.ts` re-exports the needed `lucide-react` icons (16 px, stroke 1.5); `feature-routes.test.ts` pins the eight URLs. AC-10.
- [ ] T023 `sidebar.tsx`, `sidebar-nav.tsx`, `sidebar-footer.tsx` (each <= 300 lines): expanded 240 px / collapsed 48 px, three groups, `aria-current`, truncation with `title`, footer menu (theme, shortcuts switch, `Salir` via `useLogout`); collapse button and `Ctrl/Cmd+.`; `sidebar.test.tsx`. AC-03.
- [ ] T024 `page-header.tsx`, `page-layout.tsx`, `skip-link.tsx`: single `main#main-content` and `h1`, description and actions slots, skip link first in tab order; drawer below 768 px on `Dialog` with a header menu button; `page-layout.test.tsx`. AC-03.
- [ ] T025 `apps/web/src/shell/app-shell.tsx` rebuilt (keeps `SessionGate`, `useApplyLocale`, `LogoutButton` behavior as a footer action); `login` renders without the sidebar but with tokens.
- [ ] T026 Migrate the eight pages (`home, clients, vault, mcp-catalog, mcp-factory, pr-governance, integrations, audit`) to `PageLayout` for their title row and `<main>` only; no content, hook, permission or copy change; update their component tests if they assert the old `<main>`/`<h1>` markup.
- [ ] T027 `apps/web/src/locales/es-CL.json`: `shell.*` and `nav.groups.*` keys from the spec table; `pnpm i18n:check`.
- [ ] T028 `apps/web/e2e/shell.spec.ts` (@critical for the main flow per `check-critical-e2e`): eight routes x light/dark with axe (`color-contrast` on), sidebar order and `aria-current`, widths 240/48 and persistence after reload, 320 px reflow, keyboard-only path. AC-03, AC-08.

## Phase 4: US2 palette and shortcuts (P1; palette part blocked by D-3)

- [ ] T030 `packages/ui/src/components/command.tsx` retokened (generated by T002; `CommandDialog` built on the existing `Dialog`).
- [ ] T031 `apps/web/src/shell/command-palette.tsx` (`React.lazy` from `app-shell.tsx`): groups Navigate / Preferences / Session from `featureRoutes` and the preference actions; accent- and case-insensitive filter (NFD normalize); shortcuts shown; focus restore; `command-palette.test.tsx`. AC-04.
- [ ] T032 `use-global-hotkeys.ts` (`Ctrl/Cmd+K`, `Ctrl/Cmd+.` via `useWindowEvent`) and `use-nav-shortcuts.ts` (`G` sequence, 1.5 s expiry, guards for editable targets, modifiers, `repeat`, open dialogs, off switch); `use-nav-shortcuts.test.tsx` with fake timers. AC-05.
- [ ] T033 Playwright cases in `shell.spec.ts`: palette from inside an input, "boveda" match, `Enter`/`Esc`, focus restore; `g c` navigation; off switch persistence. AC-04, AC-05.

## Phase 5: US3 primitives and accessibility (P2)

- [ ] T040 Retoken `packages/ui/src/components/{button,input,label,native-select,select,textarea,badge,card,dialog,dropdown-menu,table,skeleton,form}.tsx` by editing variants only (heights 28/32/36, radii, hairline borders, `shadow-popover` on floating layers, no `shadow-sm` on flat surfaces, `animate-pulse` guarded by `motion-safe`). Existing exports and props are unchanged.
- [ ] T041 `apps/web/e2e/primitives-styles.spec.ts`: computed heights, borders, radii, shadows in both themes against the token values. AC-07.
- [ ] T042 Same spec: `reducedMotion: "reduce"` durations <= 10 ms, `forcedColors: "active"` visibility, focus outline >= 2 px on the first tab stop. AC-08.
- [ ] T043 Run `pnpm test` and `pnpm test:e2e:web`; update (never delete or weaken) the tests that assert the old horizontal nav or page-level `<main>`; list them in the "Implementation notes" section of this file.

## Phase 6: Polish and verification

- [ ] T050 Visual baselines `shell-light` and `shell-dark` (mocked API, fixed clock, `es-CL`, reduced motion): add to `apps/web/e2e/visual/fidelity-map.json`, generate with `node scripts/generate-visual-baseline.mjs`, hand over for the owner's visual review (D-10). AC-11.
- [ ] T051 `pnpm verify` under `nice -n 19 ionice -c3` with the log in `~/.cache/agentlab-018/verify-r1.log`; `node scripts/check-gate-gaming.mjs --base main`; `node scripts/check-new-deps.mjs --base main`; `pnpm audit` shows no high/critical.
- [ ] T052 Diff-scope evidence: `git diff --name-only main...HEAD` shows nothing under `apps/api`, `packages/contracts`, `prisma`, `apps/web/src/routeTree.gen.ts`; sanitized `018-verify-r1.txt` (counts, contrast minimums, bundle size); commit; push only if the owner asks (no PR, `main` not pushed).

## Dependencies & Execution Order

Phase 1 (owner decisions D-2, D-3) -> Phase 2 (tokens, font, base layer, gate) -> US1 (T020–T028) -> US2 (T030–T033, needs the shell and T002) -> US3 (T040–T043, can start after Phase 2 in parallel with US1 on different files) -> Phase 6. `019-linear-style-page-patterns` starts only after 018 is merged into `main`.

## Analysis (speckit-analyze, before coding)

| Id | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | CRITICAL | The deployed CSP (`deploy/web-server.mjs`: `default-src 'self'`, no script allowance) blocks an inline theme script, so a flash of the wrong theme would be unavoidable | Same-origin `/theme-init.js` (Q18-03), tested in AC-06 |
| A2 | CRITICAL | `@fontsource-variable/inter` is OFL-1.1; `quality-gates.json` `allowedLicenses` has no OFL entry, and the newest versions (5.3.1, 5.3.2) are under the 30-day age gate | Default: vendored woff2 (no dependency); (A) needs an owner-approved gate change (D-2, T003) |
| A3 | HIGH | Single-character shortcuts violate WCAG 2.1.4 (Level A) unless they can be turned off or remapped | Off switch persisted in the cookie; modifier shortcuts always on (FR-008, AC-05) |
| A4 | HIGH | Pages render their own `<main>` (`home-page.tsx`, `approvals-page.tsx`); a shell `main` would nest landmarks and fail axe | `PageLayout` owns the only `main` (Q18-11, T024, T026) |
| A5 | HIGH | Constitution forbids screenshots outside `e2e/visual` and ad hoc agent screenshots | Two opted-in baselines only; human review (Q18-16, T050) |
| A6 | HIGH | The "no AI aesthetic" requirement had no machine check | `check-design-policy.mjs` with self-test (Q18-14, T014, AC-09) |
| A7 | MEDIUM | shadcn `sidebar` and `tooltip` would add Radix packages the owner did not approve | Custom `Sidebar`; native `title` + `aria-label` (Q18-09, D-4) |
| A8 | MEDIUM | `packages/ui` must stay generic (depcruise `ui-primitives-only`): palette items and nav entries cannot live there | `command` primitive only in ui; commands built in `apps/web/src/shell/` |
| A9 | MEDIUM | `t()` at module scope and literal copy are lint errors | `labelKey` in `featureRoutes`; all copy in `es-CL.json` (FR-016) |
| A10 | MEDIUM | `apps/web/index.html` title is "Notas" (skeleton leftover) | FR-015, T013 |
| A11 | MEDIUM | `verify` lists specs explicitly; 018 would not be traced | T004 |
| A12 | MEDIUM | 300-line file and 60-line function budgets; a monolithic `index.css` is exempt but TS shell files are not | Shell split into sidebar, nav, footer, header, layout, palette, hooks (plan structure) |
| A13 | LOW | `\` and `[` need AltGr on es-CL keyboards | Collapse shortcut `Ctrl/Cmd+.` (D-8) |
| A14 | LOW | The Home page is skeleton sample content (RUT/date helpers) | Out of scope; owner question D-9 |
| A15 | LOW | No logo asset exists | Text brand only (Q18-17) |

## Implementation notes

Filled during implementation: tests updated because of markup changes (T043), the final font option chosen (T003), and any token lightness adjusted by the contrast test (max 0.02).

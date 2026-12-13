---
description: "Task list for 019 Linear-style page patterns"
---

# Tasks: Linear-Style Page Patterns for Lists, Status, States, Forms and Detail Views

**Input**: `specs/019-linear-style-page-patterns/` (spec.md, plan.md)

**Required MAS Inputs**: `.specify/memory/constitution.md`, `.specify/memory/stack.md`, `.specify/memory/security-guidelines.md` (wins on conflict), `.specify/memory/language-policy.md`.

**Tests**: required. Deterministic only: the API is mocked in Playwright, clocks and locale are fixed, Testing Library for components, no live service. Screenshots exist only as the five opted-in baselines in `apps/web/e2e/visual/` (no ad hoc screenshots by an agent). Request payload assertions of the existing tests are not edited (SC-004).

**Traceability**: every AC is cited (`// covers: AC-0X`, describe or test title `019/AC-0X`) in at least one test; `pnpm verify` gains `node scripts/check-spec-traceability.mjs --spec specs/019-linear-style-page-patterns` (T003).

| AC | Tasks | Test evidence |
| --- | --- | --- |
| AC-01 | T020, T028 | `apps/web/src/shared/components/data-table.test.tsx`, `apps/web/e2e/tables.spec.ts` |
| AC-02 | T020, T028 | `apps/web/src/shared/components/data-table.test.tsx`, `apps/web/e2e/tables.spec.ts` |
| AC-03 | T021–T028 | `apps/web/src/shared/components/filter-toolbar.test.tsx`, `apps/web/e2e/tables.spec.ts` |
| AC-04 | T010, T011, T030, T031 | `apps/web/src/shared/components/status-tone.test.ts`, `packages/ui/src/components/status-badge.test.tsx`, `apps/web/e2e/tables.spec.ts` (dot contrast on hover/selected) |
| AC-05 | T013, T032–T034 | `packages/ui/src/components/empty-state.test.tsx`, `error-state.test.tsx`, `skeleton-rows.test.tsx`, `apps/web/src/shared/components/problem-message.test.tsx`, `apps/web/e2e/states.spec.ts` |
| AC-06 | T014, T050–T055, T057 | `packages/ui/src/components/form-field.test.tsx`, form component tests of each feature, `apps/web/e2e/forms-confirm.spec.ts` |
| AC-07 | T012, T044, T052, T056, T057 | `packages/ui/src/components/confirm-dialog.test.tsx`, `apps/web/e2e/forms-confirm.spec.ts` |
| AC-08 | T015, T040–T045 | `apps/web/src/features/mcp-factory/components/timeline-steps.test.ts`, `packages/ui/src/components/timeline.test.tsx`, `apps/web/e2e/approvals-detail.spec.ts` |
| AC-09 | T060–T063 | `apps/web/e2e/pages.spec.ts` |
| AC-10 | T004, T071, T072 | `node scripts/check-design-policy.mjs --self-test`, `pnpm lint`, diff-scope evidence in `019-verify-r1.txt` |
| AC-11 | T070 | `apps/web/e2e/visual/*.spec.ts` (five screens) |

| SC | Evidence |
| --- | --- |
| SC-001 | `tables.spec.ts` row/header heights over all lists, `status-tone.test.ts` + `pnpm typecheck` |
| SC-002 | `pages.spec.ts` (18 combinations) and `states.spec.ts` / `forms-confirm.spec.ts` axe runs |
| SC-003 | `forms-confirm.spec.ts` request counts (one on confirm, zero on cancel) |
| SC-004 | existing mocked-API payload assertions pass untouched |
| SC-005 | `pnpm verify` evidence: `check-new-deps` empty, `pnpm skips:check`, `check-design-policy`, size gate |
| SC-006 | owner review of the five baselines (D-9) |

## Phase 1: Setup

- [ ] T001 Branch `019-linear-style-page-patterns` from the local `main` (2dc8593) with `create-new-feature.sh --number 019`; `main` untouched and never pushed.
- [ ] T002 **Blocked until 018 is merged into `main`.** Then `git merge main` into this branch (plain merge: no rebase, no force, no reset); confirm the 018 tokens, `PageLayout`, `LiveStatus` region, contrast helper and design-policy gate are present.
- [ ] T003 `package.json` `verify`: add `node scripts/check-spec-traceability.mjs --spec specs/019-linear-style-page-patterns`.
- [ ] T004 Read-only inventory with `grep`: tables, forms, destructive actions, status renderings and filters per page; correct the plan matrix if it differs; list the existing tests that assert markup to be replaced (`Card` wrappers, `✓/✗`, `<main>`). Record the result under "Implementation notes".

## Phase 2: Foundation — shared patterns (blocks every story)

- [ ] T010 `packages/ui/src/components/status-badge.tsx`: props `tone`, `children`; 12 px text, no fill, 8 px dot with the per-tone shape of Q19-07, dot `aria-hidden`; `status-badge.test.tsx`. AC-04.
- [ ] T011 `apps/web/src/shared/components/status-tone.ts`: one exhaustive `Record` per enum of the plan table (imports from public contract entries), label keys, unknown-value fallback; `status-tone.test.ts` iterates every enum constant exported by the contracts (fails if a value is unmapped) and checks dot contrast with the 018 helper on `background, card, accent, selected` in both modes. **D-5 confirmation preferred before this task.** AC-04.
- [ ] T012 `packages/ui/src/components/confirm-dialog.tsx` on `Dialog` (`role="alertdialog"`, focus on cancel, `Esc`/overlay cancel, pending-disabled confirm, focus restore); `confirm-dialog.test.tsx`. **D-2.** AC-07.
- [ ] T013 `empty-state.tsx`, `error-state.tsx`, `skeleton-rows.tsx` in `packages/ui` (no icon, motion-safe pulse) and `apps/web/src/shared/components/problem-message.tsx` + `list-state.ts` (state derivation from query status and problem); tests for each. AC-05.
- [ ] T014 `form-field.tsx` (label above, help, error, `aria-describedby`, `aria-invalid`, required text) and `live-status.tsx` usage helper; `form-field.test.tsx`, `live-status.test.tsx`. AC-06.
- [ ] T015 `timeline.tsx` (ordered list, marker per state, `aria-current="step"`, state text for assistive tech); `timeline.test.tsx`. AC-08.
- [ ] T016 `apps/web/src/locales/es-CL.json`: keys of the spec copy table; reuse existing keys; `pnpm i18n:check`.
- [ ] T017 Extend `scripts/check-design-policy.mjs` (018) with the two FR-014 rules, negative fixtures and self-test; strengthening only.

## Phase 3: US1 list tables (P1)

- [ ] T020 `data-table.tsx` (+ `data-table-header.tsx`, `data-table-keys.ts`): 36/32 px rows, hairlines, sticky header in a scroll container, sortable headers with `aria-sort` (native `button` in `th`), roving `tabindex` and arrow/Home/End/Enter/Esc model only when a detail handler is provided, hover/selected/focus tokens, slots for skeleton/empty/error; props backward compatible; `data-table.test.tsx`. **D-3, D-7.** AC-01, AC-02.
- [ ] T021 `filter-toolbar.tsx`, `result-count.tsx` and the restyled `pager.tsx` (28 px controls, debounce 300 ms through the existing hook pattern, "Limpiar filtros", count from `total`); tests. AC-03.
- [ ] T022 Clientes y Repositorios: customers, products, repositories tables (sort whitelists), no `Card` wrapper; update its component test.
- [ ] T023 Bóveda de Secretos: secrets table (`name, createdAt, lastRotatedAt`), row actions (rotate, test, revoke) kept in the DOM and visible on `:focus-within`.
- [ ] T024 Herramientas MCP: tools table (`toolName, createdAt, lifecycleStatus`) with the existing filters; knowledge servers table (`createdAt, clientId`).
- [ ] T025 Fábrica MCP and Aprobaciones y PR: proposal list on the shared `DataTable` (`createdAt, status`), selection through `proposalId`.
- [ ] T026 Integraciones: connections, rules (`createdAt, jiraProjectKey`), deliveries tables.
- [ ] T027 Actividad: audit table (`at` with `order`), the existing filters and export links restyled as toolbar actions (permission gate unchanged).
- [ ] T028 `apps/web/e2e/tables.spec.ts` (@critical for the main list): per list row/header heights, hover/selected colors, keyboard model, sort and filter parameters seen by the mocked API, URL persistence after reload, debounce, clear filters, axe. AC-01, AC-02, AC-03.

## Phase 4: US2 status badges (P1)

- [ ] T030 Replace every ad hoc status text, `Badge` and glyph in the lists and details with `StatusBadge` + `statusTone` (labels from the existing `labels.ts`); contract-check results become "Cumple"/"No cumple" badges.
- [ ] T031 Playwright: dot contrast at hover and selected rows in both themes, text label always present, `forced-colors` keeps the shapes. AC-04.

## Phase 5: US3 empty, loading, error states (P2)

- [ ] T032 Wire `EmptyState` (no-data and filtered variants; create action gated by the existing `Can` and only where a creation form exists), `SkeletonRows` (36 px, page-size capped at 8) and `ErrorState` (retry = `refetch`; 403 variant) into every list via the `DataTable` slots.
- [ ] T033 Same for the two detail loads (proposal detail) and the vault/integration side panels.
- [ ] T034 `apps/web/e2e/states.spec.ts`: empty, delayed, 500 and 403 per list endpoint of at least one page per feature, retry issues one request, no layout jump beyond one row, axe on each state. AC-05.

## Phase 6: US5 approval detail and timeline (P2)

- [ ] T040 `apps/web/src/features/mcp-factory/components/timeline-steps.ts`: pure derivation per the plan table (nine statuses, three `failed` inferences) with `timeline-steps.test.ts` fixtures for each. **D-1.** AC-08.
- [ ] T041 Wire `Timeline` into the proposal detail with meta (`createdAt`, `approvedById`, `prNumber` and `prUrl` link in monospace, `errorCode`).
- [ ] T042 Split `proposal-detail.tsx` into summary (definition list), checks (badges instead of `✓/✗`), findings, changes (files table), diff (labelled focusable monospace region) files, each <= 300 lines; keep exports of `mcp-factory/index.ts` stable; update `proposal-form.test.tsx` and related tests only for replaced markup.
- [ ] T043 Master-detail layout in the approvals page (>= 1280 px two columns, stacked below), "Cerrar detalle", `Esc` clears `proposalId` and returns focus to the row.
- [ ] T044 `decision-panel.tsx`: reject opens `ConfirmDialog`; approve and payloads unchanged; ability gating unchanged; update `decision-panel.test.tsx`. AC-07.
- [ ] T045 `apps/web/e2e/approvals-detail.spec.ts`: one proposal per status, timeline states, single `aria-current="step"` or failed step, PR link, diff region behavior, identical approve/reject requests, axe. AC-08.

## Phase 7: US4 forms and destructive confirmations (P2)

- [ ] T050 Clientes forms (customer, product, repository) on `FormField` with unchanged schemas and payloads.
- [ ] T051 Secret form (`vault`).
- [ ] T052 Revoke secret through `ConfirmDialog` (**D-4**). AC-07.
- [ ] T053 Integraciones forms (Jira connection, routing rule).
- [ ] T054 Knowledge server form (`mcp-catalog`).
- [ ] T055 Factory proposal form (`mcp-factory`).
- [ ] T056 Delete connection and delete rule through `ConfirmDialog`. AC-07.
- [ ] T057 `apps/web/e2e/forms-confirm.spec.ts`: invalid submit (errors linked, focus, no request), valid payload equality, the four confirmations (focus, `Esc`, one/zero requests), live-region announcement, axe. AC-06, AC-07.

## Phase 8: US6 all pages and login (P3)

- [ ] T060 Inicio: layout and tokens only (no content change; **D-6**).
- [ ] T061 Login: single 360 px column, text brand, shared error pattern, both themes (**D-8**); update `login-page.test.tsx` for markup only.
- [ ] T062 Sweep: remaining `Card` wrappers around tables, ad hoc empty texts and inline states removed; `pnpm lint` (design-policy) clean.
- [ ] T063 `apps/web/e2e/pages.spec.ts`: nine pages x two themes (`h1`/`main` counts, axe with `color-contrast`, no `svg` in empty/error states, section headings and cells, no `Card` around tables, 320 px reflow). AC-09.

## Phase 9: Polish and verification

- [ ] T070 Visual baselines `table-light`, `table-dark`, `approval-detail-dark`, `empty-state-light`, `login-dark` added to `apps/web/e2e/visual/fidelity-map.json` and generated with `node scripts/generate-visual-baseline.mjs` (mocked API, fixed clock, `es-CL`, reduced motion); hand over for the owner's review (D-9). AC-11.
- [ ] T071 `pnpm verify` under `nice -n 19 ionice -c3` with the log in `~/.cache/agentlab-019/verify-r1.log`; `node scripts/check-gate-gaming.mjs --base main`; `node scripts/check-new-deps.mjs --base main` reports nothing new; `pnpm audit` no high/critical.
- [ ] T072 Diff-scope evidence (nothing under `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts`), sanitized `019-verify-r1.txt`, commit; push only if the owner asks (no PR, `main` not pushed).

## Dependencies & Execution Order

Phase 1 (T002 waits for 018) -> Phase 2 foundation -> US1 (T020–T028) -> US2 (T030–T031) -> US3 (T032–T034) -> US5 (T040–T045, needs the badge, timeline and confirm components) and US4 (T050–T057, needs `FormField` and `ConfirmDialog`; can run in parallel with US5 on different files) -> US6 (T060–T063) -> Phase 9.

## Analysis (speckit-analyze, before coding)

| Id | Severity | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | CRITICAL | The proposal view has no per-step events or timestamps (only `createdAt`), so a "timeline with times" would require a backend change that this spec forbids | Derived timeline without invented times; real events are owner question D-1 (plan "Timeline derivation") |
| A2 | CRITICAL | The API's RFC 9457 `title`/`detail` are English technical text; showing them breaks the language policy | `ProblemMessage` maps `status` to es-CL keys and shows only the `correlationId` (Q19-09, T013) |
| A3 | HIGH | "Selected row" implies bulk selection, but the API has no bulk operations | Single active row driving the detail; checkbox selection is D-3 (Q19-03) |
| A4 | HIGH | No proposal status means "merged"; the API does not track PR merge | `merged` tone only for lifecycle `production`; reserved otherwise (D-5) |
| A5 | HIGH | `packages/ui` may not import contracts (`ui-primitives-only`) | `StatusBadge` takes a `tone`; domain maps live in `apps/web/src/shared/components/status-tone.ts` |
| A6 | HIGH | Sorting could be implemented client-side on a partial page, giving wrong order | Server-side only, whitelist from `paginationQuery` per list (FR-003, matrix) |
| A7 | HIGH | Destructive actions are four (vault revoke, delete connection, delete rule, reject proposal); confirming non-destructive actions would add friction | Exact list in FR-008; no others (Q19-12) |
| A8 | MEDIUM | `proposal-detail.tsx` will exceed 300 lines if extended in place | Split into summary, checks, findings, changes, diff files (T042) |
| A9 | MEDIUM | `✓/✗` glyphs in the checklist convey state by shape only and are decoration-like | Replaced by text badges "Cumple"/"No cumple" (FR-009) |
| A10 | MEDIUM | AGENTS.md requires server filters to be debounced | 300 ms in `FilterToolbar` (Q19-05) |
| A11 | MEDIUM | `fetch` must stay in `api/` or `hooks/` | Retry and filters call query hooks passed as props |
| A12 | MEDIUM | Constitution: at least one Playwright spec with axe per user story, and a component test per component with logic | Per-story specs and per-component tests in the AC table |
| A13 | MEDIUM | The branch is cut from `main` without 018; no rebase is allowed | Plain `git merge main` after 018 lands (Q19-18, T002) |
| A14 | LOW | The Radix `alert-dialog` would be a new dependency | `ConfirmDialog` on `Dialog` (D-2) |
| A15 | LOW | Existing labels and copy of 014–017 must not be rewritten | Reuse of `labels.ts` and existing keys (FR-013) |

## Implementation notes

Filled during implementation: inventory result of T004 (matrix corrections), tests updated for replaced markup, final tone mappings after D-5, and any contract enum found that the plan table missed.

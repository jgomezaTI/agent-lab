---
description: "Task list for Linear-Style Admin Page Patterns"
---

# Tasks: Linear-Style Admin Page Patterns

**Input**: `specs/019-linear-style-page-patterns/{spec.md, plan.md}`
**Required MAS Inputs**: constitution, language policy, stack `nestjs-react`, `apps/web/AGENTS.md`, spec 018 (tokens, `PageLayout`, `PageHeader`, primitives)
**Tests**: required (component test per component with logic; one Playwright + axe spec per user story; three opted-in baselines)
**Traceability**: `pnpm exec node scripts/check-spec-traceability.mjs --spec 019` in `verify`

> **Cambio de enfoque 2026-12-13: panel admin.** Replaces the task list of commit `94e806f`. Removed: roving row focus, keyboard row actions, text-only empty states, master-detail split. Added: `FilterBar`, count line, `RowActions`, empty-state CTA, form dialogs with sections, full-width approvals detail.

## AC -> tasks -> tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T010, T011 | `e2e/patterns-tables.spec.ts`, `data-table.spec.tsx` |
| AC-02 | T011 | `data-table.spec.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-03 | T012, T014, T061-T066 | `filter-bar.spec.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-04 | T013 | `pager.spec.tsx` |
| AC-05 | T015 | `row-actions.spec.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-06 | T020-T022 | `status-badge.spec.tsx`, tone map unit tests, `e2e/patterns-status.spec.ts` |
| AC-07 | T023-T026 | `empty-state.spec.tsx`, `problem-message.spec.tsx`, `e2e/patterns-states.spec.ts` |
| AC-08 | T040-T044 | `form-section.spec.tsx`, `e2e/patterns-forms.spec.ts` |
| AC-09 | T030-T032 | `confirm-dialog.spec.tsx`, `e2e/patterns-forms.spec.ts` |
| AC-10 | T050-T054 | `timeline.spec.tsx`, `derive-timeline.spec.ts`, `e2e/approvals-detail.spec.ts` |
| AC-11 | T060-T067 | `e2e/pages.spec.ts` (axe, keyboard-only) |
| AC-12 | T070-T072 | diff check, gates, visual config |

| SC | Covered by |
| --- | --- |
| SC-001 | AC-01, AC-03, AC-05 over the matrix (T061-T066) |
| SC-002 | AC-07, AC-08 |
| SC-003 | AC-09 |
| SC-004 | AC-11 |
| SC-005 | AC-07 |
| SC-006 | T071 |

## Phase 1: Setup

- [ ] T001 `git merge main` after 018 lands (no rebase); confirm D-5, D-6, D-7 with the owner
- [ ] T002 Add `check-spec-traceability --spec 019` to `verify`
- [ ] T003 Update `check-design-policy.mjs` empty-state rule (CTA allowed, no `svg`/`img`) with fixtures and self-test
- [ ] T004 Re-read every page's hooks and search schemas; correct the plan.md matrix (it may only shrink)

## Phase 2: US1 Tables (P1)

- [ ] T010 `DataTable`: 40/36 px rows, cell padding, caption, numeric/mono column flags, ellipsis with full value
- [ ] T011 Sort header buttons from a whitelist prop, `aria-sort`, request wiring + component test
- [ ] T012 `FilterBar` (labeled selects, optional search, "Limpiar filtros", count slot) + component test
- [ ] T013 `Pager`: "Mostrando X-Y de Z", "Página N de M", disabled ends, reset to page 1 on filter change + component test
- [ ] T014 Debounced (300 ms) customers `q` search in the clients feature hook
- [ ] T015 `RowActions` ("..." button, DropdownMenu, `Can`, destructive last after separator, hidden when empty) + component test
- [ ] T016 `e2e/patterns-tables.spec.ts` (Bóveda + Clientes): rows, sort, filters, counts, pager, row menu by mouse and keyboard, axe

## Phase 3: US2 Status and US3 States (P1)

- [ ] T020 `StatusBadge` (shapes, label, forced-colors) + component test
- [ ] T021 Exhaustive tone maps per feature (plan.md) + unit tests; reuse existing labels (D-11)
- [ ] T022 `e2e/patterns-status.spec.ts`
- [ ] T023 `EmptyState` (sentence + optional ability-gated CTA) and filtered-empty variant + component test
- [ ] T024 `ProblemMessage`/`ErrorState` (status -> es-CL, correlation code + "Copiar", "Reintentar", 403 copy) + component test
- [ ] T025 Skeleton rows/fields with `aria-busy`
- [ ] T026 `e2e/patterns-states.spec.ts`: empty with/without ability, filtered empty, 500, 403, English title never shown

## Phase 4: US4 Forms and confirmations (P1)

- [ ] T030 `ConfirmDialog` (Dialog, `role="alertdialog"`, focus "Cancelar", pending) + component test
- [ ] T031 Wire revoke secret, delete connection, delete rule
- [ ] T032 Wire reject proposal (keeps reason field)
- [ ] T040 `FormSection`, `FormActions` + component tests; create-dialog wrapper on Dialog (560/720 px)
- [ ] T041 Move customer, product, repository forms into dialogs with sections and help text
- [ ] T042 Move secret, Jira connection, routing rule, knowledge server forms into dialogs
- [ ] T043 Move the proposal form into the 720 px dialog; header action and empty-state CTA open it
- [ ] T044 `e2e/patterns-forms.spec.ts`: eight forms open from header, es-CL inline errors, focus first invalid, 409, success refresh; four confirmations

## Phase 5: US5 Approvals detail (P1)

- [ ] T050 Full-width detail layout in `pr-governance` when `proposalId` is set; breadcrumb crumb via 018 `Breadcrumbs`; "Volver a la lista"
- [ ] T051 Sections "Resumen", "Avance", "Revisión automática", "Cambios propuestos", "Decisión" reusing `ProposalDetail` and the decision panel
- [ ] T052 `deriveTimeline` (plan.md table + three `failed` branches) + unit test; `Timeline` component + test
- [ ] T053 Back/browser back restore page, status and focus on the opened row; 404 "Esta propuesta ya no existe"
- [ ] T054 Same detail view in Fábrica MCP; `e2e/approvals-detail.spec.ts` with axe in both themes

## Phase 6: US6 Pages and login (P2)

- [ ] T060 Login: centered 400 px card, text brand, es-CL errors
- [ ] T061 Clientes y Repositorios per matrix
- [ ] T062 Bóveda de Secretos per matrix
- [ ] T063 Herramientas MCP per matrix
- [ ] T064 Fábrica MCP per matrix
- [ ] T065 Integraciones per matrix
- [ ] T066 Actividad per matrix; Home recent activity uses `StatusBadge`
- [ ] T067 `e2e/pages.spec.ts`: every page x data/empty/error/403 x two themes, axe, keyboard-only run, no custom shortcut

## Phase 7: Polish

- [ ] T070 Update existing tests asserting old markup (payloads untouched); list them in the PR body
- [ ] T071 Opt in `table-light`, `approvals-detail-dark`, `form-dialog-light`; generate; owner review (D-12)
- [ ] T072 `pnpm verify` under `nice -n 19 ionice -c3` (logs in `~/.cache/agentlab-dev/`); confirm AC-12 diff scope

## Dependencies

- 018 (T027, T030-T033) -> T001. T001 -> all. T010-T015 -> T016, T061-T066. T020-T025 -> T026. T030 -> T031, T032. T040 -> T041-T043 -> T044. T052 -> T051 -> T053 -> T054. Phases 2-6 -> Phase 7.

## Analysis (speckit-analyze, before coding)

| ID | Category | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | Scope | Roving focus and keyboard row actions of the first draft are not needed by WCAG | Removed; AC-11 asserts native keyboard paths and no shortcut |
| A2 | Data | Text search exists only on `customerListQuery.q` | Search input only there (D-9) |
| A3 | Routes | Most filters are not in URL search schemas (contracts) | Component state; trade-off documented (D-8) |
| A4 | Data | Page-size selector would need schema changes | Fixed page size (D-8) |
| A5 | UX | Empty CTA and header action must open the same form | One create-dialog per feature, two triggers (AC-07, AC-08) |
| A6 | Modularity | Customer filter options needed in other features | Use the public `useCustomers` export of `clients` |
| A7 | Routes | A dedicated approvals detail route is a route change | Full-width view via existing `proposalId` (D-6) |
| A8 | Data | No per-step timestamps | Derived timeline (D-1) |
| A9 | Gate | Design-policy rule forbade any CTA in empty states in the first draft | Rule updated: CTA allowed, decorative `svg`/`img` forbidden (T003) |
| A10 | A11y | "..." buttons need distinct names | "Acciones para <nombre>" (AC-05) |
| A11 | Copy | API Problem titles are English | `ProblemMessage` maps status (AC-07) |
| A12 | Coupling | 018 T028 wires temporary header action targets | Replaced by create dialogs in T041-T043 |
| A13 | Size | Moving forms into dialogs may push files over 300 lines | Split dialog wrapper and sections per feature |
| A14 | Tests | Existing e2e assert inline forms and the split view | T070 updates markup assertions only |
| A15 | Consistency | Integrations connections fetched with `MAX_PAGE_SIZE` | Count line uses `total`; pager hidden when one page |

## Implementation notes

- No commit touches `main`; merge by PR after owner review; `git merge main` only, never rebase.

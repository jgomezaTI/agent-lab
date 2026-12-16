---
description: "Task list for Page Layout Polish"
---

# Tasks: Page Layout Polish

**Input**: `specs/020-page-layout-polish/{spec.md, plan.md}`
**Tests**: required (component tests, three Playwright layout specs measuring the views, design-policy self-test, three new and six regenerated baselines)
**Traceability**: `node scripts/check-spec-traceability.mjs --spec specs/020-page-layout-polish` in `verify` (tests cite ids as `020 AC-NN`)

## AC -> tasks -> tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T010, T011 | `shared/components/borders.test.tsx`, `design-policy.spec.ts`, `e2e/layout.spec.ts` |
| AC-02 | T020 | `page-header.test.tsx`, `e2e/layout.spec.ts` |
| AC-03 | T021 | `page-header.test.tsx`, `e2e/layout.spec.ts` |
| AC-04 | T022, T023 | `page-section.test.tsx`, `design-policy.spec.ts`, `e2e/layout.spec.ts` |
| AC-05 | T030 | `filter-bar.test.tsx`, `page-section.test.tsx`, `e2e/layout-lists.spec.ts` |
| AC-06 | T030 | `filter-bar.test.tsx`, `e2e/layout-lists.spec.ts` |
| AC-07 | T031, T032 | `empty-state.test.tsx`, `pager.test.tsx`, `problem-message.test.tsx`, `design-policy.spec.ts`, `e2e/layout-lists.spec.ts`, `e2e/visual/layout.spec.ts` (mcp-tools-empty-light) |
| AC-08 | T033 | `e2e/layout-lists.spec.ts` |
| AC-09 | T040, T080 | `data-table.test.tsx`, `e2e/layout-lists.spec.ts`, `e2e/layout-overflow.spec.ts` |
| AC-10 | T041, T081 | `data-table.test.tsx`, `short-id.test.tsx`, `format.spec.ts`, `e2e/layout-lists.spec.ts`, `e2e/layout-overflow.spec.ts`, `e2e/visual/layout.spec.ts` (activity-mobile-dark) |
| AC-11 | T050 | `sidebar-nav.test.tsx`, `e2e/layout.spec.ts` |
| AC-12 | T051 | `summary-card.test.tsx`, `e2e/layout-views.spec.ts` |
| AC-13 | T060, T061 | `row-actions.test.tsx`, `e2e/patterns-forms.spec.ts`, `e2e/layout-views.spec.ts` |
| AC-14 | T062, T084 | `e2e/layout-views.spec.ts`, `e2e/layout-overflow.spec.ts` |
| AC-15 | T063 | `activity-page.test.tsx`, `e2e/layout-views.spec.ts` |
| AC-16 | T064 | `login-page.test.tsx`, `e2e/layout-views.spec.ts`, `e2e/visual/layout.spec.ts` (login-light) |
| AC-17 | T070 | `e2e/layout-views.spec.ts` |
| AC-18 | T071 | `dependency-scope.spec.ts` |

## Phase 1: Setup

- [x] T001 Branch `020-page-layout-polish` from `master`; before screenshots of the eight views
- [x] T002 `check-spec-traceability --spec specs/020-page-layout-polish` in `verify` and `.specify/feature.json` (FR-022)
- [x] T003 Record Javier's decisions of 2026-12-14 16:18 in `spec.md` (DV-1..DV-4, subtle SVG icon, three new baselines)

## Phase 2: Frame (FR-001..004)

- [x] T010 `index.css` base border colour; `Card`, `Badge` and `Table` in `packages/ui` use `border-border` (FR-001)
- [x] T011 `PageLayout`: 1280 px, 32/16 px gutters, 32/24 px gaps (FR-002)
- [x] T020 `PageHeader`: 8 px breadcrumb, 24/32 px title, 65ch description, 36 px actions (FR-003)
- [x] T021 `PageHeader` action alignment at the title's top edge and stacked below 640 px (FR-003)
- [x] T022 `PageSection` (h2/h3, hidden title, actions) and `PageNote` (FR-004)
- [x] T023 `ListBlock` (16 px toolbar to table, 12 px table to pager) applied to every list

## Phase 3: Filters, empty states, tables (FR-005..010)

- [x] T030 `FilterBar` (label above, equal fields, `hasAll`, count slot, Limpiar filtros); MCP tools, Actividad, Fábrica MCP, Aprobaciones, Bóveda and Clientes use it (FR-005)
- [x] T031 `EmptyState` with one subtle 20 px SVG, title, sentence, optional action; `FilteredEmptyState` (FR-006)
- [x] T032 `Pager` renders nothing when empty (FR-010); `emptyState.*` copy replaced by per-view `*.emptyTitle`
- [x] T033 Empty tables replaced by `EmptyState` in Repositorios, Conexiones, Reglas, Entregas (FR-009)
- [x] T040 `DataTable` density: 36 px head, 40 px rows, 16 px padding, 13 px muted head (FR-007)
- [x] T041 `DataTable` named scroll region, `priority: "secondary"` columns hidden below 768 px (FR-008)

## Phase 4: Views (FR-011..019)

- [x] T050 Shell: 56 px mobile bar, brand `className`, sidebar group rhythm, ghost Salir (FR-011)
- [x] T051 Inicio: cards as full links, 24 px number, 40 px activity rows (FR-012)
- [x] T060 Clientes as `DataTable` with product count; `RowActions` "Nuevo producto" that returns focus (FR-013)
- [x] T061 `RowActions.onSelect(trigger)` and focus handoff after the menu closes
- [x] T062 Herramientas MCP, Servidores de conocimiento, Fábrica MCP, Aprobaciones, Integraciones, Bóveda (FR-014..017)
- [x] T063 Auditoría: single "Exportar" menu with CSV and JSONL, short monospace id (FR-018)
- [x] T064 Login: brand outside the card, field and error rhythm, 36 px button (FR-019)

## Phase 5: Gate and verification (FR-020..022)

- [x] T070 `e2e/layout.spec.ts`, `layout-lists.spec.ts`, `layout-views.spec.ts`, `layout-helpers.ts`; adapt the specs that depended on the old copy (FR-021)
- [x] T071 `design-policy` rules `layout-scale`, `dashed-border`, `empty-state-image`, `empty-state-svg-visible` with fixtures and self-test; `dependency-scope.spec.ts` scope check (FR-020, AC-18)
- [x] T072 `pnpm verify` with exit code 0
- [x] T073 Visual baselines: six regenerated (`shell-light`, `shell-dark`, `home-dashboard-light`, `table-light`, `create-section-light`, `approvals-master-detail-dark`), three new (`mcp-tools-empty-light`, `activity-mobile-dark`, `login-light`); `home-card` regenerated byte-identical
- [x] T074 After screenshots of every view, light and dark, 1440 and 375 px
- [x] T075 Javier approves the nine changed baselines: approved 2026-12-15 21:47 (UTC-3): "Sí, el plan es cerrar la 020. Apruebo las 9 capturas de referencia y que, después de la revisión, la mergee a master y pushee master y testing." (merge to master after the Revisor Front review)

## Phase 6: Revisor Front review fixes (2026-12-15, B1–B5)

- [x] T080 B1: pinned `actions` column, `wide` priority (`2xl`), shorter repository/tool cells and button labels, `ShortId` in Entregas; no table with rows scrolls at 1280 or 1440 px
- [x] T081 B2: no 720 px minimum below 768 px, 12 px cell padding there, short date and truncated type in Auditoría, Productos and Rol as `secondary`
- [x] T082 B3: shared `FormActions` (submit + 36 px outline Cancelar 8 px apart, saved message on the same row); `CreateSection` footer removed
- [x] T083 B4: four empty-state descriptions rewritten so they guide instead of repeating the title
- [x] T084 B5: secrets store `dl` stacks below 640 px and never leaves its margins
- [x] T085 `pnpm verify` with exit code 0 after the fixes
- [x] T086 Regenerate only the baselines that change: `activity-mobile-dark`, `create-section-light`
- [x] T087 Javier approves the two regenerated baselines: approved 2026-12-16 12:01 (UTC-3): "dale la apruebo, mergea nomas y pasaas a la 021"

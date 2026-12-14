---
description: "Task list for Page Layout Polish"
---

# Tasks: Page Layout Polish

**Input**: `specs/020-page-layout-polish/{spec.md, plan.md}`
**Tests**: required (component tests, one Playwright spec measuring the layout, design-policy self-test, two baselines)
**Traceability**: `node scripts/check-spec-traceability.mjs --spec specs/020-page-layout-polish` in `verify` (tests cite ids as `020 AC-NN`)

## AC -> tasks -> tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T010, T011 | `e2e/layout.spec.ts`, `e2e/visual/layout.spec.ts` (clients-dark) |
| AC-02 | T012 | `page-section.test.tsx`, `e2e/layout.spec.ts` |
| AC-03 | T020, T021 | `filter-bar.test.tsx`, `e2e/layout.spec.ts`, `e2e/visual/layout.spec.ts` (mcp-tools-empty-light) |
| AC-04 | T030 | `empty-state.test.tsx`, `problem-message.test.tsx`, `e2e/layout.spec.ts` |
| AC-05 | T040 | `e2e/layout.spec.ts` |
| AC-06 | T050 | `e2e/layout.spec.ts` |
| AC-07 | T021, T040 | `e2e/layout.spec.ts` |
| AC-08 | T060 | `design-policy.spec.ts` |
| AC-09 | T011, T070 | `e2e/layout.spec.ts` (axe at 1440 and 375 px) |

## Phase 1: Setup

- [x] T001 Branch `020-page-layout-polish` from `master` (0c45dfe); before screenshots of the main pages
- [x] T002 Add `node scripts/check-spec-traceability.mjs --spec specs/020-page-layout-polish` to `verify`

## Phase 2: Frame

- [x] T010 `PageLayout`, `PageHeader`: gutters, rhythm, 20 px title
- [x] T011 Hairline default border colour and `form-stack` in `index.css`
- [x] T012 `PageSection`, `PageNote` + component test; apply to every page

## Phase 3: Toolbar and states

- [x] T020 `FilterBar`: label above, equal fields, search slot, `hasAll`
- [x] T021 Move the MCP tools, Actividad, Fábrica MCP/Aprobaciones and Clientes toolbars to `FilterBar`
- [x] T030 `EmptyState` (glyph, title, sentence, action) + `emptyState.*` copy; empty tables replaced by it

## Phase 4: Forms, tables, sidebar

- [x] T040 `form-stack` on the nine forms and the login; drop `w-auto` overrides
- [x] T041 `DataTable` surface; 32 px row buttons
- [x] T050 Sidebar: brand row, scrolling nav, footer after a hairline, aligned edges, active and inactive tones; theme control

## Phase 5: Gate and verification

- [x] T060 Design-policy rules (dashed border, type scale, spacing scale, empty-state svg/image) with fixtures and self-test
- [x] T070 `e2e/layout.spec.ts`
- [x] T071 Visual baselines: six regenerated, two new (`mcp-tools-empty-light`, `clients-dark`)
- [ ] T072 Javier approves the eight baselines and the deviations D-1..D-10 of spec.md (**pending**)

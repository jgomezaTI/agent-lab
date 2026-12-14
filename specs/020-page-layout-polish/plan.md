# Implementation Plan: Page Layout Polish

**Branch**: `020-page-layout-polish` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)

## Summary

Web-only refactor of the frame around every view: a shared `PageLayout`/`PageHeader`/`PageSection`/`PageNote`, one `FilterBar` for every list, a designed `EmptyState`, a surface for `DataTable`, the `form-stack` rhythm, a re-composed sidebar, a hairline border default, and three design-policy rules. No API, contract, route, CASL, `packages/ui` or dependency change.

## Technical Context

**Language/Version**: TypeScript 5.x, React 19.3.1, Tailwind 4.3.5
**New dependencies**: none
**Testing**: Vitest component tests (`empty-state`, `page-section`, `filter-bar`, `problem-message`), `e2e/layout.spec.ts` (measures the browser layout and axe), design-policy self-test, two new visual baselines
**Constraints**: 300 lines/file, 60/function, <= 3 params; `t()` in render; `packages/ui` untouched

## Design tokens (spec rubric)

| Token | Value |
| --- | --- |
| Spacing | 4, 8, 12, 16, 24, 32 px (Tailwind 1, 2, 3, 4, 6, 8) |
| Type | 12 (group labels), 13 (meta), 14 (body), 16 (section), 20 (page), 28 (metrics) |
| Controls | 36 px (32 px in table rows) |
| Page | gutters 16/32 px, max 1440 px, header to body 24 px, section to section 32 px, inside a section 12 px |
| Toolbar | label above (13 px, muted), select 224 px, search 256 px, gap 16 px, bottom-aligned |
| Form | label to control 8 px, field to field 24 px, max 36 rem |
| Sidebar | 240 px; brand row 56 px; nav 36 px tiles on a 12 px gutter; footer after a hairline |

## Files

- Shared: `page-layout`, `page-header`, `page-section` (new), `filter-bar`, `empty-state`, `data-table`, `create-section`, `pager`.
- Shell: `sidebar`, `sidebar-nav`, `nav-icon`, `theme-select`, `app-shell`.
- Pages: MCP tools (+ knowledge servers panel), Clientes, Bóveda, Integraciones, Fábrica MCP, Aprobaciones, Actividad, Login; forms use `form-stack`.
- Gate: `scripts/check-design-policy.mjs` and its fixtures.

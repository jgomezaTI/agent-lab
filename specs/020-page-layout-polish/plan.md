# Implementation Plan: Page Layout Polish

**Branch**: `020-page-layout-polish` | **Date**: 2026-12-14 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/020-page-layout-polish/spec.md` (written by the Revisor Front, approved by Javier on 2026-12-14 16:18, Chile time)

## Summary

Web-only visual and structural polish of the eight views, the shell and the login. A single measured scale (4/8/12/16/24/32/48 px) is applied through the shared components in `apps/web/src/shared/components`: `PageLayout`, `PageHeader`, `PageSection`, `PageNote`, `ListBlock`, `FilterBar`, `EmptyState`, `FilteredEmptyState`, `DataTable`, `Pager` and `RowActions`. The views then drop their local layout classes. No API, contract, route, CASL, Prisma or dependency change (AC-18).

## Technical Context

**Language/Version**: TypeScript 5.x, React 19, Tailwind 4
**Primary Dependencies**: existing only (TanStack Table 9, Router, react-hook-form, i18next, `packages/ui`)
**New dependencies**: none
**Testing**: Vitest component tests for each shared component; three Playwright specs that measure the layout and run axe (`e2e/layout*.spec.ts`); `design-policy.spec.ts` for the border layer and the scale rules; three new visual baselines
**Constraints**: 300 lines/file, 60/function, complexity 10, <= 3 params; `t()` in render; no literal copy outside the locale; no `eslint-disable`

## Decisions

- **Border colour**: one `@layer base` rule restores the `--border` token as default; `Card`, `Badge` and `Table` carry `border-border` explicitly (FR-001).
- **Table region**: `DataTable` renders its own `<table>` inside a focusable `role="region"`. The region is named "Tabla de {caption}" so the landmark does not repeat the section name (axe `landmark-unique`); a small deviation from the literal `aria-label={caption}` of FR-008.
- **Secondary columns**: columns marked `meta.priority: "secondary"` get `hidden md:table-cell`; the type is an intersection on `ColumnDef` (no module augmentation).
- **Empty state icon**: one 20 px decorative SVG, `aria-hidden`; no variants, no images (decided by Javier).
- **Clientes "Nuevo producto"** (D-2 default): a per-row action in `RowActions`. The action moves focus to the product section, so it runs in `onCloseAutoFocus` after the Radix menu releases its focus trap.
- **Fábrica MCP branch policy** (D-3 default): a `PageNote`; removed from Aprobaciones.
- **Sidebar brand**: plain text; the monogram tile is not in the spec and was removed.

## Structure

```text
apps/web/src/index.css                      # base border colour
apps/web/src/shared/components/             # layout, header, section, filters, states, table, pager, row actions
apps/web/src/shell/                         # sidebar, nav, theme select, app shell
apps/web/src/features/*/components/         # eight views and login
apps/web/src/locales/es-CL.json             # per-view empty titles, export menu, table region
packages/ui/src/components/                 # card, badge, table borders
scripts/check-design-policy.mjs             # layout-scale and empty-state rules (+ fixtures)
apps/web/e2e/layout*.spec.ts                # measurements, axe, keyboard order
apps/web/e2e/visual/                        # ten baselines (nine changed ones approved by Javier 2026-12-15 21:47)
```

## Verification

`pnpm verify` (lint, typecheck, i18n, design policy, traceability, component tests, diff coverage, knip, build, e2e, visual policy) must exit 0. Baselines were regenerated; Javier approved the nine changed ones on 2026-12-15 21:47 (UTC-3): "Sí, el plan es cerrar la 020. Apruebo las 9 capturas de referencia y que, después de la revisión, la mergee a master y pushee master y testing."

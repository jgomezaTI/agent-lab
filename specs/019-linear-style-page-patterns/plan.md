# Implementation Plan: Linear-Style Admin Page Patterns

**Branch**: `019-linear-style-page-patterns` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/019-linear-style-page-patterns/spec.md`

> **Cambio de enfoque 2026-12-13: panel admin.** Replaces the developer-console plan of commit `aacdf06`: 40 px rows, visible filter bar and count line, "..." row menus, empty states with a CTA, forms in sections, a clearer approvals detail, plain copy; no roving focus or shortcuts. Tone mapping and timeline derivation are kept.

> **Decisiones resueltas 2026-12-13 (decidido por Javier):** D-5 tones approved as proposed; D-6 list with side panel (master-detail) via `proposalId` in Aprobaciones and Fábrica MCP, full view below 1024 px; D-7 collapsible inline creation section above the list. `ConfirmDialog` stays for destructive actions. _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._

## Summary

Web-only: extend the shared `DataTable` and `Pager`, add `FilterBar`, `RowActions`, `StatusBadge`, `EmptyState`, `ErrorState`/`ProblemMessage`, `FormSection`/`FormActions`, `CreateSection`, `MasterDetail`, `ConfirmDialog` and `Timeline` in `apps/web/src/shared/components`, then apply them to the eight pages and the login. Filters use only parameters the endpoints already accept. No API, contract, route, CASL or dependency change.

## Technical Context

**Language/Version**: TypeScript 5.x, React 19.3.1
**Primary Dependencies**: TanStack Table 9.3.1 (`useTable` + `stockFeatures`), Query 5.107.1, Router 1.170.46, react-hook-form 7.91.0 + zod 4.6.7, i18next, CASL, `packages/ui` (Dialog, DropdownMenu, Select, NativeSelect, Input, Textarea, Button, Badge, Table, Skeleton, Form)
**New dependencies**: none
**Testing**: Vitest component tests per component with logic; one Playwright + axe spec per user story; three opted-in baselines
**Constraints**: 300 lines/file, 60/function, <= 3 params; `t()` in render; fetch only in feature `api/`/`hooks/`; no cross-feature internals; shared components feature-agnostic

## Constitution Check

| Gate | Status | Note |
| --- | --- | --- |
| Traceability | Pass | AC-01..AC-12 mapped; `--spec specs/019-linear-style-page-patterns` in `verify` |
| Modularity | Pass | Shared components generic; tone maps and filter specs in each feature |
| No backend/route/CASL change | Pass | Filters limited to accepted params; detail via existing `proposalId` |
| Accessibility | Pass | Native semantics, axe per story, keyboard-only runs |
| Language policy | Pass | Problem `title` never shown; es-CL only |
| Design policy | Pass | Empty-state rule updated: CTA button allowed, no `svg`/`img` |
| Dependencies | Pass | None |

## MAS Stack Validation

Unchanged `nestjs-react`. Forms keep react-hook-form + the contract zod schemas.

## Reutilización

| Need | Reused | New / extended |
| --- | --- | --- |
| Table | `shared/components/data-table.tsx`, `packages/ui` Table | 40 px rows, sort buttons, caption, mono column flag |
| Pagination | `shared/components/pager.tsx` | count line, "Página N de M" |
| Filter controls | NativeSelect/Select, Input | `FilterBar` layout + "Limpiar filtros" |
| Row menu | DropdownMenu, `Can` | `RowActions` |
| Forms | `shared/components/form-fields.ts`, Form primitives | `FormSection`, `FormActions`, `CreateSection` (inline disclosure) |
| Confirm | Dialog | `ConfirmDialog` (`role="alertdialog"`) |
| Proposal detail | `ProposalDetail`, decision panel (mcp-factory public exports) | `MasterDetail` layout (list + side panel, full view below 1024 px), sections, `Timeline` |
| Status labels | each feature's `labels.ts` / `STATUS_LABELS` | `StatusBadge` + tone maps |

## Status tone mapping (exhaustive `Record` per enum; D-5 approved as proposed, 2026-12-13, decidido por Javier)

Tones: `neutral` (muted ring), `success` (filled circle), `danger` (filled square), `pending` (ring), `merged` (diamond). Labels reuse existing `labels.ts` keys; new keys only where none exists.

| Enum (contract) | Value → tone |
| --- | --- |
| `ProposalStatus` (`mcp-factory`) | `queued` pending, `generating` pending, `gate_failed` danger, `pending_approval` pending, `approved` success, `rejected` danger, `publishing` pending, `pr_open` success, `failed` danger |
| `LifecycleStatus` (`catalog`) | `draft` neutral, `pr_open` pending, `testing` pending, `approved` success, `production` merged, `deprecated` neutral |
| `DeliveryStatus` (`integrations`) | `accepted` pending, `unmapped` neutral, `completed` success, `failed` danger |
| `KnowledgeServerStatus` | `compliant` success, `non_compliant` danger |
| `KnowledgeSyncStatus` | `ok` success, `failed` danger |
| `SecretStatus` (`vault`) | `active` success, `revoked` neutral |
| `CustomerStatus` (`clients`) | `active` success, `inactive` neutral |
| `ScanStatus` (`scanner`) | `succeeded` success, `failed` danger |
| `AuditResult` (`audit`) | `success` success, `failure` danger, `denied` danger |
| Audit event `tone` | `neutral` neutral, `success` success, `warning` pending, `danger` danger |
| Contract check boolean (`mcp-factory` report, catalog compliance) | `true` success "Cumple", `false` danger "No cumple" |
| Plain text, no dot | risk tier, proposal mode, tool category, repository role |

No proposal status is "merged": the API does not track PR merge. `merged` appears only for `production` today (D-5) and is otherwise reserved.

## Timeline derivation (existing fields only)

Steps: S1 Solicitud creada, S2 Generación, S3 Verificación, S4 Aprobación, S5 Publicación, S6 PR abierto. Only S1 shows a time (`createdAt`); S4 shows `approvedById` when set; S6 shows `prNumber` and `prUrl` when set; failures show `errorCode`.

| Status | S1 | S2 | S3 | S4 | S5 | S6 |
| --- | --- | --- | --- | --- | --- | --- |
| `queued` | done | current | upcoming | upcoming | upcoming | upcoming |
| `generating` | done | current | upcoming | upcoming | upcoming | upcoming |
| `gate_failed` | done | done | failed ("Fallida") | upcoming | upcoming | upcoming |
| `pending_approval` | done | done | done | current | upcoming | upcoming |
| `approved` | done | done | done | done | current | upcoming |
| `rejected` | done | done | done | failed ("Rechazada") | upcoming | upcoming |
| `publishing` | done | done | done | done | current | upcoming |
| `pr_open` | done | done | done | done | done | done |
| `failed` | inferred, see below |

`failed` (conservative inference from data presence): `report === null` → S2 failed ("Falló"); else `approvedById === null` → S3 failed ("Falló"); else S5 failed ("Falló"); earlier steps done, later ones upcoming. Each branch has a fixture. A real event timeline is D-1.

Timeline copy follows spec "User-Facing Copy" (S2 "Preparando cambios", S3 "Revisión automática", S6 "Solicitud de cambio (PR) abierta").

## Creation section pattern (D-7, resuelta 2026-12-13, decidido por Javier)

> _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The section below is kept as history._

| Aspect | Rule |
| --- | --- |
| Placement | Inside the page, directly above the list it feeds (after the filter bar row when present); one per list (Clientes: cliente, producto, repositorio; Integraciones: conexión, regla) |
| Default | Collapsed; content mounted with `hidden` (values survive "Ocultar"); state not in the URL |
| Triggers | Header action (018 FR-007), section buttons ("Nuevo producto", "Nueva regla"), empty-state CTA; each has `aria-expanded` + `aria-controls` (WAI-ARIA disclosure) |
| Open | Expands and focuses the first field; if already open, only focuses (scroll into view; instant under reduced motion) |
| Close | "Ocultar" (ghost, in the section heading) keeps values; "Cancelar" resets; both return focus to the opening trigger |
| Success | Reset, collapse, refresh list, polite "<Entidad> creado", focus to the trigger; Fábrica MCP selects the new proposal (today's behavior) |
| Errors | Field errors under fields (`aria-invalid`, `aria-describedby`); focus first invalid on submit; server error at form level; section stays open |
| Look | Flat `card` surface, hairline border, no shadow; heading = action label; one column, max 640 px; `FormSection` groups; `FormActions` right-aligned |
| Motion | No height animation; optional opacity <= 150 ms, none under reduced motion |

## Master-detail pattern (D-6, resuelta 2026-12-13, decidido por Javier)

| Aspect | >= 1024 px | < 1024 px |
| --- | --- | --- |
| Layout | List column 360 px (480 px at >= 1440 px) + side panel filling the rest, own vertical scroll, sticky panel header | Detail replaces the list (full view) |
| Columns in list | Herramienta, Estado, Fecha (+ Cliente at >= 1440 px) | All list columns when the list is shown |
| Selection | Row link sets `proposalId` (history push as today); row gets `selected` surface + `aria-current="true"` | Same param; list hidden |
| Focus | Stays on the activated row; panel follows in DOM order; polite "Detalle de la propuesta <id>" | Moves to the detail heading (`tabindex="-1"`) |
| Exit | "Cerrar detalle" removes `proposalId` and focuses the row | "Volver a la lista", breadcrumb crumb or browser back restore page/status and focus the row |
| Empty | "Selecciona una propuesta para ver su detalle." (no icon) | n/a |
| Semantics | Panel = labelled `section` (h2 "Propuesta <id corto>"), not a dialog: no focus trap, no Esc | Same, plus breadcrumb crumb |
| Decision | "Decisión" bar sticky at the panel bottom (Aprobaciones only); reject opens `ConfirmDialog` with reason | Same, at the end of the view |
| Wide content | Diff scrolls horizontally inside a focusable region with an accessible name | Same; no page-level horizontal scroll at 320 px |

Both Aprobaciones y PR (with `DecisionPanel`) and Fábrica MCP (without it) already render `ProposalList` + `ProposalDetail` keyed by `proposalId`; `MasterDetail` only changes the layout around them.

## Page matrix (only parameters the endpoints already accept)

| Page (feature) | Lists (sortable = server whitelist) | Filter bar (URL = already in search schema; state = component state) | Search | Header action -> creation section | Row menu | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| Inicio (`home`) | none (dashboard, 018) | none | none | none | none | none |
| Clientes y Repositorios (`clients`) | customers (`displayName, slug, createdAt`), products (same), repositories (`createdAt, gitUrl, repoRole`) | customers: Estado (state); products: Cliente (state); repositories: Cliente, Producto, Rol (state) | customers `q` | "Nuevo cliente" (customer); section buttons "Nuevo producto", "Nuevo repositorio" | repositories: "Escanear" (existing ability) | none |
| Bóveda de Secretos (`vault`) | secrets (`name, createdAt, lastRotatedAt`) | Estado, Cliente (state) | none | "Nuevo secreto" | "Rotar" (if it exists today), "Revocar" (confirm) | none |
| Herramientas MCP (`mcp-catalog`) | tools (`toolName, createdAt, lifecycleStatus`), knowledge servers (`createdAt, clientId`) | tools: Cliente, Estado, Cumplimiento (URL), Categoría (state) | none | "Registrar servidor de conocimiento" | existing status change actions | none |
| Fábrica MCP (`mcp-factory`) | proposals (`createdAt, status`) | Estado (URL), Repositorio, Modo (state) | none | "Nueva propuesta" (creation section; replaces today's always-visible form) | none | master-detail side panel (`proposalId`), no "Decisión" |
| Aprobaciones y PR (`pr-governance`) | queue (`createdAt, status`) | Estado (URL, default `pending_approval`) | none | none | none | master-detail side panel + "Decisión" |
| Integraciones (`integrations`) | connections (`createdAt`), rules (`createdAt, jiraProjectKey`), deliveries (`createdAt`) | rules: Cliente (state); deliveries: Estado, Cliente (state) | none | "Nueva conexión Jira"; section button "Nueva regla" | connections "Eliminar" (confirm); rules "Eliminar" (confirm) | none |
| Actividad (`audit`) | events (`at` + `order`) | Evento, Cliente (URL); Desde/Hasta (state, `from`/`to`) | none | secondary "Exportar" menu | none | none |
| Login (`auth`) | none | none | none | none | none | none |

T004 re-reads each page's current hooks; the matrix may only shrink (never add a parameter the endpoint does not accept). The customer filter options reuse the existing `useCustomers` public hook (`clients` index export).

## Decisions

| ID | Decision | Rationale |
| --- | --- | --- |
| Q19-01 | Rows 40 px, header 36 px, 16 px cell padding | Comfortable admin density (018 FR-004) |
| Q19-02 | Sort only by whitelist via header buttons | Server pagination; no misleading client sort |
| Q19-03 | Filter bar always visible; URL for params already in the search schema, component state otherwise | No contract change (D-8) |
| Q19-04 | Search input only for customers (`q`) | Only server text search available (D-9) |
| Q19-05 | Count line from `total`; pager "Página N de M" | Visible counts requested by the owner |
| Q19-06 | Row actions in DropdownMenu "..." with `Can` | Clean rows; keyboard accessible by default |
| Q19-07 | Click on the name cell opens detail; no roving focus | Native Tab order is enough for WCAG |
| Q19-08 | Empty state = sentence + one CTA (ability-gated), no icon | Owner request; anti-AI rule kept |
| Q19-09 | `ProblemMessage` maps `status` to es-CL, shows `correlationId` | Language policy |
| Q19-10 | Create forms in a collapsible inline `CreateSection` above the list, opened/focused by the header action and empty-state CTA (D-7, decidido por Javier 2026-12-13) | Keeps context of the list; no modal; no route change |
| Q19-11 | `FormSection` grouping, help under fields, "(obligatorio)" | Admin clarity |
| Q19-12 | Validation on blur and submit, focus first invalid | Clear inline errors |
| Q19-13 | `FormActions`: "Cancelar" then primary, right-aligned | Consistent buttons |
| Q19-14 | `ConfirmDialog` on Dialog, focus on "Cancelar" | No new dependency (D-2) |
| Q19-15 | Approvals: list + side panel via `proposalId`; full view with breadcrumb and "Volver a la lista" below 1024 px (D-6, decidido por Javier 2026-12-13) | Review several proposals without losing place; no route change |
| Q19-16 | Same master-detail in Fábrica MCP (no "Decisión") | One pattern; both pages already key detail by `proposalId` |
| Q19-17 | Derived timeline, no invented timestamps | Data honesty (D-1) |
| Q19-18 | Tone maps exhaustive per enum in each feature, as approved (D-5) | Type-checked coverage |
| Q19-19 | Mono only for IDs, SHAs, branches, error codes, correlation IDs, diff | Owner request |
| Q19-20 | Three baselines: `table-light`, `approvals-master-detail-dark`, `create-section-light` | Minimal opted-in screenshots |

## Project Structure

```text
apps/web/src/shared/components/
  data-table.tsx (extended), pager.tsx (extended)
  filter-bar.tsx, row-actions.tsx, status-badge.tsx
  empty-state.tsx, error-state.tsx, problem-message.tsx
  form-section.tsx, form-actions.tsx, create-section.tsx, master-detail.tsx, confirm-dialog.tsx, timeline.tsx
  *.spec.tsx (one per component with logic)
apps/web/src/features/*/                # tone maps, filter specs, creation sections, page wiring
apps/web/src/features/pr-governance/    # master-detail wiring + decision bar
apps/web/e2e/patterns-tables.spec.ts, patterns-status.spec.ts, patterns-states.spec.ts,
  patterns-forms.spec.ts, approvals-detail.spec.ts, pages.spec.ts
apps/web/e2e/visual/fidelity-map.json   # + 3 screens
scripts/check-design-policy.mjs         # empty-state rule update (+ fixtures)
```

## Language Strings & User-Facing Copy (es-CL)

Keys in spec "User-Facing Copy"; existing labels reused (D-11). Copy rules: short sentences, verbs first on buttons, explain technical terms once.

## Complexity Tracking

None. Removing roving focus and shortcuts simplified `DataTable`.

## Owner confirmations needed

Blocking: none. D-5, D-6 and D-7 resueltas 2026-12-13, decidido por Javier.

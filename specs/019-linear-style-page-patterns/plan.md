# Implementation Plan: Linear-Style Admin Page Patterns

**Branch**: `019-linear-style-page-patterns` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)
**Input**: Feature specification from `specs/019-linear-style-page-patterns/spec.md`

> **Cambio de enfoque 2026-12-13: panel admin.** Replaces the developer-console plan of commit `aacdf06`: 40 px rows, visible filter bar and count line, "..." row menus, empty states with a CTA, forms in sections inside dialogs, full-width approvals detail in the same route, plain copy; no roving focus or shortcuts. Tone mapping and timeline derivation are kept.

## Summary

Web-only: extend the shared `DataTable` and `Pager`, add `FilterBar`, `RowActions`, `StatusBadge`, `EmptyState`, `ErrorState`/`ProblemMessage`, `FormSection`/`FormActions`, `ConfirmDialog` and `Timeline` in `apps/web/src/shared/components`, then apply them to the eight pages and the login. Filters use only parameters the endpoints already accept. No API, contract, route, CASL or dependency change.

## Technical Context

**Language/Version**: TypeScript 5.x, React 19.3.1
**Primary Dependencies**: TanStack Table 9.3.1 (`useTable` + `stockFeatures`), Query 5.107.1, Router 1.170.46, react-hook-form 7.91.0 + zod 4.6.7, i18next, CASL, `packages/ui` (Dialog, DropdownMenu, Select, NativeSelect, Input, Textarea, Button, Badge, Table, Skeleton, Form)
**New dependencies**: none
**Testing**: Vitest component tests per component with logic; one Playwright + axe spec per user story; three opted-in baselines
**Constraints**: 300 lines/file, 60/function, <= 3 params; `t()` in render; fetch only in feature `api/`/`hooks/`; no cross-feature internals; shared components feature-agnostic

## Constitution Check

| Gate | Status | Note |
| --- | --- | --- |
| Traceability | Pass | AC-01..AC-12 mapped; `--spec 019` in `verify` |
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
| Forms | `shared/components/form-fields.ts`, Form primitives | `FormSection`, `FormActions`; dialogs on Dialog |
| Confirm | Dialog | `ConfirmDialog` (`role="alertdialog"`) |
| Proposal detail | `ProposalDetail`, decision panel (mcp-factory public exports) | full-width layout, sections, `Timeline` |
| Status labels | each feature's `labels.ts` / `STATUS_LABELS` | `StatusBadge` + tone maps |

## Status tone mapping (exhaustive `Record` per enum)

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

## Page matrix (only parameters the endpoints already accept)

| Page (feature) | Lists (sortable = server whitelist) | Filter bar (URL = already in search schema; state = component state) | Search | Header action -> dialog | Row menu | Detail |
| --- | --- | --- | --- | --- | --- | --- |
| Inicio (`home`) | none (dashboard, 018) | none | none | none | none | none |
| Clientes y Repositorios (`clients`) | customers (`displayName, slug, createdAt`), products (same), repositories (`createdAt, gitUrl, repoRole`) | customers: Estado (state); products: Cliente (state); repositories: Cliente, Producto, Rol (state) | customers `q` | "Nuevo cliente" (customer); section buttons "Nuevo producto", "Nuevo repositorio" | repositories: "Escanear" (existing ability) | none |
| Bóveda de Secretos (`vault`) | secrets (`name, createdAt, lastRotatedAt`) | Estado, Cliente (state) | none | "Nuevo secreto" | "Rotar" (if it exists today), "Revocar" (confirm) | none |
| Herramientas MCP (`mcp-catalog`) | tools (`toolName, createdAt, lifecycleStatus`), knowledge servers (`createdAt, clientId`) | tools: Cliente, Estado, Cumplimiento (URL), Categoría (state) | none | "Registrar servidor de conocimiento" | existing status change actions | none |
| Fábrica MCP (`mcp-factory`) | proposals (`createdAt, status`) | Estado (URL), Repositorio, Modo (state) | none | "Nueva propuesta" (720 px dialog) | none | full-width proposal detail (`proposalId`) |
| Aprobaciones y PR (`pr-governance`) | queue (`createdAt, status`) | Estado (URL, default `pending_approval`) | none | none | none | full-width detail + decision |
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
| Q19-10 | Create forms in Dialog from header and empty state | One place per task; no route change (D-7) |
| Q19-11 | `FormSection` grouping, help under fields, "(obligatorio)" | Admin clarity |
| Q19-12 | Validation on blur and submit, focus first invalid | Clear inline errors |
| Q19-13 | `FormActions`: "Cancelar" then primary, right-aligned | Consistent buttons |
| Q19-14 | `ConfirmDialog` on Dialog, focus on "Cancelar" | No new dependency (D-2) |
| Q19-15 | Approvals: full-width detail via `proposalId`, breadcrumb crumb, back restores list and focus | Admins read one thing at a time; no route change (D-6) |
| Q19-16 | Same detail view in Fábrica MCP | One pattern |
| Q19-17 | Derived timeline, no invented timestamps | Data honesty (D-1) |
| Q19-18 | Tone maps exhaustive per enum in each feature | Type-checked coverage |
| Q19-19 | Mono only for IDs, SHAs, branches, error codes, correlation IDs, diff | Owner request |
| Q19-20 | Three baselines: `table-light`, `approvals-detail-dark`, `form-dialog-light` | Minimal opted-in screenshots |

## Project Structure

```text
apps/web/src/shared/components/
  data-table.tsx (extended), pager.tsx (extended)
  filter-bar.tsx, row-actions.tsx, status-badge.tsx
  empty-state.tsx, error-state.tsx, problem-message.tsx
  form-section.tsx, form-actions.tsx, confirm-dialog.tsx, timeline.tsx
  *.spec.tsx (one per component with logic)
apps/web/src/features/*/                # tone maps, filter specs, dialogs, page wiring
apps/web/src/features/pr-governance/    # full-width detail layout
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

Blocking: D-5 (tones) before T020, D-6 (approvals detail) before T050, D-7 (form dialogs) before T040.

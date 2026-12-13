# Implementation Plan: Linear-Style Page Patterns for Lists, Status, States, Forms and Detail Views

**Branch**: `019-linear-style-page-patterns` | **Date**: 2026-12-13 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/019-linear-style-page-patterns/spec.md`; depends on `018-linear-style-design-tokens-and-shell` (tokens, shell, primitives); owner choice of Linear as the visual base (2026-12-13).

## Summary

Web-only. Nothing in the API, contracts, database, routes, URLs, request payloads or permissions changes.

1. **Shared patterns** (generic ones in `packages/ui`, app-aware ones in `apps/web/src/shared/components/`): `StatusBadge`, `Timeline`, `EmptyState`, `ErrorState`, `SkeletonRows`, `ConfirmDialog`, `FormField`; extended `DataTable` (36/32 px rows, sortable headers, active row and keyboard model, state slots), `FilterToolbar`, `ResultCount`, restyled `Pager`, `statusTone` maps, `ProblemMessage`, `LiveStatus`.
2. **Lists**: every table becomes a Linear-style list (no card box, hairline rows, hover/selected/focus states) with server-side sort limited to the contract whitelist and a URL-synced filter toolbar.
3. **Status**: one exhaustive tone map per displayed enum; neutral text label plus an 8 px dot (success, danger, pending, merged) and a distinct dot shape per tone for forced-colors.
4. **States**: text-only empty (two variants), skeleton rows at the real row height, inline error with an es-CL message by problem status and the correlation id; no icons or illustrations.
5. **Forms and confirmations**: one compact field layout for the eight existing forms (schemas and payloads untouched) and a `ConfirmDialog` for exactly four destructive actions.
6. **Approvals**: master-detail with sections and a vertical timeline derived only from fields the API already returns.
7. **Coverage**: eight authenticated pages plus the login; the 018 design-policy gate gains two strengthening rules; five opted-in visual baselines.

## Technical Context

**Selected Stack**: `nestjs-react` — NestJS + React (API + SPA); this feature touches only the SPA and `packages/ui`.

**Language/Version**: TypeScript 6.0.3 strict, React 19.3.1, Vite 8.3.8, Tailwind 4.3.5, TanStack Router 1.170.46, Query 5.107.1, Table 9.3.1 (`useTable` + `stockFeatures`), react-hook-form 7.91.0, zod 4.6.7, i18next 27.1.1 (all unchanged).

**Primary Dependencies**: none added. Optional and **not** proposed: `@radix-ui/react-alert-dialog` (D-2). Charts, toasts, virtualization and icon packs are out of scope.

**Storage**: none.

**Testing**: Vitest 5.1.0 + Testing Library (component and mapping tests), Playwright 1.65.1 + `@axe-core/playwright` 4.14.0 with the mocked API (existing `e2e/api-mock.ts` style), opted-in baselines in `apps/web/e2e/visual/`. Deterministic; no live service.

**Target Platform**: evergreen desktop browsers; desktop-first, tables scroll inside their container below 1024 px.

**Project Type**: pnpm monorepo web slice.

**Performance Goals**: no change to request counts or page sizes; filter requests debounced 300 ms; keyboard row navigation without re-rendering the whole table (the active index lives in a ref plus `aria-activedescendant`-free roving `tabindex`); initial JS within the 500 kB budget.

**Constraints**: 300 lines per file, 60 per function, <= 3 params; `packages/ui` generic only; `fetch` only in feature `api/` or `hooks/` (state components receive callbacks); no lint suppression; no literal color; `t()` never at module scope; no screenshot outside `e2e/visual`.

**Scale/Scope**: 9 pages, 12 list tables, 8 forms, 4 confirmations, 1 detail view, about 12 shared components.

## Constitution Check

| Gate | Status | Evidence |
| --- | --- | --- |
| I. Security | PASS | No change to authentication, CSRF, CASL or the API. Hiding or disabling a control still does not authorize: abilities gate visibility exactly as today and the API decides. Error states never render raw server text; only status-based es-CL copy and the correlation id. |
| II/III. Traceability, data models | N/A (recorded) | No audit event or model; confirmations gate calls that already audit themselves. |
| IV. Performance | PASS | Server pagination and sorting kept; debounce; skeleton avoids layout shift. |
| V. Unit testing | PASS | One test per component with logic plus mapping and derivation tests (tasks list the files). |
| VI. Administrative usability | PASS | Clear state, filters, counts, safe destructive actions, bounded result sets, next actions visible (Constitution VI is the main driver of this spec). |
| VII. Error handling | PASS | Dedicated loading/empty/error/forbidden states; controlled failure of a list never blanks the page. |
| VIII/IX. Stack, maintainability | PASS | Existing stack; shared components instead of per-page markup; budgets respected by splitting files. |
| X. Rollback | PASS | Pure web change; revert the merge. |
| XI–XIII. Commits, hygiene, clean code | PASS | Conventional Commits checked with `check-commit-msg.sh`; no suppressions. |
| Frontend Stack | PASS | shadcn primitives reused (Dialog, Button, Table, Badge, Skeleton); new generic components are compositions, not re-implementations; `DataTable` stays on TanStack Table v9 (`useTable` + `stockFeatures`); computed-style Playwright checks. |
| Module layout | PASS | Features keep `components/hooks/api`; no cross-feature internals (approvals reuses `mcp-factory` public `index.ts` as today); `packages/ui` imports nothing app-specific; status maps live in `apps/web/src/shared` and import contract enums from their public `@agentlab/contracts/<domain>` entries. |
| i18n | PASS | All new copy through `t()`; keys in `es-CL.json`; existing labels reused; `i18n:check` green. |
| Colors / icons | PASS | Tokens only; no new icon; `mas/icon-library` untouched. |
| No screenshots | PASS | Five opted-in baselines only; human review. |
| Prototype fidelity | N/A (recorded) | No product HTML prototype exists; Linear is a public reference. |
| B–E MCP / tenant / pipeline | N/A | No backend behavior. |

## MAS Stack Validation

| Topic | Decision |
| --- | --- |
| Table library | PASS: TanStack Table v9 (`useTable`, `stockFeatures`); no manual sort state on the client because sorting is server-side via the URL schema. |
| Forms | PASS: `react-hook-form` + `@hookform/resolvers/zod` unchanged; `mas/no-manual-form-errors` respected (errors come from the resolver). |
| Alert dialog | PASS with a recorded choice: composed from `Dialog` (D-2). |
| Language policy | PASS: artifacts in English; product copy es-CL, quoted in the spec; API English technical strings are never displayed. |
| `security-guidelines.md` vs spec | Guidelines win: no secret value is ever rendered by the new components; secret names are shown, values stay masked as today. |

## Reutilización

Generic capability, so it goes to common modules and not into one business feature: `packages/ui/src/components/` for the presentational pieces, `apps/web/src/shared/components/` for table, toolbar, tone maps and problem mapping. Reused as they are: `Pager`, `DataTable` (extended in place, same props plus optional ones), `useProposalSearch` and the other `validateSearch` hooks, `Can` from `@casl/react`, 018 `PageLayout` and its live region, the 018 contrast helper. The `common-modules` guides (tabular import, file upload, mail) do not apply.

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

## Page matrix

| Page (feature) | Lists (sortable columns = server whitelist) | Filters (existing search schema) | Forms | Destructive | Detail |
| --- | --- | --- | --- | --- | --- |
| Inicio (`home`) | none | none | none | none | layout and tokens only (D-6) |
| Clientes y Repositorios (`clients`) | customers (`displayName, slug, createdAt`), products (same), repositories (`createdAt, gitUrl, repoRole`) | customer and product selects as today | customer, product, repository | none | none |
| Bóveda de Secretos (`vault`) | secrets (`name, createdAt, lastRotatedAt`) | status as today | secret | revoke secret | none |
| Herramientas MCP (`mcp-catalog`) | tools (`toolName, createdAt, lifecycleStatus`), knowledge servers (`createdAt, clientId`) | tool filters as today (lifecycle, category) | knowledge server | none | none |
| Fábrica MCP (`mcp-factory`) | proposals (`createdAt, status`) | status, repository as today | proposal | none | proposal detail (shared with approvals) |
| Aprobaciones y PR (`pr-governance`) | proposals queue (`createdAt, status`) | status (default `pending_approval`) | none | reject proposal | master-detail + timeline |
| Integraciones (`integrations`) | connections (`createdAt`), rules (`createdAt, jiraProjectKey`), deliveries (`createdAt`) | delivery status as today | Jira connection, routing rule | delete connection, delete rule | none |
| Actividad (`audit`) | audit events (`at` + `order`) | event key, customer (and dates if the page already has them) | none | none | none |
| Login (`auth`) | none | none | login | none | none |

Whether a filter exists is read from each page's current `validateSearch` schema during T004; the matrix is corrected there, never extended with new filters (a new filter would need contract support).

## Decisions (ambiguities resolved before coding)

Each item is an author decision under the "most conservative option" rule and is open to owner confirmation (spec "Decisiones pendientes del owner").

| ID | Question | Decision |
| --- | --- | --- |
| Q19-01 | Row and header height | 36 px rows, 32 px header, 13 px text: dense like Linear lists, comfortably above the 24 px target-size minimum (WCAG 2.5.8). One density (D-7). |
| Q19-02 | Cards around tables | Removed. Sections are spaced groups with an `h2`; `Card` stays available in `packages/ui` but no list page wraps a table in it (gate rule in FR-014). |
| Q19-03 | Meaning of "selected" | The single active row that drives a detail panel; no checkboxes, no bulk actions (D-3). |
| Q19-04 | Sorting | Server-side, only whitelisted fields; single-field sort, default sort and order as in the contracts; `aria-sort` on the active header; no client re-sort. |
| Q19-05 | Filters | Only those in the existing `validateSearch` schemas; text filters debounced 300 ms (repo AGENTS.md rule); URL is the state; "Limpiar filtros" and the result count use `Page.total`. |
| Q19-06 | Tone mapping | Table above (D-5). |
| Q19-07 | Dot shapes | success ●, danger ■, pending ring, merged ◆, neutral thin ring, drawn with CSS borders and `clip-path`-free shapes (rotated square) so they survive `forced-colors`; the text label is the primary carrier of meaning (WCAG 1.4.1). |
| Q19-08 | Empty states | Text only, two variants; the primary action appears only when the user's ability allows creating and a creation form exists on that page. |
| Q19-09 | Error copy | `ProblemMessage` maps the problem `status` (400/403/404/409/422/429/5xx and non-JSON) to es-CL keys; the English `title`/`detail` of the API is not shown; `correlationId` is shown in monospace for support. Field-level `errors` stay in the existing form mapping. |
| Q19-10 | Retry | Calls the query's `refetch`; no `fetch` inside components; `401` keeps the existing session handling (no retry button). |
| Q19-11 | Forms | `FormField` wraps the existing controls and schemas; no field renamed, no payload shape changed; first invalid field focused by react-hook-form's `shouldFocusError`; pending label "Guardando…". |
| Q19-12 | Confirmations | Exactly revoke secret, delete connection, delete rule, reject proposal; plain confirmation, focus on "Cancelar", `role="alertdialog"` on the existing `Dialog` (D-2, D-4). Rotate, test, sync, scan, approve and create are not confirmed. |
| Q19-13 | Mutation feedback | `LiveStatus` polite region from 018 `PageLayout`; no toast dependency. |
| Q19-14 | Detail layout | Master-detail at >= 1280 px (list left, 480 px detail panel right, sticky), stacked below; the panel is driven by the existing `proposalId` search parameter; `Esc` and a "Cerrar detalle" button clear it. |
| Q19-15 | Timeline data | Derived table above; no invented timestamps (D-1). |
| Q19-16 | Diff display | `<pre>` in a `tabindex="0"` region with `aria-label`, `max-height`, monospace, scrolls inside; no syntax-highlighting library. |
| Q19-17 | Login | Centered 360 px column, text brand, existing copy and validation, tokens in both themes; no card, shadow, gradient or illustration (D-8). |
| Q19-18 | Branch base | The branch is cut from `main` (2dc8593) and 018 is not on it. When 018 is merged, `git merge main` into this branch (plain merge, no rebase, no force) before T010. |
| Q19-19 | Existing tests | Tests that assert replaced markup (`Card` wrappers, `✓/✗` glyphs, old buttons) are updated, never deleted or weakened; payload assertions stay as they are (SC-004). |
| Q19-20 | Rollback | Revert the merge. |

## Project Structure

```text
packages/ui/src/components/
├── status-badge.tsx   timeline.tsx   empty-state.tsx   error-state.tsx
├── skeleton-rows.tsx  confirm-dialog.tsx   form-field.tsx   (+ *.test.tsx next to each)
apps/web/src/shared/components/
├── data-table.tsx (extended)   data-table-header.tsx   data-table-keys.ts
├── filter-toolbar.tsx   result-count.tsx   pager.tsx (restyled)
├── status-tone.ts   problem-message.tsx   live-status.tsx   list-state.ts
apps/web/src/features/<feature>/components/   # pages re-composed; hooks and api layers unchanged
apps/web/src/features/mcp-factory/components/
├── proposal-detail.tsx (split)   proposal-summary.tsx   proposal-checks.tsx
├── proposal-changes.tsx   proposal-diff.tsx   timeline-steps.ts (+ tests)
apps/web/src/features/auth/components/login-page.tsx
apps/web/src/locales/es-CL.json              # + common.*, states.*, status.*, confirm.*, timeline.*, detail.*
apps/web/e2e/{tables,states,forms-confirm,approvals-detail,pages}.spec.ts
apps/web/e2e/visual/{table-light,table-dark,approval-detail-dark,empty-state-light,login-dark}.spec.ts
scripts/check-design-policy.mjs (+2 rules, fixtures, self-test)
package.json                                  # verify: + traceability for 019
```

## Language Strings & User-Facing Copy (es-CL)

Spec "User-Facing Copy" table is used verbatim under the keys shown. Status labels and page titles already exist per feature (`labels.ts`, `es-CL.json`) and are reused; only missing status labels get new `status.<enum>.<value>` keys. `i18n:check` requires every used key to exist and no orphan keys remain.

## Complexity Tracking

| Deviation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Timeline derived from status and data presence instead of events | The API has no per-step events and the spec forbids backend changes | Inventing timestamps would mislead approvers |
| `ConfirmDialog` on `Dialog` with `role="alertdialog"` | Avoids a new Radix package | Adding `alert-dialog` needs owner approval (D-2) |
| Extending the 018 gate with two rules | Keeps "no icons in states" and "no card around tables" from regressing | Review-only enforcement lets the old look return |
| Per-tone dot shapes | Meaning must survive `forced-colors` and color-blindness | Color-only dots fail WCAG 1.4.1 |

## Owner confirmations needed

The list is the "Decisiones pendientes del owner" table in `spec.md` (D-1 to D-9). Blocking before code: D-2 and D-5 (D-5 only changes mappings, not structure). 018 must be merged first (Q19-18).

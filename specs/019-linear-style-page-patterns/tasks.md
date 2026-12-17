---
description: "Task list for Linear-Style Admin Page Patterns"
---

# Tasks: Linear-Style Admin Page Patterns

**Input**: `specs/019-linear-style-page-patterns/{spec.md, plan.md}`
**Required MAS Inputs**: constitution, language policy, stack `nestjs-react`, `apps/web/AGENTS.md`, spec 018 (tokens, `PageLayout`, `PageHeader`, primitives)
**Tests**: required (component test per component with logic; one Playwright + axe spec per user story; three opted-in baselines)
**Traceability**: `node scripts/check-spec-traceability.mjs --spec specs/019-linear-style-page-patterns` in `verify` (tests cite ids as `019 AC-NN`, see A16)
**Decisiones resueltas 2026-12-13 (decidido por Javier)**: D-5 tones as proposed; D-6 master-detail with side panel (full view below 1024 px); D-7 inline creation section.

> **Cambio de enfoque 2026-12-13: panel admin.** Replaces the task list of commit `94e806f`. Removed: roving row focus, keyboard row actions, text-only empty states. Added: `FilterBar`, count line, `RowActions`, empty-state CTA, inline creation sections with form sections, responsive master-detail (updated 2026-12-13 after D-6/D-7).

## AC -> tasks -> tests

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-01 | T010, T011 | `data-table.test.tsx`, `e2e/patterns-tables.spec.ts`, `e2e/visual/patterns.spec.ts` (table-light) |
| AC-02 | T011 | `data-table.test.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-03 | T012, T014, T061-T066 | `filter-bar.test.tsx`, `use-debounced-value.test.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-04 | T013 | `pager.test.tsx`, `e2e/patterns-tables.spec.ts` |
| AC-05 | T015 | `row-actions.test.tsx`, `integrations-page.test.tsx`, `e2e/patterns-tables.spec.ts`, `e2e/patterns-forms.spec.ts` |
| AC-06 | T020-T022 | `status-badge.test.tsx`, `tone-maps.spec.ts`, `e2e/patterns-status.spec.ts` (incl. forced-colors) |
| AC-07 | T023-T026 | `problem-message.test.tsx`, `list-state.test.tsx`, `proposal-detail.test.tsx`, `e2e/patterns-states.spec.ts` |
| AC-08 | T040-T044 | `create-section.test.tsx`, `e2e/patterns-forms.spec.ts`, `e2e/visual/patterns.spec.ts` (create-section-light) |
| AC-09 | T030-T032 | `confirm-action.test.tsx`, `decision-panel.test.tsx`, `e2e/patterns-forms.spec.ts`, `e2e/patterns-tables.spec.ts` |
| AC-10 | T050-T054 | `master-detail.test.tsx`, `proposal-detail.test.tsx`, `timeline.spec.ts`, `e2e/mcp-factory.spec.ts` (Fábrica MCP and Aprobaciones), `e2e/visual/patterns.spec.ts` |
| AC-11 | T060-T067 | `e2e/pages.spec.ts` (axe), `e2e/patterns-*.spec.ts`, `e2e/mcp-factory.spec.ts` |
| AC-12 | T070-T072 | `dependency-scope.spec.ts`, diff check, gates, visual config |

| SC | Covered by |
| --- | --- |
| SC-001 | AC-01, AC-03, AC-05 over the matrix (T061-T066) |
| SC-002 | AC-07, AC-08 |
| SC-003 | AC-09 |
| SC-004 | AC-11 |
| SC-005 | AC-07 |
| SC-006 | T071 |

## Phase 1: Setup

- [x] T001 Merge 018 into 019 with `git merge --no-ff 018-linear-style-design-tokens-and-shell` (2026-12-13, no rebase), because 018 is not on main yet; after 018 lands, a plain `git merge main` is enough. (D-5, D-6, D-7 resueltas 2026-12-13, decidido por Javier)
- [x] T002 Add `node scripts/check-spec-traceability.mjs --spec specs/019-linear-style-page-patterns` to `verify`
- [x] T003 Update `check-design-policy.mjs` empty-state rule (CTA allowed, no `svg`/`img`) with fixtures and self-test
- [x] T004 Re-read every page's hooks and search schemas; correct the plan.md matrix (it may only shrink)

## Phase 2: US1 Tables (P1)

- [x] T010 `DataTable`: 40/36 px rows, cell padding, caption, numeric/mono column flags, ellipsis with full value
- [x] T011 Sort header buttons from a whitelist prop, `aria-sort`, request wiring + component test
- [x] T012 `FilterBar` (labeled selects, optional search, "Limpiar filtros", count slot) + component test
- [x] T013 `Pager`: "Mostrando X-Y de Z", "Página N de M", disabled ends, reset to page 1 on filter change + component test
- [x] T014 Debounced (300 ms) customers `q` search in the clients feature hook
- [x] T015 `RowActions` ("..." button, DropdownMenu, `Can`, destructive last after separator, hidden when empty) + component test
- [x] T016 `e2e/patterns-tables.spec.ts` (Bóveda + Clientes): rows, sort, filters, counts, pager, row menu by mouse and keyboard, axe

## Phase 3: US2 Status and US3 States (P1)

- [x] T020 `StatusBadge` (shapes, label, forced-colors) + component test
- [x] T021 Exhaustive tone maps per feature (plan.md) + unit tests; reuse existing labels (D-11)
- [x] T022 `e2e/patterns-status.spec.ts`
- [x] T023 `EmptyState` (sentence + optional ability-gated CTA) and filtered-empty variant + component test
- [x] T024 `ProblemMessage`/`ErrorState` (status -> es-CL, correlation code + "Copiar", "Reintentar", 403 copy) + component test
- [x] T025 Skeleton rows/fields with `aria-busy`
- [x] T026 `e2e/patterns-states.spec.ts`: empty with/without ability, filtered empty, 500, 403, English title never shown

## Phase 4: US4 Forms and confirmations (P1)

- [x] T030 `ConfirmDialog` (Dialog, `role="alertdialog"`, focus "Cancelar", pending) + component test
- [x] T031 Wire revoke secret, delete connection, delete rule
- [x] T032 Wire reject proposal (keeps reason field)
- [x] T040 `FormSection`, `FormActions` and `CreateSection` (disclosure with `aria-expanded`/`aria-controls`, `hidden` when collapsed, focus first field on open or re-trigger, "Ocultar" keeps values, "Cancelar" resets, focus back to the opening trigger, success announcement) + component tests _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._
- [x] T041 Wrap customer, product, repository forms in creation sections above their lists, with sections and help text; wire header action, section buttons and empty-state CTAs
- [x] T042 Wrap secret, Jira connection, routing rule and knowledge server forms in creation sections above their lists
- [x] T043 Turn the always-visible proposal form into a collapsed creation section; header action and empty-state CTA open it; success keeps selecting the new proposal in the panel
- [x] T044 `e2e/patterns-forms.spec.ts`: eight forms expand/focus/collapse from every trigger, no `role="dialog"`, es-CL inline errors, focus first invalid, 409, success refresh; four confirmations

## Phase 5: US5 Approvals detail (P1)

- [x] T050 `MasterDetail` shared layout (list 360/480 px, side panel with own scroll and sticky header, placeholder text, selected row with `aria-current`, "Cerrar detalle") + component test; wire in `pr-governance` with `proposalId` and a sticky "Decisión" bar
- [x] T051 Sections "Resumen", "Avance", "Revisión automática", "Cambios propuestos", "Decisión" reusing `ProposalDetail` and the decision panel
- [x] T052 `deriveTimeline` (plan.md table + three `failed` branches) + unit test; `Timeline` component + test
- [x] T053 Below 1024 px full view: breadcrumb crumb via 018 `Breadcrumbs`, focus to the detail heading, "Volver a la lista"/browser back restore page, status and focus on the opened row; >= 1024 px focus stays on the row with a polite announcement; 404 "Esta propuesta ya no existe"; keyboard-scrollable diff region
- [x] T054 Same master-detail in Fábrica MCP (no "Decisión"); e2e at 1280, 1023 and 320 px for Fábrica MCP and Aprobaciones with axe in both themes (`e2e/mcp-factory.spec.ts`)

## Phase 6: US6 Pages and login (P2)

- [x] T060 Login: centered 400 px card, text brand, es-CL errors
- [x] T061 Clientes y Repositorios per matrix
- [x] T062 Bóveda de Secretos per matrix
- [x] T063 Herramientas MCP per matrix
- [x] T064 Fábrica MCP per matrix
- [x] T065 Integraciones per matrix
- [x] T066 Actividad per matrix; Home recent activity uses `StatusBadge`
- [x] T067 `e2e/pages.spec.ts`: every page x data/empty/error/403 x two themes, axe, keyboard-only run, no custom shortcut

## Phase 7: Polish

- [x] T070 Update existing tests asserting old markup (payloads untouched); list them in the PR body
- [x] T071 Opt in `table-light`, `approvals-master-detail-dark`, `create-section-light`; generate; owner review (D-12) (approved 2026-12-14 09:54; regenerated after the Revisor fixes and re-approved by Javier 2026-12-14 11:04: "re aprobadas chat") _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._
- [x] T072 `pnpm verify` under `nice -n 19 ionice -c3` (logs in `~/.cache/agentlab-dev/`); confirm AC-12 diff scope

## Dependencies

- 018 (T027, T030-T033) -> T001. T001 -> all. T010-T015 -> T016, T061-T066. T020-T025 -> T026. T030 -> T031, T032. T040 -> T041-T043 -> T044. T052 -> T051 -> T053 -> T054. Phases 2-6 -> Phase 7.

## Analysis (speckit-analyze, before coding)

| ID | Category | Finding | Resolution |
| --- | --- | --- | --- |
| A1 | Scope | Roving focus and keyboard row actions of the first draft are not needed by WCAG | Removed; AC-11 asserts native keyboard paths and no shortcut |
| A2 | Data | Text search exists only on `customerListQuery.q` | Search input only there (D-9) |
| A3 | Routes | Most filters are not in URL search schemas (contracts) | Component state; trade-off documented (D-8) |
| A4 | Data | Page-size selector would need schema changes | Fixed page size (D-8) |
| A5 | UX | Empty CTA and header action must open the same form | One creation section per list with several triggers (header action, section button, empty-state CTA) (AC-07, AC-08)  _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._ |
| A6 | Modularity | Customer filter options needed in other features | Use the public `useCustomers` export of `clients` |
| A7 | Routes | A dedicated approvals detail route is a route change | Resuelta (D-6): master-detail via existing `proposalId`, full view below 1024 px |
| A8 | Data | No per-step timestamps | Derived timeline (D-1) |
| A9 | Gate | Design-policy rule forbade any CTA in empty states in the first draft | Rule updated: CTA allowed, decorative `svg`/`img` forbidden (T003) |
| A10 | A11y | "..." buttons need distinct names | "Acciones para <nombre>" (AC-05) |
| A11 | Copy | API Problem titles are English | `ProblemMessage` maps status (AC-07) |
| A12 | Coupling | 018 T028 wires temporary header action targets | Replaced by creation sections in T041-T043 |
| A13 | Size | Wrapping forms in creation sections may push files over 300 lines | Split the creation section wrapper and form sections per feature |
| A14 | Tests | Existing e2e assert inline forms and the split view | T070 updates markup assertions only |
| A15 | Consistency | Integrations connections fetched with `MAX_PAGE_SIZE` | Count line uses `total`; pager hidden when one page |
| A16 | Traceability | `check-spec-traceability.mjs` matches bare `AC-NN` ids repo-wide, so 019 ids AC-01..AC-08 are already "cited" by 014-017 tests | Every 019 test names its id as `019 AC-NN`. Superseded: the gate was namespaced in 018 (specs 018+ must cite `NNN AC-NN`), so a bare id of another spec no longer counts |
| A17 | Layout | At 1024 px the content area is about 784 px, so the list column must stay narrow | 360 px list with three columns; Cliente only at >= 1440 px (FR-012) |
| A18 | A11y | A side panel must not behave like a dialog | Labelled `section`, no focus trap or Esc; focus rules per breakpoint (AC-10) |
| A19 | Disclosure | Hidden creation content must not be tabbable and values must survive hiding | `hidden` on mounted content; asserted in AC-08  _Superseded by 022 (D-1): creation forms open in a modal dialog; see specs/022-form-modals/spec.md. The text above is kept as history._ |

## Implementation notes

- No commit touches `main`; merge by PR after owner review; `git merge main` only, never rebase.

## Progress 2026-12-13 (partial implementation)

Done: T001 (merge of 018), T002 (019 traceability line in `verify`; every AC-01..AC-12 is cited), T010-T012
(sortable `DataTable` with `aria-sort`, `FilterBar`, `RowActions`), T013, T020, T030, T052.

Partial: T021 (tones for secrets and proposals only), T023 (`EmptyState` in the vault), T024 (`ProblemMessage`
without "Copiar"; not wired yet), T031 (revoke secret only), T040 (`CreateSection` with "Ocultar"; no FormActions
or success announcement yet), T042 (vault only), T062 (vault only), T067 (`e2e/pages.spec.ts`: axe on every page
with data plus the login in both themes, vault sort and filter, keyboard-only row menu and confirm; the
data/empty/error/403 matrix per page is still pending).

Pending: T003, T004, T014-T016, T022, T025-T026, T032 (delete connection, delete rule, reject proposal with reason),
T041, T043-T044 (creation sections on the other pages), T050-T051, T053-T054 (master-detail with `proposalId`),
T060-T061, T063-T066, T070, T071 (three baselines, need owner review), T072.

AC-12 is asserted by `apps/web/src/dependency-scope.spec.ts`: the web and ui dependency sets equal the ones
merged with 018 (conservative reading: no new runtime dependency).

Improvements done on this branch: per-spec traceability gate (c4313cc), visual job build step (a9ed912, completed in 018), T051 of 018 recorded.

## Progress 2026-12-13, second pass

Done: T031 and T032 (delete connection, delete rule and reject proposal confirm through `ConfirmDialog`; reject
validates the reason first), T043 (proposal form in a collapsed creation section), T054 (Fábrica MCP and
Aprobaciones share `MasterDetail`; e2e at 1280, 1023 and 320 px plus axe, in `e2e/mcp-factory.spec.ts`).

Partial: T050 (`MasterDetail` with `aria-current` row, own scroll, "Cerrar detalle" and polite announcement; list
column is 360 px at every width >= 1024, no 480 px step and no sticky "Decisión" bar yet), T053 ("Volver a la lista"
below 1024 px, focus back to the opened row, 404 "Esta propuesta ya no existe."; no breadcrumb crumb and no focus
move to the detail heading yet; the diff is not a scroll region, so it needs no tabindex).

Done: T041 and T042 (customer, product, repository, Jira connection, routing rule and knowledge server forms
live in collapsed `CreateSection`s above their lists; header action, section buttons and the vault empty-state CTA
open them; the ids `create-customer`, `create-jira-connection` and `create-knowledge-server` are kept, so the 018
header e2e still applies). Help text per section was not added: the existing forms already carry their hints.

Done: T060 (login in a centered 400 px card with the text brand; es-CL errors unchanged). Partial: T024 now has
"Copiar" with a polite "Código copiado." announcement; `ProblemMessage` is still not wired into the pages.

Deviation: the 018 mobile top bar was a `div` outside any landmark, so axe "region" failed below 1024 px. It is now
a `header` (banner) in `apps/web/src/shell/sidebar.tsx`. Changed on 019 because 019 AC-10 tests 320 px.

## Progress 2026-12-14

T010-T012 and T015 marked (done on 2026-12-13). T040 done: `CreateSection` adds "Cancelar" (remounts the form so
values reset, closes, focus back to the trigger) and a polite "Guardado..." status that each create form triggers
through `useAnnounceCreated` after a successful save. FormActions is this footer, not a separate component.

T024, T025, T061, T063-T065, T067 done: `ListState` (skeleton rows with `aria-busy`, `ProblemMessage` with
"Reintentar" and "Copiar", 403 without retry, `EmptyState`) is wired into Clientes (repositorios), Bóveda,
Integraciones (conexiones, reglas, entregas), Herramientas MCP (herramientas y servidores de conocimiento), Fábrica
MCP, Aprobaciones and Actividad. `e2e/pages.spec.ts` runs empty, 500 and 403 on those seven pages in both themes with
axe; data per page stays in the existing page specs. Queries no longer retry a 4xx (`main.tsx`), so the es-CL state
shows at once; 5xx keeps the TanStack default of three retries.

T050 and T053 done: list column 480 px from 1440 px, sticky "Decisión" bar in Aprobaciones, breadcrumb
"Propuesta <id>" while a proposal is open (shown at every width, the conservative reading), and below 1024 px focus
moves to the detail region (labelled "Detalle de la propuesta"; the heading itself loads after the region, so the
region takes focus).

T021, T023, T062, T066 done: tone maps for proposals, secrets, audit results, catalog lifecycle and Jira deliveries
are asserted in `apps/web/src/tone-maps.spec.ts`; Actividad, Herramientas MCP, entregas Jira and Inicio (actividad
reciente) render `StatusBadge`; the vault shows a filtered-empty state with "Limpiar filtros". Inicio keeps its own
copy of the audit tones so it does not load the Actividad chunk. Customer, scan and knowledge server tones are not
rendered as badges (those statuses are not shown as a column today). The 018 baseline `home-dashboard-light` now shows
a "Éxito" badge in actividad reciente, so it must be regenerated and re-approved with the T071 baselines.

T071 generated, NOT approved: `e2e/visual/patterns.spec.ts` and its three snapshots, opted in through
`fidelity-map.json`. Copies for review on the box at `/workspace/agentlab-review/019-baselines/`. The 018 baselines
`shell-light` and `shell-dark` (screen `/vault`) no longer match because 019 changed that page (filter bar, sort,
row menu); they were not regenerated, as they are owner-approved. Fixtures moved to `e2e/proposal-fixtures.ts`.

T070 done: tests updated for the new markup, payloads untouched: `e2e/primitives.spec.ts`, `e2e/shell.spec.ts`,
`e2e/vault-activity.spec.ts`, `e2e/mcp-factory.spec.ts`, `e2e/integrations.spec.ts`, `e2e/mcp-tools.spec.ts`,
`vault-page.test.tsx`, `integrations-page.test.tsx`, `decision-panel.test.tsx`, `knowledge-servers.test.tsx`.
T072 done: `pnpm verify` green on 5796d07 under `nice -n 19 ionice -c3` (logs in `~/.cache/agentlab-019/`);
AC-12 scope is asserted by `dependency-scope.spec.ts`.

## Fixes 2026-12-14 (review of the T071 baselines)

- With a proposal open, the list narrows to Herramienta, Estado and Creada (date only); the tool name is the button
  that opens a row. The list column is 360 px at 1024-1279 px and 480 px from 1280 px (deviation from "480 from
  1440": at 1280 px three columns do not fit in 360 px).
- Every create form (cliente, producto, repositorio, secreto, conexión Jira, regla, servidor de conocimiento,
  propuesta) is one column: label above its field, submit aligned left.

T003 done: `check-design-policy.mjs` rule `empty-state-art` (no `svg`/`img` in `empty-state*.tsx`; a CTA is fine) with bad
and ok fixtures in the self-test. T014 done: Clientes has "Buscar cliente", sent as the existing `q` of
`GET /api/v1/clients` after 300 ms (`useDebouncedValue`, unit test), with "Ningún cliente coincide con la búsqueda.".
T004 done (matrix only shrinks): the delivered matrix is the subset in use today. Not delivered, kept out on purpose:
customer Estado, product and repository filters, tools Categoría, factory Repositorio/Modo, Integraciones filters,
and every sort except Bóveda "Nombre". Each still maps to a parameter the endpoint accepts, so it can be added later
without an API change.

Baselines regenerated 2026-12-14 after the fixes (superseded by the six below, APPROVED): `table-light`,
`approvals-master-detail-dark`, `create-section-light`, plus the 018 `shell-light` and `shell-dark` (`/vault` changed in
019). Box copies: `/workspace/agentlab-review/019-baselines/*.png`.

## Progress 2026-12-14, last open tasks

- T016 `e2e/patterns-tables.spec.ts`: the vault sort/filter and keyboard row-menu tests moved here from
  `pages.spec.ts`, plus the mouse row menu (Rotar section, label above the field, one POST, value never shown) and
  Clientes (repository rows, "Mostrando 1-20 de 45", "Página 1 de 3", "Siguiente" asks page=2, the debounced
  "Buscar cliente" sends one `q=ena` request), all with axe.
- T022 `e2e/patterns-status.spec.ts`: Bóveda and Fábrica badges in light and dark; every badge has text and an
  aria-hidden shape, each tone has one shape and different tones have different shapes; axe clean.
- T026 `e2e/patterns-states.spec.ts`: the empty/500/403 matrix and the filtered-empty vault moved here from
  `pages.spec.ts`, plus empty with the ability (CTA inside the empty state) and without it (no create button).
- T044 `e2e/patterns-forms.spec.ts`: the eight creation sections open from every trigger (header, section and
  empty-state buttons), focus the first field, never open a dialog and collapse with "Ocultar" returning focus;
  the secret form shows "Revisa los campos marcados." and focuses "Cliente", a 409 shows the es-CL save error
  (no English title), a save is announced and refetches the list; delete connection, delete rule and reject
  proposal ask once (cancel or Esc sends nothing, the reason is kept) and send one request. Revoke secret is the
  fourth confirmation, in T016.
- T051: `ProposalDetail` is grouped in labelled sections "Resumen" (summary and PR link), "Avance" (timeline),
  "Revisión automática" (checklist and findings, or "pendiente") and "Cambios propuestos" (diff); "Decisión" stays
  the sticky bar of Aprobaciones. The panel heading is still "Detalle de la propuesta" (the crumb already says
  "Propuesta <id>"); renaming it is left for review to keep the focus target of T053 stable.
- Shared e2e rows live in `e2e/pattern-fixtures.ts` (secret, Jira connection and rule, repository, viewer session,
  problem body, request recorder); `integrations.spec.ts` and `clients.spec.ts` import them instead of copies.

## Review fixes 2026-12-14 (Revisor, 20a7ac0: 0 blocking, 0 high, 3 medium, 11 low)

- M1: `ProblemMessage` maps 400/422 "Revisa los datos ingresados.", 401 "Tu sesión expiró. Vuelve a ingresar.",
  403 "No tienes acceso a esta sección.", 404, 409, 429 "Demasiadas solicitudes. Espera un momento.", 5xx "Ocurrió un
  problema en el servidor. Intenta de nuevo." and network (fetch `TypeError`) "No hay conexión con el servidor.", with
  "Código de seguimiento:" (spec.md copy table). "Reintentar" only for 429, 5xx, network and unknown errors.
- M2: in `forced-colors: active` every `[data-tone-shape]` keeps `forced-color-adjust: none` with a `CanvasText` border;
  success, danger and merged are filled with `CanvasText`, pending keeps a 2 px ring. New forced-colors e2e.
- M3: the proposal detail shows `ProblemMessage` (with "Reintentar" when retryable) for any error but 404; the detail
  query no longer retries 4xx, like the app default.
- B1: `visual/patterns.spec.ts` says APPROVED; test titles keep their `019 AC-NN` ids, snapshot names unchanged.
- B2: spec.md status and D-12 updated (deviations 08:56, baselines 09:54).
- B3: AC -> tests table uses the real file names; T054 and A16 corrected.
- B4: the master-detail e2e runs for Fábrica MCP and Aprobaciones at 1280/1023/320 px in light and dark with axe.
- B5: `ConfirmDialog` takes a promise: it stays open, both buttons disabled and the confirm label "Procesando..."
  until the request settles, then closes. Used by revoke secret, delete connection/rule and reject proposal.
- B6: the "..." trigger is the 36 px icon button (`h-9 w-9`).
- B7: Integraciones delete connection and delete rule live in the row "..." menu (RowActions + ConfirmDialog);
  `ConfirmAction` was removed.
- B8: panel heading and breadcrumb read "Propuesta <8 first characters>"; the side panel region keeps its label, so
  the T053 focus target is unchanged.
- B9: "Copiar" handles a missing or refused clipboard and announces "No se pudo copiar el código...".
- B10: `empty-state-art` covers `empty-state`, `list-state` and `problem-message` files, and the new
  `empty-state-prop-art` catches an svg/img passed to `<EmptyState>` in any file (fixtures for both).
- B11: `Pager` shows only the count line when there is one page (navigation stays when the URL points past it).
- Baselines: B6, B8 and B11 changed five approved baselines (`table-light`, `approvals-master-detail-dark`,
  `create-section-light`, `shell-light`, `shell-dark`). They were regenerated and Javier re-approved them on 2026-12-14 at 11:04 (UTC-3): "re aprobadas chat";
  `home-dashboard-light` came out byte-identical and stays approved (09:54). T071 is done again.

## Approved deviations and improvements (2026-12-14)

Javier approved every listed deviation ("en efecto, esas desviaciones son correctas las puedes mejorar") and allowed
improving them. Status and improvement per deviation:

- 4xx no-retry (019): APPROVED. Kept; no change needed.
- `header` landmark in the mobile bar (019): APPROVED. Kept.
- Master-detail list 480 px from 1280 px (019): APPROVED. Kept.
- 018 T015 native theme select: APPROVED, improved. Now a segmented control (Claro/Oscuro/Sistema) built on native
  radios inside a `fieldset` with legend "Tema": arrow keys move and select, Tab enters and leaves the group, no custom
  key handling (`shell/theme-select.tsx`). It fits the 192 px footer at 13 px.
- 018 T020/FR-011 no icons: APPROVED, improved. Own 16 px monochrome line icons (stroke 1.5, `currentColor`,
  `aria-hidden`) inline beside each sidebar label (`shell/nav-icon.tsx`); no dependency added. `lucide-react` and
  `apps/web/src/icons/index.ts` are still not used.
- 018 T028/FR-007 provisional header actions: APPROVED, made definitive. Every page with a header action uses
  `CreateTrigger` (inline creation section, 019 D-7) and Actividad keeps its export links; the provisional
  `HeaderAction` (focus an existing form) was removed.
- 018 FR-014 decorative images not checked: APPROVED, improved. `check-design-policy.mjs` rule `decorative-image` flags
  an `img` with empty `alt` and any `role="presentation"`/`"none"`, with bad and ok fixtures in the self-test.
- 018 actor shown as "Usuario <8>": APPROVED, unchanged. No existing endpoint returns a name or email (`/auth/me`
  returns only `sub`; the API has no users controller), so the label stays as it is.
- AC-12 conservative reading: APPROVED. Baselines approved 09:54 and, after the review fixes, re-approved 11:04.

Review fixes in the same pass (table-light): the Bóveda "Nuevo valor" input and "Rotar" button left the row; "Rotar"
is an item of the row menu and opens an inline section "Rotar <nombre>" above the table with the label above the field
(Rotar / Cancelar, closes on success). The sort state is a 12 px inline SVG arrow (rotated for descending) plus
`aria-sort` and a screen-reader-only "ascendente"/"descendente"; no visible word.

Baselines regenerated again 2026-12-14 after the approved-deviation improvements (sort arrow, rotate in the row
menu, sidebar icons, theme radio group, detail sections): `table-light`, `approvals-master-detail-dark`,
`create-section-light`, `shell-light`, `shell-dark` and `home-dashboard-light` (its sidebar changed). All six are
APPROVED by Javier on 2026-12-14 at 09:54 (UTC-3): "se ve bien la verdad, pasala al revisor nomas".
Box copies: `/workspace/agentlab-review/019-baselines/*.png`.

## Known limitations

- The visual workflow cannot be dispatched by hand yet: GitHub answers 404 because `.github/workflows/visual.yml` is not on origin/main. It becomes available once main with 018 is pushed (not done from this branch).

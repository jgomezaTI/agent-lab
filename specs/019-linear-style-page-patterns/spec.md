# Feature Specification: Linear-Style Admin Page Patterns

**Feature Branch**: `019-linear-style-page-patterns`
**Created**: 2026-12-13
**Status**: Draft
**Stack**: `nestjs-react` (web only: `apps/web` + `packages/ui`; no API, contract, database, route or permission change)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, density, `PageLayout`, `Breadcrumbs`, `PageHeader`, primitives), `014`-`017` (pages, endpoints, permissions)
**Input**: Apply the Linear visual style chosen by the owner to every page of the **admin panel**: tables with a visible filter bar, counts and clear pagination, row actions in a "..." menu, status badges, loading/empty/error states with a guiding sentence and an action, forms in sections with help text and es-CL inline validation, confirmation for destructive actions, and a clear proposal detail for approvals. Audience: administrators, not necessarily technical. No "AI-made" look.

> **Cambio de enfoque 2026-12-13: panel admin.** The first draft (commits `2a993c8`, `aacdf06`, `94e806f`) targeted a developer console: 36/32 px rows, keyboard row navigation (roving focus, `J`/`K`-style movement), filters reachable by shortcuts, text-only empty states without actions, monospace data and a master-detail split for approvals. The owner clarified the product is an admin panel. Kept: status dot badges, `ConfirmDialog`, `ProblemMessage` in es-CL with `correlationId`, the derived proposal timeline (no invented timestamps), sorting only by server whitelists, no backend/route/CASL change, the anti-AI-aesthetic gate. Changed: 40 px rows, visible filter bar with selects (and search only where the API supports it), "Mostrando X-Y de Z" counts and pagination, "..." row menu, empty states with one call-to-action button, forms grouped in sections opened from the header action, plain-language copy, monospace only for IDs and technical values, and approvals detail as a full-width view in the same route. Removed: roving row focus and any custom shortcut.

## Architecture & Modularity Contract

- **No backend change.** `apps/api`, `packages/contracts` (including list queries and `validateSearch` schemas), Prisma, OpenAPI, CASL, `routeTree.gen.ts` and URLs stay byte-identical. Filters use only parameters the list endpoints already accept; filters that are not in a page's URL search schema live in component state (they reset on reload, documented).
- **Shared web components** (`apps/web/src/shared/components/`, feature-agnostic, no contract imports beyond generic types): `DataTable` (extended), `FilterBar`, `Pager` (extended with counts), `RowActions`, `StatusBadge`, `EmptyState`, `ErrorState`, `ProblemMessage`, `FormSection`, `FormActions`, `ConfirmDialog`, `Timeline`. Status-to-tone maps live in each feature (exhaustive `Record` over the contract enum).
- **Primitives** come from `packages/ui` (Dialog, DropdownMenu, Select/NativeSelect, Input, Button, Badge, Table, Skeleton, Form); none is re-implemented; no new Radix package.
- **Pages** keep their files, routes and data hooks; they gain `PageLayout`/`PageHeader` (018) and the patterns below.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Readable Tables with Visible Filters, Counts and Row Menus (Priority: P1)

As an administrator, I want every list to show its filters on screen, how many items there are, clear pagination and a "..." menu with the actions for each row, so I can find and act on items without knowing shortcuts.

**Why this priority**: Lists are most of the panel (12 list tables on 7 pages).

**Independent Test**: With the mocked API, on Bóveda de Secretos: the filter bar shows a "Estado" select; choosing "Revocado" re-requests with `status=revoked` and the count line updates ("Mostrando 1-3 de 3"); "Limpiar filtros" appears only when a filter is active; each row has a "..." button named "Acciones para <nombre>" that opens a menu with "Revocar"; pagination shows "Página 1 de N" with "Anterior"/"Siguiente"; rows are 40 px.

**Acceptance Scenarios**:

1. **Given** a list with items, **When** it renders, **Then** rows are 40 px, the header row 36 px, numbers use tabular figures, and only IDs, SHAs, branch names and error codes use monospace.
2. **Given** a sortable column (server whitelist), **When** the user activates its header button, **Then** the list re-requests with `sort`/`order` and the header exposes `aria-sort`; non-whitelisted columns are not sortable.
3. **Given** a row with actions the user may perform, **When** the "..." button is activated by mouse or keyboard (Enter/Space), **Then** a menu lists only the allowed actions; destructive items are last, separated and in `danger` text; `Esc` closes it and returns focus.

---

### User Story 2 - Status at a Glance (Priority: P1)

As an administrator, I want statuses shown as a small colored dot plus a word ("Pendiente de aprobación", "Activo", "Con error"), so I understand them without relying on color alone.

**Independent Test**: Component test of `StatusBadge` for every enum value of plan.md; axe on pages with badges; forced-colors keeps the shape distinction.

**Acceptance Scenarios**:

1. **Given** any status enum value, **When** it renders, **Then** the badge shows the tone shape (ring, circle, square, diamond) plus the es-CL label; no large colored fill.

---

### User Story 3 - Loading, Empty, Error and No-Access States that Guide (Priority: P1)

As an administrator, I want every list and detail to tell me what is happening and what I can do next: a skeleton while loading, an empty state with one sentence and a button to create the first item, a clear error with "Reintentar", and a plain message when I lack access.

**Independent Test**: For each list, mock `items: []` (with and without the create ability), a filtered empty result, a 500 and a 403: the empty state shows the sentence and the CTA only with the ability; the filtered empty state shows "No hay resultados con estos filtros" and "Limpiar filtros"; the error shows the es-CL message, "Código de seguimiento: <correlationId>" and "Reintentar"; the 403 shows "No tienes acceso a esta sección"; never the API's English `title`.

**Acceptance Scenarios**:

1. **Given** an empty list and the create ability, **When** it renders, **Then** it shows one sentence (for example "Aún no hay clientes. Crea el primero para empezar.") and one primary button ("Nuevo cliente") that opens the same form as the header action; no icon or illustration.
2. **Given** an empty list without the create ability, **When** it renders, **Then** only the sentence is shown.
3. **Given** a Problem response, **When** the error renders, **Then** the message maps `status` to es-CL copy, shows the `correlationId` in monospace with a "Copiar" button, and offers "Reintentar".

---

### User Story 4 - Forms in Sections and Safe Destructive Actions (Priority: P1)

As an administrator, I want create forms grouped in short sections with help text, clear inline errors in Spanish and consistent buttons, and I want dangerous actions (revoke a secret, delete a Jira connection or routing rule, reject a proposal) to ask me first, so I do not make mistakes.

**Independent Test**: Open "Nuevo secreto" from the header: a dialog titled "Nuevo secreto" shows sections with help text; submitting empty shows es-CL errors under each field and focuses the first invalid field; buttons are "Cancelar" (secondary, left) and "Crear secreto" (primary, right); a server 409 shows a form-level message. Revoke from the row menu opens a `ConfirmDialog` that states the consequence; "Cancelar" has initial focus.

**Acceptance Scenarios**:

1. **Given** any of the eight create forms, **When** it opens, **Then** fields are grouped in sections (title + one-line help), required fields are marked "(obligatorio)", help text sits under the field and is linked with `aria-describedby`.
2. **Given** invalid input, **When** the user leaves a field or submits, **Then** the error shows under the field in es-CL (`aria-invalid`, `aria-describedby`), and on submit focus moves to the first invalid field.
3. **Given** a destructive action, **When** it is chosen, **Then** a `ConfirmDialog` (`role="alertdialog"`) states what happens in plain words, the confirm button uses the `destructive` variant with an explicit verb ("Revocar secreto"), initial focus is on "Cancelar", and pending state disables both buttons.

---

### User Story 5 - Clear Proposal Detail for Approvals (Priority: P1)

As an approver, I want to open a proposal and see, on a full-width view, what it is, its progress, the automatic checks, the proposed changes and the approve/reject decision, with breadcrumbs to go back to the list.

**Independent Test**: In Aprobaciones y PR, select a row: the URL gets `proposalId` (existing search param), the list is replaced by the detail view, breadcrumbs read "Aprobaciones y PR > Propuesta <id corto>", "Volver a la lista" and browser back restore the list with its page and filter; the timeline matches the status per plan.md; approve/reject behave as today with the reject confirmation.

**Acceptance Scenarios**:

1. **Given** `proposalId` in the URL, **When** the page loads, **Then** the full-width detail renders with sections "Resumen", "Avance", "Revisión automática", "Cambios propuestos" and "Decisión"; the list is not shown.
2. **Given** each `ProposalStatus`, **When** the timeline renders, **Then** steps follow the derivation table and only "Solicitud creada" shows a time.
3. **Given** the detail, **When** the user activates "Volver a la lista" or the breadcrumb, **Then** `proposalId` is removed, the list returns with the previous page/status and focus goes to the row that was opened.

---

### User Story 6 - Every Page and the Login on the Same Patterns (Priority: P2)

As an administrator, I want all pages (and the login) to look and behave the same, so the panel feels like one product.

**Independent Test**: One Playwright + axe spec per page group runs in light and dark; the page matrix of plan.md is fully covered.

**Acceptance Scenarios**:

1. **Given** each page of the matrix, **When** it renders with data, empty, error and 403, **Then** the patterns of US1-US4 apply and axe reports zero violations in both themes.
2. **Given** the login page, **When** it renders, **Then** it is a centered 400 px card with "AgentLab", the form fields, es-CL errors and no decorative element.

### Edge Cases

- A filter value in the URL is invalid -> the existing `.catch(undefined)` drops it; the bar shows "Todos".
- A component-state filter (not in the URL) is active and the user reloads -> it resets (documented trade-off; D-8).
- The page number exceeds the last page after a filter -> the pager resets to page 1.
- A row has no allowed actions -> no "..." button (no empty menu).
- A text value is very long (repository URL, tool name) -> it truncates with ellipsis and the full value in `title` and the accessible name; IDs never truncate in the detail view.
- A 403 on a nested list (for example repositories inside Clientes) -> only that section shows "No tienes acceso a esta sección".
- A proposal disappears (404) while its detail is open -> the detail shows "Esta propuesta ya no existe" and "Volver a la lista".
- A mutation fails inside a dialog -> the dialog stays open with the es-CL message; nothing is lost.
- Status values added later to an enum -> the exhaustive `Record` fails type-check, forcing a mapping.

## Clarifications

### Session 2026-12-13 (author decisions under the owner's "most conservative option" rule)

- Q: Text search on every list? -> A: Only where the API accepts it (customers `q`). Other lists show selects only; adding server search is D-9.
- Q: Where do create forms open? -> A: In a Dialog from the header action (and the empty-state CTA); the existing inline forms move inside it (D-7).
- Q: Approvals: master-detail or detail page? -> A: Full-width detail in the same route via the existing `proposalId` search param, with breadcrumbs; a dedicated `/approvals/$id` route would be a route change (D-6).
- Q: Page size selector? -> A: No; it would need URL/search schema changes. The fixed page size of each page stays (D-8).
- Q: Keyboard? -> A: Native Tab order, Enter/Space on buttons and links, Esc in menus/dialogs; no roving focus, no shortcuts.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `DataTable` MUST render 40 px body rows and a 36 px header row with 16 px horizontal cell padding, hairline row separators, a hover surface (`accent`), left-aligned text and right-aligned numbers with `tabular-nums`, ellipsis for long text with the full value available, and monospace only for IDs, SHAs, branch names and error codes.
- **FR-002**: Sorting MUST be offered only for columns in the endpoint's sort whitelist (plan.md matrix), through a header button with `aria-sort`; it sends `sort`/`order` to the API (no client-side sorting of a page).
- **FR-003**: Each list with filters MUST show a visible `FilterBar` above the table: labeled selects for the filters the endpoint already accepts (plan.md matrix; option "Todos" first), a search input only where the API supports text search, "Limpiar filtros" when any filter is active, and the count line on the right. Filters already in the URL search schema stay in the URL; others live in component state.
- **FR-004**: `Pager` MUST show "Mostrando X-Y de Z" (from `page`, `pageSize`, `total`), "Página N de M", and "Anterior"/"Siguiente" buttons disabled at the ends; it is hidden when `total` fits one page but the count line stays.
- **FR-005**: Row actions MUST be in a `RowActions` "..." icon button (36 px, accessible name "Acciones para <nombre>") opening the existing `DropdownMenu` with only the actions the user may perform (`Can`); destructive items last, after a separator, in `danger` text, and always confirmed (FR-011). Clicking the primary cell (name) opens the detail where one exists.
- **FR-006**: `StatusBadge` MUST render dot shape + es-CL label for the tones `neutral` (ring), `success` (circle), `danger` (square), `pending` (ring, pending color), `merged` (diamond); the maps per enum are exhaustive (plan.md). No large fills; risk tier, mode, category and repository role are plain text.
- **FR-007**: Loading MUST show skeleton rows (5, row height) or skeleton fields; no spinner over content; `aria-busy` on the region.
- **FR-008**: `EmptyState` MUST show one guiding sentence and, when the user holds the create ability, one primary button that opens the same create form as the header action; no icon or illustration. A filtered empty result shows "No hay resultados con estos filtros" and "Limpiar filtros". The design-policy gate rule for empty states is updated accordingly (CTA allowed, `svg`/`img` not).
- **FR-009**: `ErrorState`/`ProblemMessage` MUST map Problem `status` (400, 401, 403, 404, 409, 422, 429, 5xx, network) to es-CL copy, show `correlationId` ("Código de seguimiento") with "Copiar", offer "Reintentar" for retryable errors, never render the API `title`, and announce through the 018 live region. 403 shows "No tienes acceso a esta sección".
- **FR-010**: Create forms MUST open in a Dialog (560 px; 720 px for the proposal form) from the header action or the empty-state CTA, grouped by `FormSection` (title + one-line help), with field help under each field (`aria-describedby`), "(obligatorio)" markers, es-CL validation on blur and submit (react-hook-form + the existing zod schemas; messages mapped by the existing i18n zod error map), focus to the first invalid field on submit, server errors at form level, and `FormActions`: "Cancelar" (secondary) then the primary verb ("Crear cliente"), right-aligned; pending disables both and shows "Guardando...". Edit/rotate flows that exist today follow the same layout. On success the dialog closes, the list refreshes and a polite message is announced.
- **FR-011**: `ConfirmDialog` (on the existing Dialog, `role="alertdialog"`) MUST guard: revoke secret, delete Jira connection, delete routing rule, reject proposal (rejection keeps its reason field). It states the consequence in plain words, uses a destructive confirm with an explicit verb, puts initial focus on "Cancelar" and restores focus after closing.
- **FR-012**: Approvals detail MUST be a full-width view in the same route when `proposalId` is set: breadcrumb "Aprobaciones y PR > Propuesta <8 primeros caracteres del id>", "Volver a la lista", sections "Resumen" (tool, client, product, repository, mode, risk, requested by, dates), "Avance" (`Timeline` derived per plan.md), "Revisión automática" (report checks as Cumple/No cumple), "Cambios propuestos" (diff in monospace, collapsible files), "Decisión" (approve/reject as today, gated by ability). Fábrica MCP uses the same detail view for its proposals.
- **FR-013**: All copy is plain es-CL for administrators (spec "User-Facing Copy"); technical terms appear only with a short explanation (for example "Solicitud de cambio (PR)"). Existing labels are reused unless D-11 approves renames.
- **FR-014**: The patterns MUST apply to every page in the plan.md matrix and the login page; the Home "Actividad reciente" list (018) uses `StatusBadge` for the audit tone.
- **FR-015**: Accessibility: tables use native `table` semantics with a caption (visually hidden) naming the list; Tab order follows reading order; every control is reachable with Tab and operable with Enter/Space; menus and dialogs close with Esc and restore focus; no roving focus and no custom shortcut; targets >= 24 px; axe zero violations in both themes.
- **FR-016**: Each component with logic has a component test; each user story has one Playwright + axe spec; `check-spec-traceability --spec 019` is added to `verify`; visual baselines `table-light`, `approvals-detail-dark` and `form-dialog-light` are opted in and owner-reviewed.

### Key Entities

- **ListView**: `{ items, page, pageSize, total }` from `Page<T>` plus the active filters.
- **FilterSpec**: `{ param, labelKey, options, inUrl }` per list, limited to accepted query params.
- **RowAction**: `{ labelKey, ability, destructive, onSelect }`.
- **StatusTone**: `neutral | success | danger | pending | merged`.
- **TimelineStep**: `{ key, state: done | current | upcoming | failed, meta? }` derived from `ProposalView`.

## Criterios de aceptación

- **AC-01**: Given any list with data in both themes, when computed styles are read, then body rows are 40 px, header rows 36 px, numeric cells right-aligned with `tabular-nums`, and monospace appears only in ID/SHA/branch/error-code cells.
- **AC-02**: Given a whitelisted column, when its header button is activated, then exactly one request with the expected `sort`/`order` is issued and `aria-sort` updates; non-whitelisted columns have no sort button.
- **AC-03**: Given each list of the matrix, when filters are changed, then the request carries only accepted parameters, the count line shows "Mostrando X-Y de Z" from the response, "Limpiar filtros" appears only with an active filter and resets to page 1; the customers list sends `q` from its search input (debounced 300 ms); no other list shows a search input.
- **AC-04**: Given a multi-page list, when paginating, then "Página N de M" is correct, "Anterior"/"Siguiente" disable at the ends, and the page param behaves as today (URL where the schema has it).
- **AC-05**: Given rows with actions, when "..." is opened by mouse and by keyboard, then it lists only allowed actions (verified with two mocked abilities), destructive items are last after a separator, Esc restores focus to the button, and rows without allowed actions have no button.
- **AC-06**: Given every enum value of the tone tables, when `StatusBadge` renders, then shape and es-CL label match plan.md; the maps are exhaustive (type-check) and forced-colors keeps shapes visible.
- **AC-07**: Given each list mocked empty (with and without create ability), filtered-empty, 500 and 403, then the empty state shows the sentence and the CTA only with the ability (CTA opens the create dialog), filtered-empty offers "Limpiar filtros", the error shows es-CL copy plus correlation code and "Reintentar" (one new request), the 403 shows the no-access copy, and the English Problem `title` never appears; no `svg` or `img` in these states.
- **AC-08**: Given each of the eight create forms, when opened from the header action, then it renders in a Dialog with sections and help text, submit with empty required fields shows es-CL errors linked by `aria-describedby` and focuses the first invalid field, buttons are "Cancelar" then the primary verb, a mocked 409 shows a form-level message without closing, and success closes the dialog and refreshes the list.
- **AC-09**: Given each of the four destructive actions, when chosen, then a `ConfirmDialog` with `role="alertdialog"` opens with focus on "Cancelar"; confirming issues exactly one request; cancelling issues none; focus returns to the trigger.
- **AC-10**: Given `proposalId` in the URL of Aprobaciones y PR (and Fábrica MCP), then the full-width detail shows the five sections and the breadcrumb; each `ProposalStatus` fixture (plus the three `failed` inference branches) yields the timeline of plan.md; "Volver a la lista" and browser back restore the list with page and status and focus the previously opened row; a 404 shows "Esta propuesta ya no existe".
- **AC-11**: Given every page of the matrix and the login page in light and dark, when axe runs, then there are zero violations; a keyboard-only run (Tab, Shift+Tab, Enter, Space, Esc) completes filter -> row menu -> confirm and form open -> submit; no custom shortcut exists.
- **AC-12**: Given the final diff against `main`, nothing changes under `apps/api`, `packages/contracts`, `prisma`, `routeTree.gen.ts` or CASL files; no new dependency; `pnpm i18n:check`, `pnpm casl`, design-policy and color gates pass; the three baselines diff <= 0.01 after owner approval.

## Eventos de bitácora

None added. Existing mutations keep emitting the events they already emit.

## User-Facing Copy

**Product Locale**: `es-CL`

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Count line | `table.showing` | "Mostrando {{from}}-{{to}} de {{total}}" |
| Pager | `table.pageOf` / `table.previous` / `table.next` | "Página {{page}} de {{pages}}" / "Anterior" / "Siguiente" |
| Filters | `filters.all` / `filters.clear` / `filters.status` / `filters.searchClients` | "Todos" / "Limpiar filtros" / "Estado" / "Buscar cliente por nombre" |
| Row menu | `table.rowActions` | "Acciones para {{name}}" |
| Empty (examples) | `empty.clients` / `empty.secrets` / `empty.connections` / `empty.proposals` / `empty.approvals` / `empty.activity` | "Aún no hay clientes. Crea el primero para empezar." / "Aún no hay secretos guardados." / "Aún no conectas proyectos de Jira." / "Aún no hay propuestas. Pide una nueva herramienta para empezar." / "No hay propuestas por revisar." / "Todavía no hay actividad registrada." |
| Filtered empty | `empty.filtered` | "No hay resultados con estos filtros." |
| Errors | `states.problem.*` | "Revisa los datos ingresados." (400/422), "Tu sesión expiró. Vuelve a ingresar." (401), "No tienes acceso a esta sección." (403), "No encontramos lo que buscas." (404), "Ya existe un registro con esos datos." (409), "Demasiadas solicitudes. Espera un momento." (429), "Ocurrió un problema en el servidor. Intenta de nuevo." (5xx), "No hay conexión con el servidor." (network) |
| Correlation | `states.correlationId` / `states.copy` / `states.retry` | "Código de seguimiento: {{id}}" / "Copiar" / "Reintentar" |
| Forms | `form.required` / `form.cancel` / `form.saving` / `form.create.client` / `form.create.secret` | "(obligatorio)" / "Cancelar" / "Guardando..." / "Crear cliente" / "Crear secreto" |
| Confirm revoke | `confirm.revokeSecret.title` / `.body` / `.confirm` | "¿Revocar este secreto?" / "Las integraciones que lo usan dejarán de funcionar hasta que configures otro." / "Revocar secreto" |
| Confirm delete connection | `confirm.deleteConnection.*` | "¿Eliminar esta conexión con Jira?" / "Dejarás de recibir solicitudes de ese proyecto." / "Eliminar conexión" |
| Confirm delete rule | `confirm.deleteRule.*` | "¿Eliminar esta regla?" / "Las solicitudes de Jira que coincidían dejarán de asignarse automáticamente." / "Eliminar regla" |
| Confirm reject | `confirm.reject.*` | "¿Rechazar esta propuesta?" / "No se publicará. Indica el motivo para quien la pidió." / "Rechazar propuesta" |
| Approvals detail | `approvals.back` / `approvals.crumb` / sections | "Volver a la lista" / "Propuesta {{id}}" / "Resumen", "Avance", "Revisión automática", "Cambios propuestos", "Decisión" |
| Timeline steps | `timeline.*` | "Solicitud creada", "Preparando cambios", "Revisión automática", "Aprobación", "Publicación", "Solicitud de cambio (PR) abierta" |
| Checks | `checks.pass` / `checks.fail` | "Cumple" / "No cumple" |
| Proposal gone | `approvals.notFound` | "Esta propuesta ya no existe." |

## Success Criteria *(mandatory)*

- **SC-001**: 100% of the 12 list tables use `DataTable` + `FilterBar` (where filters exist) + count line + `Pager` + `RowActions` (where actions exist).
- **SC-002**: Every create task is reachable from a visible header button and from the empty state; zero tasks depend on a shortcut.
- **SC-003**: All four destructive actions require confirmation; zero accidental mutations in tests.
- **SC-004**: axe zero violations on 9 pages x 2 themes plus the approvals detail.
- **SC-005**: The English Problem `title` never reaches the UI (asserted on every error fixture).
- **SC-006**: The owner approves the three baselines as a sober, professional admin panel.

## Assumptions

- 018 is merged (or merged into this branch with `git merge main`, never rebase) before implementation.
- Current page sizes and fetch hooks stay; the integrations connections list keeps fetching `MAX_PAGE_SIZE` (counts then come from `total`).
- Existing i18n zod error map provides es-CL field messages; missing messages get new keys.

## Decisiones pendientes del owner

| ID | Question | Conservative default used here | Blocking? / Needed before |
| --- | --- | --- | --- |
| D-1 | Real proposal event timeline (timestamps per step) needs backend; want a later spec? | Derived timeline, only "Solicitud creada" has a time | No / — |
| D-2 | `ConfirmDialog` on the existing Dialog vs adding `@radix-ui/react-alert-dialog` | Existing Dialog with `role="alertdialog"`, no dependency | No / T030 |
| D-3 | Bulk selection and bulk actions | Out of scope | No / — |
| D-4 | Type the secret name to confirm revocation | Not required; plain confirmation | No / T031 |
| D-5 | Status tone mapping in plan.md (for example `gate_failed` = danger, `production` = merged) | As in plan.md | **Yes** / T020 |
| D-6 | Approvals detail: full-width view in the same route (default) vs keep master-detail split vs a dedicated `/approvals/$id` route (route change, later spec) | Full-width view, same route | **Yes** / T050 |
| D-7 | Create forms in a Dialog (default) vs inline sections on the page vs dedicated pages (route change) | Dialog | **Yes** / T040 |
| D-8 | Filters not present in a page's URL schema are kept in component state (lost on reload); persisting them or adding a page-size selector needs contract changes | Component state, fixed page size | No / — |
| D-9 | Text search beyond customers (secrets, tools, proposals, activity) needs backend `q` support | Only customers `q` | No / — |
| D-10 | Login layout: centered card with text brand | As in US6 | No / T060 |
| D-11 | Plainer status labels (for example "pending_approval" -> "Por aprobar", "gate_failed" -> "No pasó la revisión") replacing existing keys | Reuse existing labels; new copy plain | No / T021 |
| D-12 | Human sign-off of the three baselines | Pending review | No / T071 |

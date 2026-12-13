# Feature Specification: Linear-Style Page Patterns for Lists, Status, States, Forms and Detail Views

**Feature Branch**: `019-linear-style-page-patterns`
**Created**: 2026-12-13
**Status**: Draft
**Stack**: `nestjs-react` (web only: `apps/web` + `packages/ui`; no API, contract, database or route change)
**Depends On**: `018-linear-style-design-tokens-and-shell` (tokens, typography, density, sidebar shell, `PageLayout`, retokened primitives). Implementation starts only after 018 is merged into `main`; this branch is cut from the local `main` (2dc8593) so the spec can be reviewed in parallel.
**Input**: Second half of the Linear-style refresh chosen by the owner (Javier Gómez). 018 delivers the foundation; this spec turns it into the page-level patterns of a sober, dense operations console and applies them to the eight authenticated pages and the login page: list-style tables with compact rows, monochrome status badges with one minimal semantic dot, empty / loading / error states, compact forms, confirmation dialogs for destructive actions, and a detail view with a timeline for approvals and PRs. Explicit rejection (unchanged): purple gradients, glassmorphism, glows, decorative emoji, generic shadcn landing look, cards with icons everywhere, generic illustrations.

## Design Reference (public sources, no assets copied)

Same sources and rules as 018 (Linear's public posts *How we redesigned the Linear UI (part II)* and *A calmer interface for a product in motion*, and *Linear Method*); nothing proprietary is copied. Translation into this spec:

| Linear principle (public text) | Requirement in this spec |
| --- | --- |
| Information density without overwhelm; navigation recedes, work leads | 36 px list rows, 13 px data text, one hairline between rows, no zebra, no card around tables (FR-001) |
| "Structure should be felt, not seen": fewer separators | Tables have no outer border box and no vertical cell borders; sections are separated by spacing first (FR-001, FR-008) |
| Fewer, smaller icons; remove icon decoration | Status is text plus an 8 px dot; empty states, section headers and table cells carry no icon (FR-004, FR-010) |
| Focused toolbars and filters above the list | One filter toolbar per list, URL-synced (FR-002) |
| Cohesive detail panels | Master-detail for approvals with a vertical timeline (FR-009) |

## Architecture & Modularity Contract

- **No backend change.** `apps/api`, `packages/contracts`, Prisma, OpenAPI, CASL permissions, request payloads, the route tree and every URL and search parameter stay as they are. The feature diff touches only `apps/web/**`, `packages/ui/**`, `scripts/` (extension of the 018 design-policy gate), `package.json` (traceability line) and `specs/019-*`. No new dependency is proposed (see "Decisiones pendientes del owner" for the one optional primitive).
- **Generic pieces** (no contracts, no routes, no app imports, per the `ui-primitives-only` rule) in `packages/ui/src/components/`: `status-badge` (tone + label + dot), `timeline` (ordered steps with state), `empty-state`, `error-state`, `skeleton-rows` (table skeleton), `confirm-dialog` (composition of the existing `Dialog` and `Button`), `form-field` (label, control slot, help, error). They use only 018 tokens.
- **App-level pieces** in `apps/web/src/shared/components/`: `data-table` (existing, extended: compact rows, sortable headers, row selection and keyboard navigation, skeleton/empty/error slots), `filter-toolbar`, `result-count`, `pager` (existing, restyled), `status-tone` (domain value to tone maps, one exhaustive `Record` per enum), `problem-message` (RFC 9457 problem to es-CL copy through existing keys), `live-status` (polite region for mutation results).
- **Feature pages** keep their folders (`apps/web/src/features/<feature>/`), hooks and API layers; only components change. Features do not import each other's internals (the existing `ProposalDetail` is already exported by `mcp-factory/index.ts` and consumed by `pr-governance`).
- **Server contracts drive sorting and filtering**: a column is sortable only when the list query contract already accepts it (`paginationQuery([...])` in `packages/contracts`); filters use the existing `validateSearch` schemas. No client-side sorting of a partial page.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Dense, Keyboard-Friendly List Tables (Priority: P1)

As an operator scanning clients, secrets, tools, proposals, deliveries and audit events, I want compact list-style tables with a filter toolbar, server-side sorting, a visible hover/selected/focus state and keyboard navigation, so I can read and act on many rows quickly.

**Why this priority**: Tables are most of the console; this is the largest visible change and the main density gain.

**Independent Test**: Open each list page with the mocked API; verify the computed row height (36 px body, 32 px header), hover and selected surfaces, that `ArrowDown/ArrowUp` move the active row and `Enter` opens the detail where one exists, that filters and sort survive a reload because they live in the URL, and that the mocked API receives exactly the `sort`, `order`, `page` and filter parameters of the existing contracts.

**Acceptance Scenarios**:

1. **Given** a list with rows, **When** it renders, **Then** each body row is 36 px high, the header row is 32 px, numbers are right-aligned with tabular numerals, long text truncates with its full value in `title`, and IDs, hashes, branch names and secret names use the monospace stack.
2. **Given** a sortable column header, **When** the user activates it (click or `Enter`/`Space`), **Then** the table requests the matching server sort, the header exposes `aria-sort` (ascending/descending), and a non-sortable column exposes none and is not interactive.
3. **Given** a list with a detail view (factory proposals, approvals), **When** the user moves with the arrow keys and presses `Enter` on a row, **Then** that row becomes the selected row (`aria-selected`, `selected` surface) and its detail opens through the existing `proposalId` search parameter.
4. **Given** active filters, **When** the user clears them from the toolbar, **Then** the URL returns to its defaults, the list reloads, and a result count ("N resultados") built from the page `total` updates.

---

### User Story 2 - Monochrome Status Badges with a Minimal Semantic Dot (Priority: P1)

As an operator, I want every status (proposal, delivery, secret, scan, compliance, lifecycle, audit tone) rendered as neutral text with a small semantic dot (success, danger, pending, merged), so state is readable at a glance without a rainbow of colored pills and never relies on color alone.

**Why this priority**: Statuses carry the approval workflow; the badge replaces ad hoc text and glyphs in every table and detail view.

**Independent Test**: A unit test iterates every status enum exported by `@agentlab/contracts` that the console displays and asserts each maps to exactly one tone with an es-CL label key; a Playwright axe run in both themes verifies contrast of the dot against every row surface (normal, hover, selected).

**Acceptance Scenarios**:

1. **Given** any status value, **When** it renders, **Then** a text label is always present (the dot is `aria-hidden`) and the badge has no background fill.
2. **Given** a status without semantic meaning (for example "draft" or "revoked"), **When** it renders, **Then** it shows the neutral dot style, not a colored one.
3. **Given** the contract enums change (a new value is added), **When** the project type-checks, **Then** the exhaustive `Record` fails to compile until the new value is mapped.

---

### User Story 3 - Empty, Loading and Error States (Priority: P2)

As an operator, I want every list and detail to show a clear empty message, a skeleton while loading and a precise error with retry, so a slow or failing request never leaves a blank or misleading screen.

**Why this priority**: The constitution requires controlled failure; today each page improvises these states.

**Independent Test**: Playwright intercepts each list endpoint to return an empty page, a delayed response, a `500` problem and a `403` problem; the page shows the matching state, no layout jump between skeleton and data rows, and retry re-issues the request.

**Acceptance Scenarios**:

1. **Given** an empty result, **When** the list renders, **Then** a text-only empty state (title, one muted line, and a primary action only if the user's ability allows creating) replaces the table body; no icon and no illustration.
2. **Given** a pending request, **When** the list renders, **Then** skeleton rows with the same 36 px height appear and the region has `aria-busy="true"`.
3. **Given** a failed request, **When** the list renders, **Then** an inline error (`role="alert"`) shows an es-CL message chosen from the RFC 9457 `status` of the body, its `correlationId` in monospace, and a "Reintentar" button; a `403` shows the forbidden variant without retry.

---

### User Story 4 - Compact Forms and Safe Destructive Actions (Priority: P2)

As an operator creating or changing records, I want compact, consistent forms and a clear confirmation before anything destructive, so I work fast without risking an accidental revoke or delete.

**Why this priority**: Eight forms and four destructive actions exist today with different layouts; consistency lowers error risk (Constitution VI).

**Independent Test**: For each of the eight forms, submit invalid data and verify field-level errors linked with `aria-describedby`, `aria-invalid`, focus on the first invalid field and unchanged request payloads on valid data; for each destructive action verify the confirmation dialog, focus on "Cancelar", `Esc` cancel with zero API calls, and exactly one call on confirm.

**Acceptance Scenarios**:

1. **Given** any of the existing forms (customer, product, repository, secret, Jira connection, routing rule, knowledge server, factory proposal), **When** it renders, **Then** labels sit above 32 px controls, help and error text are 12 px, groups are separated by spacing, and primary action is last on the right.
2. **Given** a destructive action (revoke secret, delete Jira connection, delete routing rule, reject proposal), **When** the user triggers it, **Then** a confirmation dialog names the action and the object, states the consequence in one sentence, focuses "Cancelar" first, uses the destructive button variant for the confirm action and disables it while pending.
3. **Given** a mutation finishes, **When** it succeeds or fails, **Then** a polite live region announces the result and the list refreshes.

---

### User Story 5 - Approval Detail and Timeline (Priority: P2)

As a second-person approver, I want the selected proposal to open as a detail panel with its summary, verification result, findings, changed files, diff, decision actions and a vertical timeline of where it stands, so I can decide quickly and see the PR outcome.

**Why this priority**: "Aprobaciones y PR" is the governance core of AgentLab.

**Independent Test**: With the mocked API returning one proposal per status, the detail shows the timeline steps and states derived from the existing fields, exactly one step is marked `aria-current="step"` (or the failed step for failed/rejected), the PR link appears when `prUrl` exists, and approve/reject send the same requests as before.

**Acceptance Scenarios**:

1. **Given** a proposal in `pending_approval`, **When** its detail opens, **Then** the timeline shows created, generation and verification as done and approval as current, with the decision panel visible only to users who hold the existing permission.
2. **Given** a proposal in `pr_open`, **When** its detail opens, **Then** every step is done and the PR number and link are shown in monospace.
3. **Given** a proposal in `gate_failed`, `rejected` or `failed`, **When** its detail opens, **Then** the failing step is marked with the danger tone and a text label ("Fallida", "Rechazada" or "Falló") and the `errorCode` is shown in monospace when present.
4. **Given** the diff text is long, **When** it renders, **Then** it sits in a monospace region that scrolls inside itself, is keyboard-focusable with an accessible name, and does not widen the page.

---

### User Story 6 - Apply the Patterns to All Pages and the Login (Priority: P3)

As an operator, I want the eight authenticated pages and the login to feel like one product, so the refresh is consistent and there is no old-style leftover.

**Why this priority**: Consistency is the point of the refresh, but it follows once the patterns exist.

**Independent Test**: A Playwright matrix visits Inicio, Clientes y Repositorios, Bóveda de Secretos, Herramientas MCP, Fábrica MCP, Aprobaciones y PR, Integraciones, Actividad and the login in light and dark; each has one `h1`, one `main`, zero axe violations, no icon inside section headers or empty states, and no `<Card>` wrapping a table.

**Acceptance Scenarios**:

1. **Given** each page, **When** it loads, **Then** its tables, status marks, states, forms and confirmations use the shared patterns per the page matrix in plan.md.
2. **Given** the login page, **When** it renders, **Then** it shows a single 360 px column with the text brand "AgentLab", the existing fields and copy, 32 px controls, the shared error pattern, tokens in both themes, and no card shadow, gradient or illustration.

### Edge Cases

- A list returns exactly one page of `pageSize` rows and `total` equals that count -> "Siguiente" is disabled and the count is correct.
- A filter yields zero rows -> the "no results for these filters" variant of the empty state with a "Limpiar filtros" action (distinct from "no data yet").
- The API returns a problem whose `status` has no dedicated copy, or a non-JSON failure -> the generic es-CL message; no raw English title, detail or stack is ever shown, and field-level `errors` keep flowing through the existing form error mapping.
- Rapid typing in the search filter -> requests are debounced (300 ms) and out-of-order responses never overwrite newer ones (TanStack Query key per filter set).
- A status value arrives that the client does not know (older client, newer server) -> the badge renders the raw value as neutral text, never crashes; the type-level exhaustiveness covers known values.
- Row action menus are keyboard reachable; actions hidden until hover remain in the DOM and are visible on `:focus-within` and on touch.
- The selected row disappears after a refresh -> selection and the detail panel close; focus moves to the table.
- A destructive confirmation is open and the session expires -> the request fails with `401` and the existing session handling redirects to the login; no duplicate call.
- Very long diff or very wide table -> scrolls inside its container; at 320 CSS px the page itself does not scroll horizontally.
- `forced-colors: active` -> the dot and the timeline marker keep a shape/text difference (filled vs hollow vs ring, plus text), not only color.

## Clarifications

### Session 2026-12-13 (author decisions under the owner's "most conservative option" rule; see plan.md Decisions)

- Q: Is "selected" a multi-select with bulk actions? -> A: No. There are no bulk operations in the API; "selected" means the single active row that drives a detail panel. Checkbox multi-select is out of scope (open question D-3).
- Q: Which tone does each status get, and what is "merged"? -> A: Mapping in plan.md; `merged` is used for the lifecycle status `production` (shipped to the protected branch). No proposal status is "merged" because the API does not track PR merge.
- Q: Does the timeline show real event times? -> A: Only `createdAt` exists on the proposal view; per-step timestamps would need the audit log to be filterable by resource, which is a backend change. The timeline therefore shows ordered steps with state and no invented times (D-1).
- Q: Which sort columns? -> A: Exactly the server whitelist of each list contract (plan.md matrix).
- Q: Alert dialog primitive? -> A: `ConfirmDialog` is composed from the existing `Dialog` with `role="alertdialog"`; no new package (D-2).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: `DataTable` MUST render list rows 36 px high with a 32 px header, 13 px text, 12 px horizontal cell padding, a 1 px `border` hairline under each row, no zebra striping, no outer box, no vertical borders, sticky header inside its own scroll container, right-aligned tabular numerals, single-line truncation with `title`, and monospace for IDs, hashes, SHAs, branch names, secret names, `errorCode` and file paths. Hover uses `accent`, the selected row uses `selected`, keyboard focus shows the 018 focus ring inset.
- **FR-002**: Every list page MUST have one `FilterToolbar` (28 px controls) containing only the filters its existing search schema supports, a search field only where the contract has a text filter (debounced 300 ms), a "Limpiar filtros" action when any filter is active, and a result count from `total`; filter and sort state lives in the URL through the existing `validateSearch` schemas. Server pagination (`Pager`) stays; the page size and parameters are unchanged.
- **FR-003**: Sorting MUST be offered only for the columns whitelisted by the list contract and MUST be server-side; headers use a native `<button>` inside `<th scope="col">` with `aria-sort`.
- **FR-004**: `StatusBadge` MUST render a neutral text label with a leading 8 px dot; tones are `neutral`, `success`, `danger`, `pending`, `merged` mapped to the 018 tokens; the badge has no fill and no border by default; a text label is mandatory; the dot is `aria-hidden` and differs in shape in `forced-colors`. Domain mapping lives in `apps/web/src/shared/components/status-tone.ts` as one exhaustive `Record` per displayed enum (proposal status, delivery status, knowledge server and sync status, secret status, customer status, scan status, lifecycle status, audit result, audit tone, contract check pass/fail); unknown runtime values fall back to neutral text.
- **FR-005**: Keyboard model for tables with a detail: roving `tabindex` on rows, `ArrowUp/ArrowDown` move the active row, `Home/End` jump, `Enter` opens the detail, `Esc` closes it and returns focus to the row; tables without a detail keep native tab order and have no row-level key handling. No typed single-character shortcut is introduced.
- **FR-006**: `EmptyState`, `SkeletonRows` and `ErrorState` MUST be the only way lists and details show those states. Empty: title, one muted line, optional primary action gated by the existing ability; two variants (no data, no results for filters). Loading: skeleton rows with the same height as data rows, `aria-busy`, animation disabled under reduced motion. Error: `role="alert"`, an es-CL message chosen from the problem `status` through `ProblemMessage` (the English technical `title`/`detail` of the API are never rendered, per the language policy), the `correlationId` in monospace, "Reintentar" calling the query's refetch; `401` keeps the existing session handling; `403` shows the forbidden variant without retry. None of the three contains an icon or an illustration.
- **FR-007**: `FormField` MUST lay out label (13 px, weight 500) above a 32 px control, help and error text at 12 px, `aria-describedby` and `aria-invalid` wiring, required fields marked in text (not color or asterisk alone), and the first invalid field focused on a failed submit. The eight existing forms keep their `react-hook-form` + zod schemas, their field names and their request payloads; only layout and wiring change. The submit button shows a pending label ("Guardando…") and is disabled while the mutation runs.
- **FR-008**: `ConfirmDialog` MUST be used by exactly these actions: revoke secret (`vault`), delete Jira connection and delete routing rule (`integrations`), reject proposal (`pr-governance` decision panel). It names the action and the object, states the consequence in one sentence, focuses "Cancelar" first, uses `role="alertdialog"`, closes on `Esc` and overlay click without calling the API, disables the confirm button while pending, and restores focus to the triggering control. Non-destructive actions (approve, rotate, test, sync, scan, create) are not confirmed.
- **FR-009**: The approvals detail MUST be a master-detail layout (list plus detail panel at >= 1280 px, stacked below) with sections Resumen (definition list), Verificación (contract checks as `StatusBadge` "Cumple"/"No cumple" instead of the `✓/✗` glyphs), Hallazgos, Cambios (files table), Diff (monospace, scrollable, focusable, labelled) and Decisión (existing `DecisionPanel` and permissions), and a vertical `Timeline` derived only from existing fields according to the plan.md table. Approve and reject send the same requests as today; the "different human approves" rule remains a server rule.
- **FR-010**: Icons: none inside tables, empty/loading/error states or section headers; allowed only where 018 allows them (sidebar, palette, toggles) and on icon-only buttons that need a glyph for their meaning. Status uses the dot, not an icon.
- **FR-011**: Mutation results MUST be announced through `LiveStatus` (`aria-live="polite"` in `PageLayout`) using existing copy keys where they exist and new keys otherwise; no toast library is added.
- **FR-012**: The eight authenticated pages and the login MUST adopt the patterns per the page matrix in plan.md: tables become `DataTable` without a `Card` wrapper, sections become spaced groups with a `h2` (no card chrome), forms use `FormField`, statuses use `StatusBadge`, destructive actions use `ConfirmDialog`, and every list/detail uses the three state components.
- **FR-013**: Copy: all new literals live in `apps/web/src/locales/es-CL.json` under `common.*`, `states.*`, `status.*`, `confirm.*`, `timeline.*` and feature keys; existing keys and texts are reused wherever the text is unchanged (specs 014–017 copy is not rewritten); `pnpm i18n:check` stays green; `t()` is never called at module scope (status and step tables store keys).
- **FR-014**: Gates: the 018 `check-design-policy.mjs` is extended (strengthening only) with two rules for `apps/web/src/features` and `apps/web/src/shared`: no `<svg>` or icon-library element inside `EmptyState`, `ErrorState` or section headings, and no `Card` import in a file that also renders `DataTable`; each rule has a negative fixture and self-test. `mas/no-literal-color`, `check-colors.mjs`, `check-component-tests.mjs` (a test per component with logic), the 300-line file and 60-line function budgets and `pnpm i18n:check` keep passing; no suppression and no baseline bump.
- **FR-015**: Tests: one component test per new component with logic (`StatusBadge`, `Timeline`, `DataTable`, `FilterToolbar`, `EmptyState`, `ErrorState`, `SkeletonRows`, `ConfirmDialog`, `FormField`, `ProblemMessage`, `LiveStatus`, timeline derivation, status tone maps); Playwright with axe per user story route; the API is mocked, no live service.
- **FR-016**: Visual baselines: `table-light`, `table-dark`, `approval-detail-dark`, `empty-state-light` and `login-dark` are added to `apps/web/e2e/visual/fidelity-map.json` with baselines generated by the sanctioned script and reviewed by the owner; no other screenshot in tests and no ad hoc screenshot by an agent.

### Key Entities

- **StatusTone**: `"neutral" | "success" | "danger" | "pending" | "merged"`, a presentation concept; the domain mapping is client code.
- **TimelineStep**: `{ id, labelKey, state: "done" | "current" | "failed" | "upcoming", meta? }` derived from a proposal view; never persisted.
- **ListState**: `"loading" | "error" | "forbidden" | "empty-no-data" | "empty-filtered" | "ready"` derived from the query status, the problem and the page.
- **ConfirmIntent**: `{ titleKey, objectName, consequenceKey, confirmLabelKey }` for one destructive action.

## Criterios de aceptación

- **AC-01**: Given each list page with rows, when it renders in light and dark, then the computed height of every body row is 36 px and of the header row 32 px, cell font size is 13 px, numeric cells use tabular numerals and right alignment, and no row has a box-shadow or a vertical border.
- **AC-02**: Given a list with a detail, when the user presses `ArrowDown`, `ArrowUp`, `Home`, `End` and `Enter`, then the active row moves accordingly, `Enter` sets `aria-selected="true"` and the `proposalId` search parameter, `Esc` clears it and returns focus to that row; hover and selected rows compute to the `accent` and `selected` token colors.
- **AC-03**: Given each list, when a sortable header is activated or a filter changes, then the mocked API receives exactly the contract parameters (`sort`, `order`, `page`, `pageSize`, filters), the URL carries the state and survives a reload, `aria-sort` reflects the order, non-whitelisted columns are not interactive, and "Limpiar filtros" restores the defaults; typing in a search field issues one request per 300 ms window.
- **AC-04**: Given every value of every displayed status enum (listed in plan.md), when `statusTone` is evaluated, then each maps to exactly one tone and one label key; the unit test fails when a contract enum gains a value without a mapping; each badge renders a text label, a `aria-hidden` dot and no background fill; the dot meets 3:1 against `background`, `card`, `accent` and `selected` in both themes (reusing the 018 contrast helper).
- **AC-05**: Given each list endpoint intercepted as empty, delayed, `500` and `403`, when the page renders, then the matching state appears (text-only empty with the correct variant and ability-gated action; skeleton rows of 36 px with `aria-busy`; `role="alert"` error with the es-CL message for the status and the `correlationId` in monospace; forbidden without retry), "Reintentar" re-issues exactly one request, and there is no layout shift greater than one row between skeleton and data.
- **AC-06**: Given each of the eight forms, when invalid data is submitted, then field errors are linked by `aria-describedby` with `aria-invalid="true"`, the first invalid field has focus, no request is sent; when valid data is submitted, then the request payload is byte-identical to the pre-019 payload recorded in the existing tests; controls compute to 32 px.
- **AC-07**: Given each of the four destructive actions, when it is triggered, then a `role="alertdialog"` opens with the action and object named, focus is on "Cancelar", `Esc` and overlay click close it with zero API calls, confirm sends exactly one request with the same payload as before, the confirm button is disabled while pending, focus returns to the trigger, and axe reports zero violations; no non-destructive action opens a confirmation.
- **AC-08**: Given mocked proposals for each of the nine statuses, when the approvals detail opens, then the timeline steps and states equal the derivation table in plan.md, exactly one step has `aria-current="step"` (or the failed step carries the danger tone and its text label), the PR number and link render in monospace for `pr_open`, the `✓/✗` glyphs are gone, the diff region is focusable, labelled, monospace and scrolls inside itself, and approve/reject requests are identical to before.
- **AC-09**: Given the eight authenticated routes and the login in light and dark, when axe runs (including `color-contrast`), then there are zero violations; each page has one `h1` and one `main`; no `svg` exists inside an empty state, error state, section heading or table cell; no `Card` wraps a table; at 320 CSS px the page has no horizontal scroll.
- **AC-10**: Given the final diff against `main`, when paths are listed, then nothing changes under `apps/api`, `packages/contracts`, `prisma` or `apps/web/src/routeTree.gen.ts`; `pnpm casl`, `pnpm i18n:check`, `pnpm lint` (including the extended design-policy gate and its self-test) and `pnpm shadcn:check` pass; every pre-existing unit and Playwright test passes, with tests that assert replaced markup updated (never deleted or weakened) and listed in tasks.md.
- **AC-11**: Given the five opted-in visual screens, when `pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts` runs with fixed clock, locale `es-CL`, reduced motion and animations disabled, then the diff ratio is <= 0.01 against baselines approved by the owner.

## Eventos de bitácora

None. No backend, no audit event is added or changed; the existing events of 014–017 continue to be emitted by unchanged endpoints. Confirmations only gate calls that already audit themselves.

## User-Facing Copy

**Product Locale**: `es-CL` (new keys only; existing page copy from 014–017 is reused as is).

| Context / Surface | String Key (if known) | Literal Text |
| --- | --- | --- |
| Result count | `common.resultCount` | "{{count}} resultados" (`count` plural: "1 resultado") |
| Clear filters | `common.clearFilters` | "Limpiar filtros" |
| Search field label | `common.search` | "Buscar" |
| Retry | `states.retry` | "Reintentar" |
| Empty, no data | `states.empty.title` | "Aún no hay datos" |
| Empty, filtered | `states.emptyFiltered.title` / `states.emptyFiltered.detail` | "Sin resultados" / "Ningún registro coincide con los filtros actuales." |
| Forbidden | `states.forbidden.title` / `states.forbidden.detail` | "Sin acceso" / "Tu rol no permite ver esta información." |
| Generic load error | `states.error.title` | "No se pudo cargar la información" |
| Problem message by status | `states.problem.generic` / `states.problem.notFound` / `states.problem.conflict` / `states.problem.rateLimited` / `states.problem.server` | "No se pudo completar la solicitud." / "No encontramos el recurso." / "Hay un conflicto con el estado actual. Actualiza e intenta de nuevo." / "Demasiadas solicitudes. Espera un momento." / "Ocurrió un error en el servidor." |
| Correlation id label | `states.correlationId` | "ID de seguimiento" |
| Loading region label | `states.loading` | "Cargando…" |
| Saving | `common.saving` | "Guardando…" |
| Required field marker | `form.required` | "obligatorio" |
| Confirm: cancel | `confirm.cancel` | "Cancelar" |
| Confirm: revoke secret | `confirm.revokeSecret.title` / `confirm.revokeSecret.consequence` / `confirm.revokeSecret.action` | "Revocar secreto {{name}}" / "Los servicios que lo usan dejarán de poder leerlo." / "Revocar" |
| Confirm: delete Jira connection | `confirm.deleteConnection.title` / `confirm.deleteConnection.consequence` / `confirm.deleteConnection.action` | "Eliminar conexión {{name}}" / "Se dejarán de recibir tickets de Jira por esta conexión." / "Eliminar" |
| Confirm: delete routing rule | `confirm.deleteRule.title` / `confirm.deleteRule.consequence` / `confirm.deleteRule.action` | "Eliminar regla {{name}}" / "Los tickets que coincidían con ella quedarán sin mapear." / "Eliminar" |
| Confirm: reject proposal | `confirm.rejectProposal.title` / `confirm.rejectProposal.consequence` / `confirm.rejectProposal.action` | "Rechazar propuesta {{name}}" / "La propuesta se cierra y no se publicará ningún PR." / "Rechazar" |
| Mutation announced | `liveStatus.saved` / `liveStatus.failed` | "Cambios guardados." / "No se pudo completar la acción." |
| Timeline steps | `timeline.created` / `timeline.generation` / `timeline.verification` / `timeline.approval` / `timeline.publication` / `timeline.pullRequest` | "Solicitud creada" / "Generación" / "Verificación" / "Aprobación" / "Publicación" / "PR abierto" |
| Timeline step states (text for assistive tech and forced colors) | `timeline.state.done` / `timeline.state.current` / `timeline.state.failed` / `timeline.state.upcoming` | "Completado" / "En curso" / "Con error" / "Pendiente" |
| Timeline terminal labels | `timeline.rejected` / `timeline.failed` / `timeline.gateFailed` | "Rechazada" / "Falló" / "Fallida" |
| Contract check result | `status.check.pass` / `status.check.fail` | "Cumple" / "No cumple" |
| Detail sections | `detail.summary` / `detail.verification` / `detail.findings` / `detail.changes` / `detail.diff` / `detail.decision` | "Resumen" / "Verificación" / "Hallazgos" / "Cambios" / "Diff" / "Decisión" |
| Detail close | `detail.close` | "Cerrar detalle" |
| Status labels | `status.<enum>.<value>` (reuse existing labels in each `labels.ts` where present) | existing texts, e.g. "Pendiente de aprobación" |

## Success Criteria *(mandatory)*

- **SC-001**: 100% of the list tables in the eight pages compute 36 px rows and 32 px headers; 100% of displayed status enums have an exhaustive tone mapping (compile-time and unit test).
- **SC-002**: Axe reports zero violations on 9 pages x 2 themes = 18 combinations and on each state (empty, loading, error, confirm dialog) of at least one list page per feature.
- **SC-003**: Every list and every destructive action has a Playwright case; the four confirmations send exactly one request on confirm and zero on cancel.
- **SC-004**: Request payloads and URLs are unchanged: the pre-existing mocked-API assertions pass without edits to expected payloads.
- **SC-005**: Zero new dependencies, zero lint suppressions, zero literal colors, zero hits of the design-policy gate; initial JavaScript stays within the 500 kB budget.
- **SC-006**: The owner approves the five visual baselines after a human review that the result reads as professional and not AI-styled (a human decision, not a metric).

## Assumptions

- 018 is merged first; 019 reuses its tokens, `PageLayout`, retokened primitives, contrast helper and design-policy gate.
- All eight forms and four destructive actions listed here are the complete set today (verified by reading `apps/web/src/features` on 2026-12-13); if implementation finds another, it follows the same pattern and is added to the matrix.
- The Home page remains sample content (see D-6); it receives the layout and tokens only.
- No data volume change: lists are server-paginated; the page sizes are the existing ones.

## Decisiones pendientes del owner

| ID | Question | Conservative default used in this spec | Needed before |
| --- | --- | --- | --- |
| D-1 | A real event timeline with per-step timestamps and actors needs the audit log to be filterable by resource (a backend and contract change). Do you want a later spec for it? | Timeline without times, derived from existing fields; only `createdAt` shown | T040 |
| D-2 | `ConfirmDialog` on the existing `Dialog` (`role="alertdialog"`) or add the Radix `alert-dialog` primitive (`@radix-ui/react-alert-dialog` via `shadcn add alert-dialog`, a new dependency)? | Existing `Dialog`, no dependency | T012 |
| D-3 | Multi-select with checkboxes and bulk actions? Nothing in the API is bulk today. | Not included; single active row only | T020 |
| D-4 | Type-to-confirm (typing the secret name) for revoking a secret, or a plain confirmation? | Plain confirmation | T052 |
| D-5 | Tone mapping: `pr_open` proposal = success (final factory outcome); lifecycle `testing` = pending, `production` = merged; audit `denied` = danger; `queued` = pending. Confirm or change. | As written in plan.md | T011 |
| D-6 | What the Home page should show (still sample RUT/date helpers). | Unchanged content | T060 |
| D-7 | Density: only the 36 px default, or also a "comfortable" 44 px option in the sidebar menu later? | Single density | T020 |
| D-8 | Login layout: centered 360 px column without a card (proposed) or a split screen with a brand panel? | Centered column, text brand only | T061 |
| D-9 | Human sign-off of the five visual baselines. | Pending review | T070 |

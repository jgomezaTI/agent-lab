# Implementation Plan: Form Modals (spec 022)

**Branch**: `022-form-modals`, created from `master` at `40c9f3f` (021 already merged with `--no-ff`) | **Date**: 2026-12-16 | **Spec**: `specs/022-form-modals/spec.md` (Revisor Front draft, approved by Javier 2026-12-16 16:30 UTC-3; baselines approved 2026-12-17 09:08)
**Planner**: Planificador Specs. **Mode**: planning only. The repo on Javier's laptop was read-only (Read, ls, grep and node_modules reads); nothing was built, installed, run or committed.
**Stack**: `nestjs-react`, web only (`apps/web` + `packages/ui`). No API, contract, Prisma, CASL, route, OpenAPI or dependency change.

## Decision log

| Date (UTC-3) | Source | Decision | Effect on this plan |
| --- | --- | --- | --- |
| 2026-12-16 16:30 | Javier | "Apruebo la spec 022 con las decisiones por defecto". D-1..D-9 and DV-1..DV-5 stand as the spec proposes them. | All tasks are written with those defaults. |
| 2026-12-16 | Javier (standing rule, relayed by Haru) | Approved specs merge with `git merge --no-ff`, never squash. | The Developer never merges; the PR body states the rule (T070). |
| 2026-12-16 | Javier (D-8) | The baseline plan is noted (`create-section-light` replaced by `form-dialog-light`; `form-dialog-scroll-dark` and `form-dialog-mobile-light` added). The concrete screenshots are approved by Javier at the close, by looking at them. | **T061 stops** before any PNG is committed; T062 only runs after his words. Planned: no existing baseline regenerated (see the 2026-12-17 09:08 row: toast-light was). |
| 2026-12-16 | Javier (D-9) | No new dependency. | T001 and T070 run `check-new-deps` and expect zero new pins; `dependency-scope.spec.ts` dependency counts (19 web, 11 ui) stay as they are. |
| 2026-12-16 | Javier (D-1, DV-1) | Modal replaces the 13-Dec decision (019 D-7, FR-010, AC-08). | T002 appends "Superseded by 022" notes to 019/020/021 (text only, no AC id changes); T040 removes the collapsible section. |
| 2026-12-17 09:08 | Javier | "Aprobar las 3 de los modales y regenerar toast-light". The three new PNGs are approved and the existing toast-light baseline is regenerated (the dialog closes on save, so the inline section no longer shows behind the toast). | T062 commits the three PNGs, the regenerated toast-light and the removal of create-section-light (c843fe6). Visual 15/15. |
| 2026-12-16 16:50 | Javier | "el punto dos me gustaria que si lo pregunte". Q2 changes: browser Back/Forward with a dirty modal asks before discarding. A 401 still follows the spec edge case (session flow, values are not kept). | Plan and tasks must add this prompt. Implemented in T026/T055. Labelled **D-10** in the tasks; planned in T026 (guard) and T055 (e2e); details in §5.2 and §5.4. |
| 2026-12-16 16:56 | Javier | "No, para recargar igual, también te quería preguntar … si se aprieta … atrás y adelante, ¿debería esperar a que termine el guardado? … debería esperar a que se termine el guardado y … cuando termine hacer la redirección." Read by Haru as: Q9 → reload also asks (native browser prompt, only with the modal open and unsaved changes); Q10 → Back/Forward while saving waits for the save, then navigates; on failure it stays and the inline error remains. | D-10 extended; §5.2 guard, Q9, Q10, R15, T026 and T055 updated. |

## 1. Summary

Nine creation forms (F1-F9) leave the page and open in one shared modal, built on the Radix Dialog already in `packages/ui`: `FormDialog` (shell, header, scrolling body, fixed footer, bottom sheet under 640 px), `useFormDialog` (open/close/dirty/busy and focus return), a nested discard confirmation (`ConfirmDialog` with configurable labels), and a shared submit hook that closes the dialog on success, raises the success toast after the close, and keeps failures inline. `CreateSection`, `useCreateSection`, "Ocultar" and the inline `RotateSection` disappear. Approve/Reject with reason stays in the detail panel (D-2, FR-028).

Delivery: **33 tasks in 8 phases** (`tasks.md`). Phase 1 is the `packages/ui` primitives; phase 2 the shared pieces in `apps/web/src/shared` (including the Back/Forward guard, D-10); phase 3 migrates one form per task (each task also amends the unit and e2e tests that touched that form, so every commit stays green); phase 4 deletes the old code; phase 5 adds the new e2e/axe matrix; phase 6 is the visual baselines and **needs Javier**; phase 7 is the final verify and a draft PR.

No new dependency, no backend change, no route change (the modal is not in the URL). The Back/Forward and reload guard (D-10) uses TanStack Router's `useBlocker`, already installed (`@tanstack/react-router` 1.170.46, verified read-only in `node_modules`).

## 2. Inputs

Read: spec.md, inventario.md, 4 mockups (2 viewed); the 021 plan/tasks (conventions); `AGENTS.md`, `apps/web/AGENTS.md`, `.specify/memory/` (constitution: Frontend Stack, No Screenshots, No Ad Hoc Screenshots; stack.md; language-policy.md); `packages/ui/src/components/{dialog,button,toast}.tsx`; every file in `apps/web/src/shared` touched by the forms; the 9 forms, the 6 pages that host them, their hooks and API files; `index.css`; `scripts/check-design-policy.mjs`, `check-visual-policy.mjs`, `check-i18n.mjs`, `check-component-tests.mjs`, `check-spec-traceability.mjs`, `with-env-local.sh`, `verify-e2e.sh`; every unit and e2e test that mentions a creation section (list in `8); the visual specs, `fidelity-map.json` and `dependency-scope.spec.ts`; specs 019/020/021 lines that carry the old decision; Radix Dialog 1.3.1 and focus-scope in `node_modules` (to verify two behaviours, see `3). **Never opened**: `.env*`, `deploy/staging.env`, `.agentlab/`.

Repo state: `.git/HEAD` is `ref: refs/heads/master` and `refs/heads/master` is `40c9f3f673724ef8bf4d6b02265c35a405e0a763`. No file under `apps`, `packages`, `specs`, `scripts` or `.specify` is newer than the master ref (mtime check), so the working tree most likely equals master. `git status` was **not** run (read-only rule), so uncommitted edits cannot be ruled out; T001 checks.

## 3. The spec versus the code at 40c9f3f

| Spec says | Code at 40c9f3f | Consequence |
| --- | --- | --- |
| "Pruebas afectadas" lists 8 test files. | More tests encode the section or the failure toast: `e2e/toast.spec.ts` (5 tests open the client form and expect a danger toast from it), `e2e/depth-a11y.spec.ts:94-105`, `e2e/visual/depth.spec.ts` (the `toast-light` baseline drives the client form), `e2e/mcp-tools.spec.ts:77`, unit `clients-page.test.tsx`, `vault-page.test.tsx` (+ rotation test), `integrations-page.test.tsx:66-80`, `use-create-submit.test.tsx`, `create-submit.test.tsx`, `form-actions.test.tsx`, `confirm-action.test.tsx`, `overlays.test.tsx`. | The task list covers all of them (`8). They are amended in place, never skipped. |
| DV-4: with the modal open a failure shows only inline (FR-013). | `useCreateSubmit` (clients), `createSubmit` (integrations) and 4 inline handlers call `useFailureToast`. 021 AC-16 tests assert that toast. | Forms stop raising the failure toast. The 021 toast tests keep their intent by raising the danger toast from a non-modal action (revoke secret 500, or sync server). `useFailureToast` stays for those actions. |
| FR-014: "`useAfterClose`" emits the toast after the close. | Radix focus-scope returns focus in a `setTimeout` (verified in `react-focus-scope/dist/index.mjs:109`). `toast.spec.ts` and the `toast-light` visual test run with a **paused fake clock**, so anything timer-based never fires. | The toast is flushed from an `useEffect` that watches `isOpen` turning false, not from `onCloseAutoFocus`. Fallback in R3. |
| FR-009: fallback focus "`use-row-focus-return`", then the view's trigger, then the `<h1>`. | `use-row-focus-return` remembers the **MasterDetail** selected row (`aria-current`), not a menu row. `h1` has no `tabindex`. | The row case is already solved: `RowActions` hands its "Acciones" button to `onSelect(trigger)` when `shouldMoveFocus` is set. Fallback chain implemented in `useFormDialog.returnFocus`: trigger if connected → `[data-form-dialog-fallback]` → `h1` (given `tabindex="-1"` at focus time). |
| FR-006: footer inside the `<form>` or with `form=` (plan decides). | Every form is `<form className="form-stack">` with `FormActions` as its last child. | Decision: the footer stays **inside** the form. `ModalForm` = `<form noValidate>` as a flex column; the fields go in `FormBody` (the scroller, carries `form-stack`); `FormActions` is the footer. No `form=` attribute. |
| FR-005: fields use `form-stack` with `max-width: none`. | `form-stack` is an `@utility` with `max-width: 36rem` and direct-child selectors (`& > label`, `& > [role="alert"]`). | `FormBody` must be the element that is `form-stack` and its children must stay direct children (fragments are fine). A CSS rule scoped to `.form-dialog-body` cancels the max width; checked by computed style in T050. |
| FR-012: button `aria-disabled="true"`, still focusable. | `Button` only styles `disabled:`. RHF `handleSubmit` does not block a second call; a `type="submit"` with `aria-disabled` still submits on click and Enter. | T011 adds `aria-disabled:opacity-50` to `buttonVariants`; T024/T025 add the guard (`inFlight` ref, `preventDefault` on click) so one submit sends one request. |
| FR-018: `aria-modal="true"` explicit. | Verified: `@radix-ui/react-dialog@1.3.1` never sets it (`dist/index.mjs` has `hideOthers`, no `aria-modal`). | `FormDialog` and `ConfirmDialog` pass `aria-modal="true"` to `DialogContent`. |
| FR-018: `aria-describedby={undefined}` when no description. | Radix warns without a description or an explicit `undefined`. | `FormDialog` passes `aria-describedby={description === undefined ? undefined : …}` (let Radix wire the id when `DialogDescription` is present). |
| FR-023: `secretRotateSchema` from `@agentlab/contracts/vault`. | Exported (`packages/contracts/src/vault/index.ts:64`). The current form reads the `input` directly and also raises a failure toast. | `RotateSecretForm` uses RHF + zod like the other eight (`mas/no-manual-form-errors`). `vault.rotateFailed` becomes an orphan key (`check-i18n` fails on orphans): removed, the inline message uses `problemKey` (FR-013). Q4. |
| FR-029 removes `CreatedAnnouncer`. | `useAnnounceCreated` (from `use-create-section.ts`) is also imported by `use-create-submit.ts`, `rule-form`, `connection-form`, `repository-form`, `secret-form`, `proposal-form`, `knowledge-server-form`. | Each form task replaces it; T040 deletes the file once nothing imports it. |
| FR-030 keys. | `check-i18n` fails on keys no `t("literal")`/`i18nKey:` references. `createSection.hide/cancel` and `vault.rotateFailed` are used today. | Each task adds the keys it uses and the task that removes the last user removes the key. The `toast.created.*` map moves from `create-section.tsx` into `form-dialog.tsx` keeping the `i18nKey: "…"` literals. |
| FR-003/004: close button 32×32, applies to every dialog. | `DialogContent` is also used by `ConfirmDialog` (3 uses) and the mobile menu (`sidebar.tsx:45`, overrides with `className`). `overlays.test.tsx` asserts classes of the default content. | Variant prop `size` ("default" keeps today's classes). Only the close button changes for "default" (DV-5). |
| AC-22 and FR-031. | AC-22 is a visual-suite statement, not a unit test. `check-spec-traceability --spec specs/022` needs a test that cites it. | T060 adds a cite in the visual specs (`022 AC-22`) and in the fidelity-map list test. |
| The spec's mockups are a browser approximation. | The visual config runs `reducedMotion: "reduce"` and 1280×800 by default. | Baseline tests set their own viewports (1440×900, 1280×720, 375×812) and capture the end state; they say nothing about the animation. |
| ToastViewport is hidden under the overlay (DV-4 rationale). | `ToastViewport` is `z-[100]`, above `z-50`. | Visually it would be on top; the real problem is that the page behind is `aria-hidden`. DV-4 stands; no code consequence. |

## 4. Constitution and stack validation

| Check | Verdict |
| --- | --- |
| Stack `nestjs-react` web only; no backend, contract, Prisma, CASL, route change. | Pass. `git diff --name-only origin/master...HEAD -- apps/api packages/contracts apps/web/src/routeTree.gen.ts` must print nothing (T070). |
| `packages/ui` holds generic primitives; no app imports; "MUST NOT reimplement shadcn primitives by hand". | Pass: `DialogContent` gets a variant; `FormDialog` composes it in `apps/web/src/shared`. |
| Approved libraries. | Pass: none added. Radix Dialog, react-hook-form, zod, i18next already present. |
| No ad hoc screenshots by agents; baselines only under `e2e/visual` with `fidelity-map.json`. | Pass. Only the opted-in visual specs exist; PNGs for new screens are produced once, uncommitted, and shown to Javier (T061). |
| `no-magic-numbers`, 300-line files, functions ≤ 60 lines, ≤ 3 parameters, complexity ≤ 10, `no-literal-copy`, `no-literal-color`. | Called out per task. Pixel sizes live in Tailwind classes or `index.css`; scroll thresholds and the 80 px scroll padding in named constants / CSS. |
| `check-component-tests`: a `.tsx` with ≥ 3 branches needs a sibling `.test.tsx`. | Each new component file has its test (`form-dialog.tsx`, `form-body.tsx`, `form-actions.tsx`, `form-dialog-trigger.tsx` if branching). |
| `check-design-policy` `layout-scale` (apps/web/src `.tsx` only: spacing steps 0,1,2,3,4,6,8,12; no arbitrary spacing; text sizes). | Arbitrary lengths (`max-w-[480px]`, `max-h-[calc(100dvh-64px)]`, `pb-[env(safe-area-inset-bottom)]`) live in `packages/ui` (not scanned by `layout-scale`) or in `index.css` utilities. Header padding-right uses `pr-12`. |
| `accent-scope`, `shadow-allowlist`, `backdrop`, `blur`, `gradient`, `glow`. | Pass by construction: `shadow-dialog` token, `bg-overlay` without blur, no brand classes outside button/sidebar. |
| Security. | The secret value is `type="password"` and never stays in the DOM after close (unmount on close; `form.reset` before the close). `autoComplete="off"` kept as the spec says (Q7). No storage, no URL state. |

## 5. Architecture

### 5.1 `packages/ui`

**`dialog.tsx` — `DialogContent` gets `size?: "default" | "sm" | "md"`.** "default" keeps every class of today (ConfirmDialog, mobile menu, `overlays.test.tsx` expectations). "sm"/"md" apply the form layout:

| Concern | Classes on `DialogPrimitive.Content` for sm/md |
| --- | --- |
| Position/size (≥ 640 px) | `fixed left-1/2 top-1/2 z-50 flex w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 flex-col gap-0 overflow-hidden p-0` + `max-w-[480px]` (sm) or `max-w-[560px]` (md) + `max-h-[calc(100dvh-64px)]` |
| Surface | `rounded-lg bg-popover text-popover-foreground shadow-dialog` (no border; forced-colors border already comes from 021) |
| Sheet (< 640 px) | `max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:left-0 max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-h-[calc(100dvh-16px)] max-sm:rounded-t-lg max-sm:rounded-b-none` |
| Motion | open: `data-[state=open]:animate-in fade-in-0 zoom-in-[0.98] duration-150` (no `slide-in-from-*`); closed: `animate-out fade-out-0 duration-100`; sheet: `max-sm:zoom-in-100 max-sm:slide-in-from-bottom-2`; `motion-reduce:animate-none` (so Presence unmounts at once and AC-15 sees no animated transform) |
| Close button (all sizes) | `size-8 rounded-md` hover/focus classes as today, `absolute right-4 top-3` for sm/md (centered on the 56 px header), `top-4` for "default"; icon `X` 16 px; `closeLabel` prop stays |

The close button stays **last in DOM order** (after the children), which gives the tab loop the spec wants: last control → close → first field, and Shift+Tab from the first field → close (AC-04). Verify in jsdom and in the browser: with `translate` utilities Tailwind 4 writes the `translate` property, which composes with the `animate-in` keyframes (`transform`); check there is no jump (R9).

**`button.tsx`**: add `aria-disabled:opacity-50` (not `pointer-events-none`: the button stays focusable and the guard is in the handlers).

### 5.2 Shared pieces in `apps/web/src/shared`

| File | Role |
| --- | --- |
| `hooks/use-form-dialog.ts` (new) | `useFormDialog(id)` → `FormDialogState`; `FormDialogContext` (provided by `FormDialog`: `requestClose`, `saved(entity)`, `setDirty`, `setBusy`, `isBusy`), default value = no-ops so a form renders standalone in unit tests exactly as today; `useFormDialogBinding(form)` (called by each form: mirrors `formState.isDirty` and `isSubmitting` into the dialog through effects). |
| `components/form-dialog.tsx` (new) | `FormDialog`: `Dialog` (controlled) + `DialogContent size` + header (`DialogTitle` as `h2`, optional `DialogDescription`) + children + the nested discard `ConfirmDialog`. Owns: Esc/overlay/X routing to `requestClose`, initial focus, focus return, after-close flush, `aria-modal`, `entity` → toast key map. |
| `components/form-dialog-trigger.tsx` (new) | `FormDialogTrigger` replaces `CreateTrigger`: `Button` with `aria-haspopup="dialog"`, no `aria-expanded/controls`, optional `data-form-dialog-fallback` (`isFallback`). |
| `components/form-body.tsx` (new) | `ModalForm` (flex-column `<form noValidate>`, passes `aria-label`/`onSubmit`) and `FormBody` (`form-stack form-dialog-body`, `overflow-y-auto min-h-0 flex-1 px-6 pt-2 pb-6`, `aria-busy`, scroll-edge tracking). |
| `components/form-actions.tsx` (rewritten) | `FormActions` = the footer (`bg-muted px-6 py-4`, Cancelar left / primary right, 8 px, 36 px) and `SubmitButton` (reads busy from context; `aria-disabled`, "Guardando…" or a per-form pending label). Outside a dialog it renders what it renders today minus the old section context (Cancelar only when `onCancel` is passed). |
| `hooks/use-modal-submit.ts` (new) | `useModalSubmit(form, save, options?)` replaces `useCreateSubmit` and `createSubmit` and the 4 inline handlers. |
| `components/confirm-action.tsx` | Adds `cancelLabel?`, `pendingLabel?` (defaults keep `confirm.cancel`/`confirm.pending`); the `DialogContent` close label follows `cancelLabel`; `aria-modal`. |
| `index.css` | `@utility form-dialog-body` (max-width none, `scroll-padding-bottom: 80px`, `overscroll-behavior: contain`), `@utility form-dialog-footer` (safe-area bottom padding under 640 px, wrap-reverse buttons), no new colour. |

**`FormDialogState`** (`useFormDialog`): `id`, `isOpen`, `isDirty`, `isBusy`, `isDiscardOpen`, `open(trigger)`, `requestClose()`, `close()`, `setDirty`, `setBusy`, `keepEditing()` (closes the confirmation only), `returnFocus()`, `afterClose` (the existing `useAfterClose`). The spec's `{ id, isOpen, open, requestClose, close, isDirty, setDirty }` is a subset. Dirty and busy are kept in refs as well as state so handlers called from Radix events never read a stale value.

**`requestClose()`**: busy → nothing; dirty → open the discard confirmation; otherwise → `close()`. **`close()`** never asks: sets `isOpen=false` (the form unmounts, values gone). Cancelar, Escape, overlay pointer-down, the X and (D-10) a browser Back/Forward/Go while the modal is dirty all call `requestClose` (Radix `onOpenChange(false)` is the single entry; `onEscapeKeyDown`/`onPointerDownOutside` are only used to ignore the event while busy).

**Nested confirmation.** `<ConfirmDialog>` is rendered **inside** `DialogContent` (React tree nesting; the portal puts the DOM at body level). Radix layers it above: Escape on the confirmation closes only the confirmation, a pointer-down on its overlay is not "outside" for the lower layer. Initial focus is `Seguir editando` (the existing `cancelRef` logic); its close handler restores focus to the control that had it (existing `openerRef`). `Descartar` calls `close()` (the confirmation unmounts with its parent). Test on both paths that focus ends on the trigger (`Descartar`) or on the previous field (`Seguir editando`).

**Initial focus** (`onOpenAutoFocus` → `preventDefault`): first `[data-autofocus]`, else the first enabled `input, select, textarea` that is not `type="hidden"`, else the content. Never the close button. F2 sets `data-autofocus` on Identificador when a customer is preselected.

**Focus return** (`onCloseAutoFocus` → `preventDefault` → `returnFocus()`): saved trigger if still `isConnected`; else `[data-form-dialog-fallback]`; else `h1` with `tabindex="-1"` set at that moment. Row-menu forms (F2, F5) receive the "Acciones" button as trigger because `RowActions` calls `onSelect(trigger)` after the menu closed when the action has `shouldMoveFocus: true` (F5 gets that flag in T034). The empty-state CTA of the vault disappears on a successful save because `useCreateSecret`'s `onSuccess` returns the invalidate promise, so `mutateAsync` resolves **after** the refetch: the trigger is gone at close time and the header trigger (`isFallback`) receives focus (AC-05). Default Radix behaviour (focus `Dialog.Trigger`) is not used: no `DialogTrigger` exists.

**Dirty tracking.** `useFormDialogBinding(form)`: `useFormState({ control }).isDirty` → `setDirty` in an effect, `isSubmitting` → `setBusy`. Defaults are the form's `defaultValues`, so a preselected customer is not dirty. R8 of the spec (false dirty with `setValueAs`) was checked in code: `allowedHost`, `toolName` map "" to `undefined` and their defaults are absent (undefined); `forbiddenPaths` maps "" to `[]` and its default is `[]`; RHF deep-compares, so open-and-close is clean and type-then-erase is clean. Each form task still adds the two checks ("open, close, no confirmation"; "type, erase, close, no confirmation") because RHF only recomputes `isDirty` on change.

**Submit lifecycle** (`useModalSubmit`, 3 params max: `form`, `save`, `{ defaults?, failureKey?, onSaved? }`):
1. If `inFlight` is set, return (guards a second click or Enter); otherwise set it.
2. `form.handleSubmit` → `await save(values)`.
3. Success: `form.reset(defaults)` (clears the secret before unmount) → `saved(entity)` from the context = arm the toast in `afterClose` + `close()` → `options.onSaved?.(result)` (F8: `onCreated(id)` navigates the detail open).
4. Failure: `form.setError("root", { message: failureKey?(error) ?? problemKey(error) })`; **no** `useFailureToast`; the `<p role="alert">` already rendered at the end of every form body shows it (F9 keeps its `failureKey`, F5 gets one).
5. Always clear `inFlight`. The submit button's `onClick` calls `preventDefault` while busy. `SubmitButton` shows `formDialog.saving` or the form's pending label (F9: `knowledgeMcp.probing`).

**Back/Forward and reload guard (D-10; Javier 2026-12-16 16:50 and 16:56).** `FormDialog` calls `useHistoryGuard(dialog)` (new, `shared/hooks/use-history-guard.ts`), a thin wrapper on `useBlocker({ shouldBlockFn, withResolver: true, enableBeforeUnload, disabled: !dialog.isOpen })` from `@tanstack/react-router` (no new dependency). Facts read in the installed sources (react-router 1.170.46 `useBlocker.js`, history 1.162.5 `index.js`):
- A real browser Back/Forward goes through the history's `popstate` handler, which runs the blockers with `action` "BACK", "FORWARD" or "GO" (a jump of more than one entry, e.g. the long-press history menu). The handler **awaits** the blocker; only after it resolves does it either restore the entry (`window.history.go(-delta)`, on "block") or commit the move. With `withResolver` the await lasts until `proceed()` or `reset()`; meanwhile the address bar already shows the target URL.
- `useBlocker` keeps **one** resolver in state: a newer blocked move replaces it (`setResolver`). The older handler stays awaiting a promise nobody resolves; all its side effects come after the await, so it never runs (inert, tiny leak until reload).
- `createMemoryHistory` (unit tests) only consults blockers for PUSH/REPLACE, so **Back/Forward blocking cannot be proved in Vitest**; it is proved in Playwright (T055). Unit tests cover the pure functions and the resolver wiring with a mocked `useBlocker`.
- `enableBeforeUnload` is `boolean | (() => boolean)` (default `true`). The `beforeunload` handler ignores `shouldBlockFn` and only calls this function, synchronously, at unload time; true → `preventDefault()` + `returnValue = ""` → the browser's native prompt (browser text, not our es-CL copy; browsers show it only after a user interaction on the page, which a dirty form implies).
- `shouldBlockFn` and `enableBeforeUnload` are effect dependencies of `useBlocker`: both must be **stable** callbacks that read refs (open, dirty, busy, pending move), or the blocker re-registers on every render.

Rules:
1. **Which moves block.** `shouldBlockFn({ action })` is true only when `action` is BACK, FORWARD or GO **and** the dialog is open **and** (dirty or busy). PUSH/REPLACE never block (F8's `onCreated` → `setFilters`; in-app links are inert while the modal is open). A clean, idle modal lets the move proceed; if the move stays on the same page (only `?proposalId` changes on `/mcp-factory`) an effect on the router location closes the dialog.
2. **Dirty, not saving → ask.** Open the same discard confirmation with source "history". "Seguir editando" or Escape → `reset()`, focus back where it was. "Descartar" → `proceed()` then `close()`. If the confirmation is already open (from Escape/X/Cancelar), reuse it and switch its source to "history"; another Back while it is open just replaces the resolver, and the buttons act on the latest one.
3. **Saving → wait (Q10).** No prompt. The dialog records the resolver as the pending move (ref) and keeps "Guardando…". When the submit settles:
   - **Success**, in this order: (a) `form.reset(defaults)`; (b) raise the success toast **now** through `useToast` (not armed in `afterClose`: the page may unmount with the navigation, and the flush effect would not run; the toast provider is global, so the toast survives); (c) **skip** `options.onSaved` (F8's `?proposalId` PUSH would stack an entry on top of the pending move; the user's Back/Forward wins; the new proposal is still in the list); (d) `proceed()`; (e) `close()`. Focus return is skipped unless the move stays on the same page (then the normal chain runs).
   - **Failure**: `setError("root")` as usual (inline only, DV-4), then `reset()` (the entry is restored), the dialog stays open with the values and the error; nothing navigates.
   - **Another Back/Forward while waiting**: the new resolver replaces the pending one (fact above); the settle step always uses the latest. Net result: success lands where the user last pointed; failure restores the original entry (the latest `reset()` undoes the full delta).
   - Escape, overlay, X and Cancelar stay blocked while saving (FR-012), unchanged.
4. **Reload, tab close, typed URL (Q9).** `enableBeforeUnload = () => isOpen && (isDirty || isBusy)`. Busy counts (conservative: the result is not settled yet). Clean and idle → no prompt. `beforeunload` cannot tell a reload from closing the tab or typing a URL, so all three prompt.
5. **401** replaces the console with the login page (`session-gate.tsx`, no navigation): no blocker and no `beforeunload` run; unchanged spec edge case.

**Toast after close.** `FormDialog` runs `useEffect(() => { if (!dialog.isOpen) dialog.afterClose.flush(); }, [dialog.isOpen])`. The armed action raises `toast.success(t(CREATED[entity].i18nKey))` (F5: `toast.rotated`). Effects, not timers, so `toast.spec.ts` and `toast-light` (paused clock) see the toast without advancing time. Radix removes `aria-hidden` from the page when the content unmounts (after the 100 ms exit); the toast's live region renders after that frame; AC-11 asserts the end state. Fallback if axe or the AT check shows the announcement is lost: flush from `onCloseAutoFocus` and add `page.clock.runFor` to the paused-clock tests (R3).

**Ctrl/Cmd+Enter** (F8 only, AC-08): `onKeyDown` on the `Textarea` (not on the form: `jsx-a11y` forbids handlers on non-interactive elements): `(event.ctrlKey || event.metaKey) && event.key === "Enter"` → `event.preventDefault(); void onSubmit()`. Enter in a text input submits through the native form behaviour; Enter in a `select` does not.

### 5.3 Scroll, sheet and footer

- `FormBody` is the scroller. A small hook (`useScrollEdges`, in `form-body.tsx` or its own file) sets `data-scroll-top` / `data-scroll-bottom` on the dialog content (through a context callback) from `scrollTop`, `scrollHeight`, `clientHeight` on scroll and on resize; it checks `typeof ResizeObserver` so jsdom does not crash. The header's bottom edge and the footer's top edge are `1px border-border` shown only when the matching attribute is true (the only borders allowed, FR-005); no layout shift (the 1 px is a transparent border the rest of the time).
- RHF focuses the first invalid field (`shouldFocusError` default); `scroll-padding-bottom: 80px` keeps it above the footer (R4 of the spec).
- Sheet: the positioning classes are in `DialogContent` (`5.1`). Footer under 640 px: `flex flex-wrap-reverse gap-2` with each button `flex-auto min-w-max` — one row when both labels fit, otherwise two rows with the primary on top and Cancelar below, both full width (FR-017, no JS). Bottom padding `calc(16px + env(safe-area-inset-bottom))` comes from the `form-dialog-footer` utility in `index.css` (an arbitrary value in a `.tsx` under `apps/web/src` would trip `layout-scale`).
- Header: `px-6 pt-4 pb-4 pr-12` (title clear of the 32 px close), title `text-base font-semibold leading-6 tracking-title`.

### 5.4 Preselection, routes and URL

- **D-5 by props, not URL.** `clients-page.tsx` keeps `const [productCustomerId, setProductCustomerId] = useState("")`; the row action calls `openProduct(trigger, customer.id)` = `setProductCustomerId(id)` then `dialog.open(trigger)`; `ProductForm` takes `defaultCustomerId` and puts it in `defaultValues`. The value stays after close so the title/select do not flicker during the exit animation. `openProduct` must stay referentially stable (`useCallback`): the row columns memoize on it and a new function remounts the row buttons and loses the focus the dialog hands back (comment in `clients-page.tsx`).
- Same pattern for F5: the page keeps `rotating` (the secret) and does not clear it on close.
- **No URL state.** Nothing is added to the router; `?proposalId` keeps working. F8 success calls the existing `onCreated` → `setFilters({ …, proposalId })` after the close.
- **Unsaved changes on browser Back/Forward: ask first** (Javier, 2026-12-16 16:50: "el punto dos me gustaria que si lo pregunte"). If the modal is dirty, Back or Forward shows the same discard confirmation ("¿Descartar los cambios?") before leaving. If the modal is clean, navigation proceeds. A 401 still follows the spec edge case "Pérdida de sesión": the modal unmounts and values are not kept. The modal itself is still not stored in the URL. Mechanics, the GO action, reload (native prompt, Q9), waiting while saving (Q10) and the same-page case: §5.2 "Back/Forward and reload guard"; tasks T026 and T055.
- **Permissions**: the `Can` wrappers stay around both trigger and `FormDialog`; no URL opens a modal.

### 5.5 The nine forms

| Form | Page / trigger(s) | Dialog id, size | `entity` → toast | Notes |
| --- | --- | --- | --- | --- |
| F1 `CustomerForm` | `clients-page` header primary | `customer`, sm | `customer` | First slice; amends `toast.spec`, `depth-a11y`, `visual/depth` (they drive this form). |
| F2 `ProductForm` | row menu "Nuevo producto" (`shouldMoveFocus` already set) | `product`, sm | `product` | `defaultCustomerId`; `data-autofocus` on Identificador; focus back to the row's "Acciones" button. |
| F3 `RepositoryForm` | `PageSection` button (outline) | `repository`, md | `repository` | 7 fields scroll inside; dependent product select unchanged. |
| F4 `SecretForm` | header primary + empty-state CTA (same instance) | `secret`, sm | `secret` | CTA vanishes on save → fallback focus; no value in DOM after close. |
| F5 `RotateSecretForm` (new file) | row menu "Rotar" (add `shouldMoveFocus: true`) | `rotate-secret`, sm | `rotated` (`toast.rotated`) | Title `t("vault.rotateTitle", { name })`; RHF + `secretRotateSchema`; extracted out of `vault-page.tsx` (208 lines). |
| F6 `ConnectionForm` | header primary | `jira-connection`, sm | `connection` | Secret selects depend on the customer (unchanged). |
| F7 `RuleForm` | `PageSection` button (outline) | `routing-rule`, md | `rule` | Submit label `integrations.jira.addRule` is long: wraps on mobile. |
| F8 `ProposalForm` | header primary | `proposal`, md | `proposal` | Ctrl/Cmd+Enter; conditional tool-name field; `onCreated` after close. |
| F9 `KnowledgeServerForm` | `PageSection` button (outline) | `knowledge-server`, sm | `knowledgeServer` | Dialog state moves into `KnowledgeServersPanel` (prop `section` disappears, `mcp-tools-page.tsx` stops creating it); pending label `knowledgeMcp.probing`; `failureKey` kept. |

## 6. Files per FR

| FR | Files |
| --- | --- |
| FR-001 | `shared/components/form-dialog.tsx`, `form-body.tsx` |
| FR-002 | `shared/hooks/use-form-dialog.ts` |
| FR-003, FR-004, FR-007, FR-008 | `packages/ui/src/components/dialog.tsx`, `shared/components/form-dialog.tsx` |
| FR-005 | `form-body.tsx`, `index.css` |
| FR-006 | `form-actions.tsx`, `index.css` |
| FR-009 | `use-form-dialog.ts`, `form-dialog.tsx`, `row-actions.tsx` (no change; F5 uses its flag) |
| FR-010 | `form-dialog.tsx`, `confirm-action.tsx`, `use-form-dialog.ts` |
| FR-011, FR-012, FR-013, FR-014 | `use-modal-submit.ts`, `form-actions.tsx`, `packages/ui/src/components/button.tsx`, `proposal-form.tsx` (Ctrl+Enter) |
| FR-015 | `form-dialog-trigger.tsx`, the six pages |
| FR-016 | `vault-page.tsx` |
| FR-017 | `dialog.tsx`, `index.css` (`form-dialog-footer`) |
| FR-018 | `dialog.tsx`, `form-dialog.tsx`, `confirm-action.tsx` |
| FR-019..FR-027 | the nine forms and their pages (`5.5`), `locales/es-CL.json` only for `formDialog.*` |
| FR-028 | no code; T054 proves it |
| FR-029 | delete `create-section.tsx`, `use-create-section.ts`, `create-section.test.tsx`; remove `createSection.*` and `vault.rotateFailed` keys; remove `RotateSection` and `useCreateSubmit`/`createSubmit` |
| FR-030 | `locales/es-CL.json` (7 keys: `formDialog.close`, `saving`, `cancel`, `discard.title`, `discard.description`, `discard.keep`, `discard.confirm`) |
| D-10 (Q2 change) | `shared/hooks/use-history-guard.ts` (+ test), `form-dialog.tsx`, `use-form-dialog.ts` (confirmation source), `e2e/form-dialog-history.spec.ts` |
| FR-031 | new/amended tests (`8`), `web-hygiene`-style spec for AC-21 |

## 7. Implementation order

1. **Phase 0** (T001-T002): confirm base, branch, record size/test baselines; spec folder, decisions, traceability, "superseded" notes.
2. **Phase 1** (T010-T012): `DialogContent` variants and 32 px close, `Button` `aria-disabled`, `ConfirmDialog` labels. Default dialogs keep working.
3. **Phase 2** (T020-T026): state hook and trigger, dialog shell, discard flow, scroll/sheet CSS, footer, submit hook, Back/Forward guard (T026, after T022 and T025). Still no page uses them; unit tests only.
4. **Phase 3** (T030-T038): one form per task, simplest first, each with its page wiring and every unit/e2e test that touched it. During the phase both patterns coexist: `FormActions` keeps a transitional branch for `CreateSection`'s context until T040.
5. **Phase 4** (T040-T041): delete the old section code, keys and tests; add the AC-21 hygiene spec.
6. **Phase 5** (T050-T055): new e2e matrix (geometry, behaviour, lifecycle, axe, Back/Forward guard) and the decision-panel proof.
7. **Phase 6** (T060-T062): visual specs and map (no PNG), compare the 12 untouched baselines, generate the three new PNGs **uncommitted**, **stop for Javier**, then commit the approved ones.
8. **Phase 7** (T070): full verify, size, deps, scope audit, draft PR.

Critical path: T001 → T010 → T021 → T022 → T024 → T025 → T030 → T040 → T050 → T060 → T061 → T062 → T070. The nine forms after T030 are independent of each other (any order) except F4 → F5 (same page) and F8, which needs T025's Ctrl+Enter helper.

## 8. Tests that encode the old behaviour (amended in place, same test, older AC id kept in the name, new expectation, `022 AC-NN` added)

| Test | What changes | Task |
| --- | --- | --- |
| `src/shared/components/create-section.test.tsx` | Deleted with the component (FR-029); its still-valid assertions (first field focus, focus return to the trigger that opened it, Cancelar clears, success raises the entity toast) are re-written in `form-dialog.test.tsx` and keep "019 AC-08" in their names | T040 (moves land in T021/T022/T024) |
| `src/shared/components/form-actions.test.tsx` | footer, order, `Cancelar` → `requestClose`, `aria-disabled` | T024 |
| `src/shared/components/confirm-action.test.tsx` | + custom labels case | T012 |
| `src/shared/components/overlays.test.tsx` | default content unchanged; new sm/md case (`rounded-lg`, `shadow-dialog`, no `border`, close button 32) | T010 |
| `src/features/clients/hooks/use-create-submit.test.tsx` and `src/features/integrations/hooks/create-submit.test.tsx` | Move to `use-modal-submit.test.tsx`; the "danger toast" assertion becomes "no toast; inline `role=alert` only" (DV-4); keep 021 AC-16 in the name | T025 adds; T040 removes the old files |
| `src/features/clients/components/clients-page.test.tsx` | permission test queries `dialog` not `form` (still absent for viewers); new open/close cases | T030-T032 |
| `src/features/vault/components/vault-page.test.tsx` | `getElementById("create-secret")` and `scrollIntoView` stub go; "RAW not in container" checks `document.body` (the dialog is portalled); rotation test uses `dialog` role | T033, T034 |
| `src/features/integrations/components/integrations-page.test.tsx` (AC-02 019 AC-08 case) | two triggers are clicked one after the other: close the first dialog before the second | T035, T036 |
| `src/features/mcp-catalog/components/knowledge-servers.test.tsx` | `Panel` wrapper (`useCreateSection`) goes; panel owns its dialog | T038 |
| form unit tests (`secret-form`, `repository-form`, `rule-form`, `connection-form`, `proposal-form`, `knowledge-server-form`, `decision-panel`) | Render standalone and keep passing (default context = no-ops); touched only where they asserted the failure toast or `FormActions` Cancelar | T030-T038 |
| `e2e/patterns-forms.spec.ts` | the 7-entry loop (`#create-*`, `aria-expanded`, "Ocultar") becomes a dialog loop; per-form entries move between a "section" array and a "dialog" array as tasks land; Nuevo producto and secret tests rewritten | T030-T038 |
| `e2e/shell.spec.ts:58, 67-70`, `e2e/primitives.spec.ts:40` | `#create-*` targets become the open dialog's first field | T030, T033, T035, T037 |
| `e2e/mcp-factory.spec.ts:15-19`, `e2e/mcp-tools.spec.ts:77` | "formulario oculto / Ocultar" → dialog opens/closes; `@critical` tags kept | T037, T038 |
| `e2e/toast.spec.ts` (5 form tests) | re-open the dialog for every creation; the two danger-toast tests raise the toast from a failing non-modal action (revoke secret 500) | T030 |
| `e2e/depth-a11y.spec.ts:94-105` | same re-open pattern | T030 |
| `e2e/visual/depth.spec.ts` (`toast-light`) | the flow opens the dialog and submits; **baseline image untouched** (if it differs, stop, R5) | T030 |
| `e2e/visual/patterns.spec.ts` (`create-section-light`), `fidelity-map.json`, `src/dependency-scope.spec.ts:35` | test removed, three screens added to the map list; PNG handling in phase 6 | T060, T062 |

## 9. Baselines (D-8, "solo Javier aprueba")

- **Planned: no existing PNG is regenerated; actual: one was, with Javier's approval (2026-12-17 09:08, "regenerar toast-light").** The baselines other than `create-section-light` and `toast-light` pass unchanged (AC-22): T061 runs the visual compare and **stops** if any fails (report the screen; do not regenerate; most likely suspect `toast-light`: after the modal closes focus returns to the header button, which may show a focus ring where the old flow left focus on the submit button).
- New screens (tests written in T060, PNGs generated in T061 with `--update-snapshots=missing` so nothing existing is rewritten, left **uncommitted**):
  - `form-dialog-light`: `/clients`, light, 1440×900, "Nuevo cliente" open, first field focused.
  - `form-dialog-scroll-dark`: `/mcp-factory`, dark, 1280×720, "Nueva propuesta" open and the body scrolled to mid-height so both edges show.
  - `form-dialog-mobile-light`: `/mcp-factory`, light, 375×812, "Nueva propuesta" open (sheet).
- T061 gives Haru the three PNG paths for Javier's review; T062 commits them (plus `git rm` of `create-section-light-linux.png`) in one commit that quotes his approval; if he rejects one, its test stays red until fixed.

- **Result (2026-12-17)**: the three new PNGs live in `e2e/visual/form-dialog.spec.ts-snapshots/`; `toast-light-linux.png` (in `depth.spec.ts-snapshots/`) was regenerated; `create-section-light-linux.png` was removed. 15/15 visual.

## Justified deviations (review M2, B1, B2)

- **`0b6f340` toast Escape (`apps/web/src/shared/components/toast.tsx`, 10 lines + test)**: outside the planned file list. Once a form dialog closes the toast layer is the highest, and Radix Toast closed the top toast on an Escape from anywhere, which failed 021 AC-18 (`depth-a11y`) in `verify:e2e`. The toast now cancels an Escape whose target is outside it. Minimal, no visual or contract change.
- **`loader` icon (B1)**: the saving spinner is the 21st icon in `apps/web/src/icons` (021 approved 20); no new dependency.
- **B2 not done**: per-field `aria-invalid`/`aria-describedby` touches ~29 error sites in 9 forms and the login; follow-up.

## 10. Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | Focus fight between the row menu (`onCloseAutoFocus` of the dropdown) and the dialog. | Existing `shouldMoveFocus` path (menu closes, then `onSelect(trigger)`); F5 must get the flag; AC-05/AC-17 e2e with keyboard and mouse. |
| R2 | Nested dialog: Escape, overlay click, focus, `aria-hidden`. | Confirmation rendered inside the content; tests for the four close paths and Escape-in-confirmation (T022, T051). |
| R3 | Toast timing: Radix focus-return is a `setTimeout`; two e2e files and one visual test run with a paused fake clock. | Flush on an effect, not a timer; fallback described in `5.2. If AT loses the announcement, switch and add `runFor` in those tests. |
| R4 | DV-4 breaks 021 AC-16 tests (danger toast from a create form). | Amend to a non-modal failing action; `useFailureToast` stays for revoke/sync/scan. |
| R5 | An existing baseline shifts (`toast-light` focus ring on the header button; `mcp-tools-empty-light` if the closed trigger changes spacing). | Compare only; never regenerate; stop and report (T061). |
| R6 | `isDirty` false positives. | Analysis in `5.2`; two explicit tests per form. |
| R7 | Test migration is large (about 25 files) and e2e is slow. | One form per task, amend tests in the same commit, run only the touched specs with `--workers=1`; full suite once in T070. |
| R8 | `layout-scale` forbids arbitrary spacing in `apps/web/src/**/*.tsx`. | Arbitrary values in `packages/ui` and `index.css` utilities; `pr-12` for the title. |
| R9 | Sheet and animation composition (centering during `animate-in`, `dvh` on iOS, safe area). | Assert the final rectangle in e2e (AC-13) and the baseline; visual review by Javier. |
| R10 | Gates: `jscpd` clones across the nine forms, `sonarjs/cognitive-complexity` in `vault-page.tsx` and `clients-page.tsx`, `max-lines-per-function` in the pages. | `useModalSubmit` removes the clone; `RotateSecretForm` leaves `vault-page.tsx`; keep functions ≤ 60 lines. |
| R11 | Password managers and Chrome ignoring `autocomplete="off"` on password fields. | Kept as the spec says; manual check on Chrome and Firefox listed for Javier (Q7). |
| R12 | Another agent working in the same tree (014 was being implemented in the laptop's main working tree earlier today). | T001: if `git status` is not clean, do not start there; use a separate worktree. |
| R13 | iOS zoom at 14 px fields. | Out of scope (spec); visible in the sheet. |
| R15 | Back/Forward/reload guard (D-10): the address bar shows the target URL while a move is held (prompt or save); memory history in Vitest never blocks Back/Forward; unstable callbacks re-register the blocker; a superseded popstate handler stays awaiting forever; the success path and a held move could both navigate (F8); the toast could be lost if the page unmounts before the flush effect; the native prompt text and timing depend on the browser and need a prior user interaction; Playwright may not surface the reload `beforeunload` dialog the same way in every browser. | Documented and restored on `reset()`; proof in Playwright only (T055); stable ref-reading callbacks; latest-resolver rule; when a move is held the success path skips `onSaved` and raises the toast immediately, then `proceed()`, then `close()` (ordering tested in T026); T055 runs on Chromium with `page.reload()` and, if Playwright does not emit the dialog there, `page.close({ runBeforeUnload: true })`; manual Chrome and Firefox check by Javier at the close (T070). |
| R14 | Sidebar mobile menu shares `DialogContent`: the 32 px close changes its hit area. | "default" variant only changes the close button; `shell.spec.ts` and the sidebar unit test run in T010. |

## 11. Verification

### 11.1 Fixed AgentLab rules and where they are enforced

| Rule | How |
| --- | --- |
| Deterministic tests, mocks, no external APIs | Vitest with `stubApi`; Playwright with `mockApi`, `page.route` delays (800 ms response for AC-09), `page.clock` where timing matters. |
| Conventional Commits | One header per task in `tasks.md`; `check-commits` in verify. |
| No gate relaxed; no ESLint disable comments, no TypeScript ignore directives, no `.skip`, no `.only`; no baseline without approval | `check-gate-gaming`, `skips:check`; baselines only via T061/T062. |
| Never touch `.env*` | Not opened; `scripts/with-env-local.sh` is the only loader (Playwright e2e needs it for the API web server). |
| Sober Linear-like style | Tokens only; `check-design-policy`; computed-style asserts (`box-shadow` = `--shadow-dialog-value`, `backdrop-filter: none`). |
| Heavy verifies with nice/ionice, one at a time, logs in `~/.cache/agentlab-022/` | Commands below. |

### 11.2 Commands

```bash
mkdir -p ~/.cache/agentlab-022
# base check before T001 (022 starts only when this exits 0)
git rev-parse --short master   # expect 40c9f3f or later, with 021 merged: git log --merges --first-parent --oneline -5 master
# fast loop (any time)
pnpm lint:fast && pnpm typecheck   # typecheck runs routes:gen first; it must leave routeTree.gen.ts unchanged
pnpm --filter @agentlab/web exec vitest run src/shared src/features/clients src/features/vault src/features/integrations src/features/mcp-catalog src/features/mcp-factory
node scripts/check-design-policy.mjs --self-test && node scripts/check-design-policy.mjs
node scripts/check-colors.mjs && node scripts/check-i18n.mjs
node scripts/check-spec-traceability.mjs --spec specs/022-form-modals
# heavy, one at a time
nice -n 19 ionice -c 3 pnpm lint        2>&1 | tee ~/.cache/agentlab-022/lint.log
nice -n 19 ionice -c 3 pnpm build       2>&1 | tee ~/.cache/agentlab-022/build.log
node scripts/check-size-budget.mjs --require-bundle 2>&1 | tee ~/.cache/agentlab-022/size.log
node scripts/check-new-deps.mjs --base origin/master 2>&1 | tee ~/.cache/agentlab-022/deps.log      # must report nothing new
# e2e (loads .env.local itself; never read it)
nice -n 19 ionice -c 3 scripts/with-env-local.sh pnpm --filter @agentlab/web exec playwright test e2e/form-dialog.spec.ts --workers=1 2>&1 | tee ~/.cache/agentlab-022/e2e-dialog.log
nice -n 19 ionice -c 3 scripts/with-env-local.sh pnpm --filter @agentlab/web exec playwright test e2e/form-dialog-history.spec.ts --workers=1 2>&1 | tee ~/.cache/agentlab-022/e2e-history.log   # D-10
# visual: compare only (the 12 untouched screens must pass)
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts 2>&1 | tee ~/.cache/agentlab-022/visual.log
# visual: create ONLY the three new PNGs (never overwrites an existing one); leave them uncommitted
nice -n 19 ionice -c 3 pnpm --filter @agentlab/web exec playwright test --config playwright.visual.config.ts --update-snapshots=missing -g "form-dialog"
# final
nice -n 19 ionice -c 3 pnpm verify      2>&1 | tee ~/.cache/agentlab-022/verify.log
# scope audit: must print nothing
git diff --name-only origin/master...HEAD -- apps/api packages/contracts apps/web/src/routeTree.gen.ts
# AC-21: must print nothing
grep -rnE "CreateSection|useCreateSection|createSection\.hide|Ocultar" apps/web/src apps/web/e2e
# merge after approval (standing rule; not run by the Developer): never squash
# git switch master && git merge --no-ff 022-form-modals
```

### 11.3 Acceptance criteria to proof

Mapped task by task in `tasks.md` (coverage tables at the end). Measurable ones: AC-01/02/03/13 computed geometry (T050), AC-04..08 keyboard and focus (T051), AC-09..11 lifecycle with a delayed route (T052), AC-12 attributes (T050), AC-14 axe, 2 themes × 2 widths × 9 forms (T053), AC-15 reduced motion (T050), AC-16..19 per form (T030-T038, T052), AC-20 (T054), AC-21 grep spec (T041), AC-22 visual compare (T061). D-10 guard: T026 (unit, mocked blocker) and T055 (Playwright: dirty Back and Forward × keep editing and discard, clean Back/Forward, same-page search change, Back while saving × success and failure, 401, reload dirty and clean).

## 12. Open questions for Javier (defaults adopted unless he overrides)

| # | Question | Default adopted |
| --- | --- | --- |
| Q1 | `ConfirmDialog` keeps its 200 ms slide-from-top entry while the form modal uses 150 ms fade + scale (DV-5 leaves it that way). The discard confirmation therefore animates differently from the dialog under it. Align it too? | Keep as the spec says; revisit in a later spec. |
| Q2 | Browser Back/Forward (or a 401) with a dirty modal discards the values without asking. Add a router blocker (`useBlocker`) that asks first? | **Changed by Javier, 2026-12-16 16:50:** yes, Back/Forward asks before discarding when there are unsaved changes. A 401 is unchanged (spec edge case). |
| Q3 | `use-create-submit` (clients) and `createSubmit` (integrations) are two copies of the same code plus four inline copies. The plan replaces all six by one shared `useModalSubmit`. OK to include that refactor? | Yes (otherwise six copies of the same edit). |
| Q4 | Rotating a secret shows a fixed copy today ("No se pudo rotar el secreto. Intenta de nuevo."). FR-013 says use the shared problem mapping (409, 422, 5xx texts). The old key becomes an orphan and goes away. OK? | Yes, shared mapping. |
| Q5 | `form-dialog-light` at 1440×900 as the spec says (the old `create-section-light` was 1280×800). | 1440×900. |
| Q6 | F8 on screens under 1024 px: after a save the existing `useNarrowFocus` moves focus into the opened detail, so focus does not return to "Nueva propuesta" there. AC-05 is tested at ≥ 1280 px. OK? | Yes (better for the user; documented exception). |
| Q7 | `autoComplete="off"` on the secret value is ignored by Chrome for password fields. The spec keeps "off". Keep, and check by hand in Chrome and Firefox at the close? | Keep; manual check at the close. |
| Q8 | The 019/020/021 spec texts get "Superseded by 022 (DV-n)" notes (no AC id changes), as 021 did for 018-020. OK, or leave them untouched? | Notes added (T002). |
| Q9 | (D-10) Reload or closing the tab with a dirty modal: show the browser's native "leave site?" prompt too? | **Changed by Javier, 2026-12-16 16:56:** yes. `enableBeforeUnload = () => isOpen && (isDirty || isBusy)`: the native prompt appears only with the modal open and unsaved changes, or while saving. It also covers closing the tab and typing a URL (the browser cannot tell them apart). |
| Q10 | (D-10) Back/Forward while the modal is saving: ignore it until the save ends? | **Changed by Javier, 2026-12-16 16:56:** no. The move waits for the save: success → toast, then navigate (F8's `?proposalId` navigation is skipped); failure → stay, entry restored, inline error kept (failure branch confirmed by Javier 2026-12-16 18:04: "si dale, que quede en el modal"). |

## 13. Not verified

- No command was run: tests, lint, build, size, Playwright, axe. Everything above about runtime (focus order, nested Escape, the toast/aria-hidden timing, centering during `animate-in`, the 1280×720 heights, `isDirty` edge cases) is reasoning from the code and from Radix 1.3.1's source, to be proved by the tasks.
- `git status` and the HEAD commit were not read through git (rule: no git commands); HEAD and master were read from `.git/HEAD` and `.git/refs/heads/master` and the working tree was compared by file times.
- `rg` is not installed on the laptop; `grep` was used for the searches.
- The bundle-size headroom for the new files was not measured (no dependency is added; the code is small).
- I did not read `decision-panel.tsx` line by line; its behaviour is taken from the spec and the inventory (T054 proves AC-20).
- The mockups are the spec's browser approximation; nothing in them was checked against Radix's real animation or focus behaviour.
- D-10: the TanStack blocker behaviour (popstate → BACK/FORWARD/GO, `go(-delta)` restore, memory history ignoring Back/Forward, single resolver replaced by a newer block, `enableBeforeUnload` as a function read at unload time) was read in the installed sources, not run. Whether Playwright emits the `beforeunload` dialog on `page.reload()` in Chromium was not checked (fallback in T055). `session-gate.tsx` was only grepped (its comment says the login page replaces the console on 401).

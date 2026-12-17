# Tasks: Form Modals (spec 022)

**Spec**: `specs/022-form-modals/spec.md` | **Plan**: `specs/022-form-modals/plan.md` (copy of `022-plan/plan.md` made in T002) | **Branch**: `022-form-modals` from `master` at `40c9f3f`
**Audience**: the Desarrollador. T001..T070 are implemented on `022-form-modals` (marked `[x]`); only opening the PR (end of T070) is left.

## Decision log

| Date (UTC-3) | Source | Decision |
| --- | --- | --- |
| 2026-12-16 16:30 | Javier | Spec approved with the default decisions D-1..D-9 and DV-1..DV-5. |
| 2026-12-16 | Javier (D-8) | Baselines: the three new PNGs are approved by Javier by looking at them at the close. **T061 stops; T062 waits for his words.** Planned: no existing baseline regenerated (but see the 2026-12-17 09:08 row). |
| 2026-12-16 | Javier (D-9) | No new dependency. |
| 2026-12-16 16:50 | Javier (Q2 changed: "el punto dos me gustaria que si lo pregunte") | **D-10**: browser Back/Forward with unsaved changes asks with the same discard confirmation; a clean modal lets the navigation proceed; a 401 is unchanged (spec edge case, values not kept); the modal is still not in the URL. Tasks T026 and T055. |
| 2026-12-16 16:56 | Javier (Q9 and Q10 changed; Haru's reading) | **D-10 extended**: reload (also tab close / typed URL) with the modal open and unsaved changes, or while saving, shows the browser's native prompt; Back/Forward while saving waits for the save: success → toast, then navigate; failure → stay, inline error kept. Tasks T026 and T055 amended (see "Amended 16:56" in each). |
| 2026-12-17 09:08 | Javier | "Aprobar las 3 de los modales y regenerar toast-light": T062 commits the three PNGs, regenerates toast-light and removes create-section-light (c843fe6); visual 15/15. |
| 2026-12-16 | Javier (standing) | Merge is `git merge --no-ff`, never squash, and is not the Developer's job. |

## Working rules (all tasks)

1. Work on `022-form-modals` only; never touch `master` or `testing`. If `git status` shows changes you did not make, stop and use a separate worktree (T001).
2. Never open `.env*`, `deploy/staging.env` or `.agentlab/`. The local env loads only through `scripts/with-env-local.sh`.
3. One task = one commit (Conventional Commits, header given). Each commit leaves `pnpm lint:fast`, `pnpm typecheck` and the unit tests of the touched folders green. Tests are deterministic: mocks, `page.route`, `page.clock`; no external APIs.
4. No ESLint disable comments, no TypeScript ignore directives, no `.skip`, no `.only`; no baseline update unless T061/T062 say so. Tests cite their AC as `022 AC-NN`; an amended older test keeps its old id in the name ("019 AC-08 …") and adds the new one.
5. Style: sober, Linear-like; tokens only; no gradient, glow, glass or blur. Product copy is es-CL, verbatim from the spec; code, comments and test names in English.
6. Heavy runs (`pnpm lint`, `build`, Playwright, `verify`): `nice -n 19 ionice -c 3`, one at a time, log to `~/.cache/agentlab-022/<name>.log`.
7. Pixel numbers belong in Tailwind classes or `index.css` (not in TS literals: `no-magic-numbers`). Arbitrary spacing values stay out of `apps/web/src/**/*.tsx` (`layout-scale`): put them in `packages/ui` or `index.css`.
8. New i18n keys are added in the task that references them with a literal `t("…")` or `i18nKey: "…"` (`check-i18n` fails on orphans). A key is removed in the task that removes its last user.
9. Files ≤ 300 lines, functions ≤ 60 lines, ≤ 3 parameters, complexity ≤ 10. A `.tsx` with 3 or more branches gets its `.test.tsx` in the same commit.
10. Tests that need the API (`e2e` non-visual) run through `scripts/with-env-local.sh`. Run only the touched specs with `--workers=1` in each task; the full suites are in T070.

## Phase 0: Setup

- [x] **T001** Confirm the base and record baselines
  - **Tags**: setup, D-9 | **Depends on**: none | **Commit**: none (a notes file only, not committed)
  - **Files**: `~/.cache/agentlab-022/base.log`
  - **Steps**: `git status --short` must be empty (otherwise create a worktree: `git worktree add ../agent-lab-022 -b 022-form-modals master` and work there); `git rev-parse --short master` = `40c9f3f` or later with 021 merged; create `022-form-modals` from `master`; `pnpm install --frozen-lockfile` is not needed if `node_modules` is present; run `pnpm lint:fast`, `pnpm typecheck`, the unit tests of `apps/web` and `check-size-budget` and keep the outputs as the baseline; confirm `apps/web/package.json` pins `@tanstack/react-router` 1.170.46 or later and that `useBlocker` with `shouldBlockFn`/`withResolver`/`enableBeforeUnload` (boolean or function) is exported (D-10, no install); confirm the three scripts used later exist (`check-new-deps.mjs`, `check-size-budget.mjs`, `check-spec-traceability.mjs`).
  - **Done when**: base log written; all baseline commands green; branch exists.

- [x] **T002** Spec folder, traceability, "superseded" notes
  - **Tags**: setup, FR-029, FR-031, D-1, DV-1 | **Depends on**: T001 | **Commit**: `docs(022): add form-modals spec, plan and tasks; mark 019/020/021 notes`
  - **Files**: `specs/022-form-modals/{spec.md,inventario.md,plan.md,tasks.md,mockups/}` (copied from `022-spec` and `022-plan`; mockups only if the repo tracks mockups for earlier specs, as 021 did), `.specify/feature.json`, root `package.json` (`verify`: traceability gets `--spec specs/022-form-modals` next to 014-021), notes in `specs/019-*/{spec,plan,tasks}.md`, `specs/020-*/spec.md`, `specs/021-*/spec.md`.
  - **D-10**: append to the copied `spec.md` decision table a row "D-10 (Javier 2026-12-16 16:50 and 16:56): Back/Forward with unsaved changes asks; reload with unsaved changes or while saving shows the native prompt; Back/Forward while saving waits for the save (success → navigate, failure → stay with the error); 401 unchanged" so the spec and the plan agree (no new FR/AC ids).
  - **Notes** (text only; AC and FR ids unchanged; each note says "Superseded by 022 (D-1)" or "(DV-4)" and keeps the old text): 019 spec lines 5, 12, 76, 117, 125, 143 (FR-010), 168 (AC-08), 199, 229 (D-7); 019 plan line 8 and the "Creation section pattern" section; 019 tasks A5, A19, T040, T071; 020 spec B3 (line 332); 021 spec DV-4 (line 284) and the baseline row (line 308).
  - **Done when**: `node scripts/check-spec-traceability.mjs --spec specs/022-form-modals` runs and lists the 22 AC as not yet covered or covered only by the cites that already exist (it must not fail on the format); `pnpm lint:fast` green; the notes show in `git diff`.

## Phase 1: UI primitives (`packages/ui`)

- [x] **T010** DialogContent size variants, 32 px close, sheet, motion
  - **Tags**: FR-003, FR-004, FR-017, FR-018, DV-5, D-4, AC-03, AC-13, AC-15 | **Depends on**: T001 | **Commit**: `feat(ui): add form size variants and 32px close to DialogContent`
  - **Files**: `packages/ui/src/components/dialog.tsx`, `apps/web/src/shared/components/overlays.test.tsx`, `apps/web/src/shell/sidebar.test.tsx` (only if the close-button class is asserted)
  - **Do**: add `size?: "default" | "sm" | "md"` (plan `5.1`). "default" keeps today's classes; the close button for every size is `size-8` (16 px icon, `rounded-md`, same hover/focus classes; `top-3` for sm/md, `top-4` for default). sm/md: `max-w-[480px]`/`max-w-[560px]`, `max-h-[calc(100dvh-64px)]`, `p-0 gap-0 flex-col overflow-hidden`, `rounded-lg bg-popover shadow-dialog` (no border), `max-sm:` bottom-sheet classes (`max-h-[calc(100dvh-16px)]`, `rounded-t-lg rounded-b-none`), animation `fade-in-0 zoom-in-[0.98] duration-150` / out 100 ms, `motion-reduce:animate-none`; close button last in DOM. The overlay stays `bg-overlay`. `aria-modal="true"` is passed by the callers, not hard-coded.
  - **Done when**: `overlays.test.tsx` asserts (a) default content unchanged, (b) sm/md carry `rounded-lg`, `shadow-dialog`, no `border` and the sheet classes, (c) the close button has `size-8` and is the last child; the mobile-menu test still passes; AC-03/13/15 are cited in the test names that cover them at class level (the geometry proof is T050).

- [x] **T011** Button aria-disabled style
  - **Tags**: FR-012 | **Depends on**: T001 | **Commit**: `feat(ui): style aria-disabled buttons`
  - **Files**: `packages/ui/src/components/button.tsx`, `button.test.tsx` (create it if absent, or extend the existing test)
  - **Do**: add `aria-disabled:opacity-50` to the base `cva` (no `pointer-events-none`: the button stays focusable).
  - **Done when**: a test renders `<Button aria-disabled="true">`, focuses it, and expects the class and that it is still focusable; existing button tests unchanged.

- [x] **T012** ConfirmDialog labels
  - **Tags**: FR-010, FR-018, DV-3, DV-5 | **Depends on**: T010 | **Commit**: `feat(web): configurable labels on ConfirmDialog`
  - **Files**: `apps/web/src/shared/components/confirm-action.tsx`, `confirm-action.test.tsx`
  - **Do**: optional `cancelLabel` and `pendingLabel` (defaults `t("confirm.cancel")` / existing pending text); the content's `closeLabel` follows `cancelLabel`; pass `aria-modal="true"`. `role="alertdialog"`, initial focus on the cancel button and focus restore stay. The animation is not touched (Q1).
  - **Done when**: tests for default labels (unchanged), custom "Seguir editando"/"Descartar", initial focus on the cancel button, and Escape closes only it.

## Phase 2: Shared pieces (`apps/web/src/shared`)

- [x] **T020** useFormDialog, context, FormDialogTrigger
  - **Tags**: FR-002, FR-009, FR-015, AC-05, AC-12 | **Depends on**: T010 | **Commit**: `feat(web): add useFormDialog and FormDialogTrigger`
  - **Files**: `shared/hooks/use-form-dialog.ts`, `use-form-dialog.test.tsx`, `shared/components/form-dialog-trigger.tsx` (+ test), `shared/hooks/use-after-close.ts` (no change expected)
  - **Do**: state and context per plan `5.2` (`open(trigger)`, `requestClose`, `close`, `keepEditing`, `returnFocus` with the chain trigger → `[data-form-dialog-fallback]` → `h1` given `tabindex="-1"`, refs for dirty and busy, default no-op context, `useFormDialogBinding(form)`). `FormDialogTrigger`: `Button` with `aria-haspopup="dialog"`, no `aria-expanded`/`aria-controls`, `isFallback` → `data-form-dialog-fallback`.
  - **Done when**: hook tests with `renderHook`: closed→open→close; `requestClose` blocked while busy; dirty opens the discard state; clean closes; `returnFocus` for connected trigger, removed trigger with a fallback element, nothing but a `h1`; trigger test for the attributes (AC-12).

- [x] **T021** FormDialog shell
  - **Tags**: FR-001, FR-003, FR-007, FR-008, FR-014, FR-018, FR-030, AC-01, AC-03, AC-04, AC-05, AC-12 | **Depends on**: T012, T020 | **Commit**: `feat(web): add FormDialog shell`
  - **Files**: `shared/components/form-dialog.tsx`, `form-dialog.test.tsx`, `locales/es-CL.json` (`formDialog.close` "Cerrar")
  - **Do**: controlled `Dialog` + `DialogContent size`; header (`DialogTitle` `h2` and optional `DialogDescription`; `aria-describedby={undefined}` when none); `aria-modal="true"`; initial focus on `[data-autofocus]` or the first enabled field, never the close button; `onCloseAutoFocus` → `preventDefault()` + `returnFocus()`; the `entity` → `i18nKey` map (copy the literals from `create-section.tsx` so `check-i18n` still sees them) and the **effect** that flushes `afterClose` when `isOpen` turns false (plan `5.2`); provides the context; Escape, overlay and X call `requestClose` and are ignored while busy; the page behind is inert (Radix `hideOthers`, assert it).
  - **Done when**: tests: opens with the title as the accessible name and `aria-modal`; first-field focus (and `data-autofocus` wins); Tab and Shift+Tab loop through all controls including the close button (AC-04); focus returns to the trigger, or to the fallback when the trigger is removed (AC-05); entity toast fires once after the close and not before; the old "019 AC-08" assertions of `create-section.test.tsx` that remain true are re-written here with their old id in the name.

- [x] **T022** Discard flow
  - **Tags**: FR-010, D-3, D-7, DV-2, DV-3, AC-06, AC-07 | **Depends on**: T021 | **Commit**: `feat(web): confirm before discarding a dirty form dialog`
  - **Files**: `form-dialog.tsx`, `form-dialog.test.tsx`, `locales/es-CL.json` (`formDialog.discard.title/description/keep/confirm` with the spec's texts "¿Descartar los cambios?", …, "Seguir editando", "Descartar")
  - **Do**: nested `ConfirmDialog` inside the content, opened by `requestClose` when dirty (Esc, overlay, X, Cancelar); "Seguir editando" closes only the confirmation and returns focus to where it was (the field, or the close button if that opened it); "Descartar" calls `close()` and values are gone on reopening (D-7); Escape inside the confirmation closes only the confirmation; no confirmation when clean.
  - **Done when**: tests for the four close paths × (clean, dirty), keep-editing focus, Escape in the confirmation, reopen shows empty fields, and busy blocks everything.

- [x] **T023** Scroll edges, sheet footer CSS, body utilities
  - **Tags**: FR-005, FR-017, D-4, AC-02, AC-13 | **Depends on**: T021 | **Commit**: `feat(web): scroll edges and mobile footer for form dialogs`
  - **Files**: `shared/components/form-body.tsx` (`ModalForm`, `FormBody`, `useScrollEdges`) + `form-body.test.tsx`, `apps/web/src/index.css`
  - **Do**: `ModalForm` flex-column `<form noValidate>`; `FormBody` = `form-stack form-dialog-body` scroller (`min-h-0 flex-1 overflow-y-auto px-6 pb-6`, `aria-busy` from the context); `useScrollEdges` sets `data-scroll-top`/`data-scroll-bottom` on the content through a context callback (guard `typeof ResizeObserver`); header and footer show a 1 px `border-border` only on the active edge (transparent otherwise: no layout shift); `@utility form-dialog-body` (max-width none, `scroll-padding-bottom: 80px`, `overscroll-behavior: contain`) and `@utility form-dialog-footer` (under 640 px: `padding-bottom: calc(16px + env(safe-area-inset-bottom))`, wrap-reverse; no new colours).
  - **Done when**: unit tests for the edge attributes with mocked metrics, the direct-child rule (`form-stack` rhythm still applies to children); `check-design-policy` green; `check-colors` green.

- [x] **T024** FormActions as modal footer, SubmitButton
  - **Tags**: FR-006, FR-011, FR-012, D-3, AC-03, AC-09 | **Depends on**: T011, T022, T023 | **Commit**: `feat(web): modal footer and busy-aware submit button`
  - **Files**: `shared/components/form-actions.tsx`, `form-actions.test.tsx`, `locales/es-CL.json` (`formDialog.cancel` "Cancelar", `formDialog.saving` "Guardando…")
  - **Do**: footer (`bg-muted px-6 py-4`, `justify-end gap-2`, buttons 36 px) with Cancelar (calls `requestClose`, `type="button"`) and `SubmitButton` (`type="submit"`, `aria-disabled="true"` while busy, label from the form or "Guardando…", `onClick` prevents a second submit while busy). Keep a transitional branch for the old `CreateSection` context until T040, so unmigrated forms still render.
  - **Done when**: tests: footer order and gap; busy → `aria-disabled`, label, focusable, click and Enter do not call `onSubmit` twice; Cancelar on a dirty form opens the confirmation (D-3); old tests of `form-actions.test.tsx` for the section pass.

- [x] **T025** useModalSubmit
  - **Tags**: FR-011, FR-012, FR-013, FR-014, DV-4, AC-08, AC-09, AC-10, AC-11 | **Depends on**: T024 | **Commit**: `feat(web): add useModalSubmit shared by form dialogs`
  - **Files**: `shared/hooks/use-modal-submit.ts` + `use-modal-submit.test.tsx`, `shared/lib/ctrl-enter.ts` (or inside the hook file) + test
  - **Do**: implement the lifecycle in plan `5.2` (`inFlight` ref; success: `reset(defaults)`, `saved(entity)`, `onSaved`; failure: `setError("root")` with `failureKey?(error) ?? problemKey(error)`, **no** `useFailureToast`; always release). Add a `isCtrlEnter(event)` helper for F8. Keep the old `use-create-submit` and `create-submit` untouched until T040.
  - **Done when**: tests (mocked `save`): success closes after the promise resolves, toast armed once; 422/409/500 show the right inline text and the dialog stays open with values (AC-10); a second click or Enter while pending calls `save` once (AC-09); the secret field is empty after success (`reset`); no toast is raised on failure (DV-4); the 021 AC-16 id stays in the name of the moved failure test; helper accepts Ctrl+Enter and Cmd+Enter, rejects plain Enter.

- [x] **T026** Back/Forward and reload guard (useHistoryGuard)
  - **Amended 16:56 (Q9, Q10)**: `enableBeforeUnload` is now a function (was `false`); busy now **holds** the move until the save settles (was `reset()` at once); `use-modal-submit.ts` gets a settle step; new unit tests listed under "Done when (16:56)". If the 16:50 version is already committed, implement this as a follow-up commit `feat(web): hold Back/Forward until a form dialog save settles; prompt on reload`.
  - **Tags**: D-10, FR-010, FR-012, FR-013, AC-07, AC-10, SC-003 | **Depends on**: T022, T025 | **Commit**: `feat(web): ask before Back/Forward or reload discards a dirty form dialog`
  - **Files**: `shared/hooks/use-history-guard.ts` + `use-history-guard.test.tsx`, `shared/hooks/use-form-dialog.ts` (confirmation source "close" | "history"; pending-move ref), `shared/hooks/use-modal-submit.ts` + test (settle step), `shared/components/form-dialog.tsx`, `form-dialog.test.tsx`
  - **Do**: plan §5.2 "Back/Forward and reload guard", rules 1-5. `useBlocker({ shouldBlockFn, withResolver: true, enableBeforeUnload, disabled: !isOpen })` from `@tanstack/react-router` (installed, 1.170.46; no dependency change). Both callbacks stable (`useCallback` with refs), so the blocker does not re-register per render.
    - Pure `shouldBlockHistory({ action, isOpen, isDirty, isBusy })`: true only for BACK/FORWARD/GO with the dialog open and dirty or busy; never PUSH/REPLACE.
    - Pure `shouldPromptUnload({ isOpen, isDirty, isBusy })` = `isOpen && (isDirty || isBusy)`, used as `enableBeforeUnload: () => shouldPromptUnload(refs)`.
    - Blocked and not busy: open the existing discard confirmation (source "history"). "Seguir editando"/Escape → `reset()` and focus back; "Descartar" → `proceed()` then `close()`. Reuse an already open confirmation; a newer resolver replaces the older one and the buttons act on the latest.
    - Blocked and busy: no prompt; store the latest resolver as the pending move. `useModalSubmit` settle step: success → `form.reset(defaults)` → success toast raised immediately via `useToast` (not via `afterClose`) → skip `onSaved` (F8's `?proposalId` navigation) → `proceed()` → `close()`; failure → `setError("root")` → `reset()`, dialog stays open with values and error. Without a pending move the submit path is unchanged (T025).
    - Effect on the router location closes a clean open dialog after a completed history move that stays on the same page. Do not touch the 401 path (`session-gate.tsx`).
  - **Done when**: unit tests (names cite `022 D-10` and `022 AC-07`):
    - `shouldBlockHistory` table (BACK, FORWARD, GO × clean/dirty/busy/closed; PUSH and REPLACE never block).
    - With `useBlocker` mocked to return a "blocked" resolver: confirmation opens with the spec texts; "Seguir editando" calls `reset` once and keeps the values; Escape in the confirmation calls `reset`; "Descartar" calls `proceed` before the dialog closes; the hook receives `disabled: true` when the dialog is closed.
  - **Done when (16:56)**, also with the mocked resolver, names also cite `022 AC-10` where failure is involved:
    - `shouldPromptUnload` table: closed → false; open clean idle → false; open dirty → true; open busy (clean or dirty) → true; the function passed as `enableBeforeUnload` returns the current value without a re-render (reads refs).
    - Busy + blocked: no confirmation; neither `proceed` nor `reset` called while the save is pending.
    - Save succeeds with a pending move: call order is toast → `proceed` → close; `onSaved` not called; exactly one toast.
    - Save fails with a pending move: `reset` called once, `proceed` never; dialog open, values kept, inline `role="alert"` text shown; no toast (DV-4).
    - Second blocked resolver while waiting: only the latest gets `proceed`/`reset`.
    - Without a pending move, success still calls `onSaved` and arms the toast through `afterClose` (T025 behaviour unchanged).
    - Note in the test file that memory history never blocks Back/Forward and jsdom does not run `beforeunload` prompts, so the browser proof is T055. `package.json` and `pnpm-lock.yaml` unchanged.


## Phase 3: The nine forms (one commit each, each amends its tests in the same commit)

For every task in this phase: wrap the page's trigger in `FormDialogTrigger` and the form in `FormDialog` (id, size and entity from plan `5.5`) with `ModalForm`/`FormBody`/`FormActions`; call `useFormDialogBinding` and `useModalSubmit`; remove `CreateSection`, `useCreateSection`, `useAnnounceCreated`, "Ocultar", `createSection.*` usage and the `id="create-*"` and `aria-controls` wiring for **that form**; put the form's hidden title and any description in the dialog header; unit tests of the page cover: opens with the dialog role and accessible name, first-field focus, closes on success and the new row is present, viewer without permission has no trigger and no dialog, clean close has no confirmation, type-then-erase close has no confirmation, dirty close asks. Each task adds one e2e case (open → fill → save → toast → focus back) to `e2e/patterns-forms.spec.ts` (moving the form from the "section" array to the "dialog" array) and fixes the e2e files in `8` of the plan that name this form. AC-16 for the form is its "saves, closes, toast, row" test.

- [x] **T030** F1 Nuevo cliente (first slice)
  - **Tags**: FR-019, FR-029(part), DV-4, AC-01, AC-12, AC-16, D-1 | **Depends on**: T025 | **Commit**: `feat(web): create customers from a modal`
  - **Files**: `features/clients/components/{clients-page.tsx,customer-form.tsx}` (+ tests), `features/clients/hooks/use-create-submit.ts` (callers only), `e2e/{patterns-forms,shell,toast,depth-a11y}.spec.ts`, `e2e/visual/depth.spec.ts` (the toast-light flow only), `locales/es-CL.json`
  - **Do**: size sm; entity `customer`. In `toast.spec.ts` the five form-driven tests re-open the dialog for each creation; the two failure-toast tests raise the danger toast from a failing non-modal action (revoke secret returning 500) and keep their 021 ids. `depth-a11y.spec.ts` and `toast-light` re-open the dialog. `toast-light` must keep passing against the **existing** baseline (R5): if it fails, stop and report (do not regenerate).
  - **Done when**: `clients-page`, `customer-form` unit tests green; the e2e files listed pass with `--workers=1`; the toast appears after the dialog closes (paused clock tests included); `rg`-style grep shows `CreateSection` no longer used by `customer-form`.

- [x] **T031** F2 Nuevo producto (row menu, preselected customer)
  - **Tags**: FR-020, D-5, AC-17 | **Depends on**: T030 | **Commit**: `feat(web): create products from a modal with the customer preselected`
  - **Files**: `clients-page.tsx`, `product-form.tsx` (+ tests), `e2e/patterns-forms.spec.ts`
  - **Do**: `productCustomerId` page state; `openProduct` stable via `useCallback` (comment why); `ProductForm` prop `defaultCustomerId` in `defaultValues`; `data-autofocus` on Identificador when preselected; the form is **not** dirty on open; opening from another row replaces the preselection; the title does not flicker during the exit animation (state persists after close).
  - **Done when**: tests: customer select shows the row's customer, first focus on Identificador, clean close without confirmation, success returns focus to that row's "Acciones" button (AC-17, mouse and keyboard in e2e), opening another row preselects that one.

- [x] **T032** F3 Nuevo repositorio
  - **Tags**: FR-021, AC-02, AC-16 | **Depends on**: T030 | **Commit**: `feat(web): create repositories from a modal`
  - **Files**: `repository-form.tsx`, `clients-page.tsx` (+ tests), `e2e/patterns-forms.spec.ts`
  - **Do**: size md; keep `splitPaths`/`setValueAs` and `DEFAULTS` identical (dirty analysis, plan `5.2`); the form body scrolls at the 1280×800 viewport (AC-02) with the footer fixed.
  - **Done when**: tests green; e2e asserts the body is scrollable with the footer visible and that the last field is reachable by keyboard.

- [x] **T033** F4 Nuevo secreto (+ empty-state CTA)
  - **Tags**: FR-022, FR-016, AC-05, AC-16 | **Depends on**: T030 | **Commit**: `feat(web): create secrets from a modal`
  - **Files**: `features/vault/components/{vault-page.tsx,secret-form.tsx}` (+ tests), `e2e/shell.spec.ts` (the secret entries), `e2e/patterns-forms.spec.ts`
  - **Do**: both triggers (header, empty-state CTA) open the same dialog instance; header trigger gets `isFallback`; remove the `getElementById("create-secret")` / `scrollIntoView` path; the value field stays `type="password"`, `autoComplete="off"`; after save the value is not in `document.body` (the dialog is portalled: the check uses `document.body`, not the view container).
  - **Done when**: tests: from the empty state, save → the CTA disappears and focus lands on the header trigger (AC-05); the value is cleared on failure only when the user chooses, kept on failure by default (AC-10); the "RAW not present in DOM" test queries `document.body`.

- [x] **T034** F5 Rotar secreto (extract RotateSecretForm)
  - **Tags**: FR-023, D-6, AC-16, AC-18 | **Depends on**: T033 | **Commit**: `feat(web): rotate secrets from a modal`
  - **Files**: `features/vault/components/rotate-secret-form.tsx` (+ test), `vault-page.tsx`, `locales/es-CL.json` (remove `vault.rotateFailed` if now unused; check `rotateTitle` and add keys only if missing)
  - **Do**: RHF + `secretRotateSchema` (`@agentlab/contracts/vault`); dialog id `rotate-secret`, size sm; title `vault.rotateTitle` with the secret name, kept after close; Rotar menu item gets `shouldMoveFocus: true` and passes the trigger; success toast `toast.rotated`; failure inline via `problemKey` (Q4); remove `RotateSection` and its `useFailureToast`.
  - **Done when**: tests: title carries the name; value empty on open and after close; success calls the rotate mutation once; failure shows inline text and the old fixed message is gone; focus returns to that row's "Acciones" (AC-18 in e2e); `vault-page.tsx` is under 300 lines.

- [x] **T035** F6 Nueva conexión Jira
  - **Tags**: FR-024, AC-16 | **Depends on**: T030 | **Commit**: `feat(web): create Jira connections from a modal`
  - **Files**: `features/integrations/components/{integrations-page.tsx,connection-form.tsx}` (+ tests), `features/integrations/hooks/create-submit.ts` (callers only), `e2e/patterns-forms.spec.ts`, `e2e/shell.spec.ts`
  - **Do**: size sm; `integrations-page.test` AC cases: when two triggers exist (F6 and F7 not yet migrated) the test clicks one at a time; keep the secret-selects-by-customer behaviour.
  - **Done when**: tests and e2e green.

- [x] **T036** F7 Nueva regla
  - **Tags**: FR-025, AC-16 | **Depends on**: T035 | **Commit**: `feat(web): create routing rules from a modal`
  - **Files**: `rule-form.tsx`, `integrations-page.tsx` (+ tests), `e2e/patterns-forms.spec.ts`
  - **Do**: size md; the long submit label wraps on the sheet (checked in T050/T060); `integrations-page.test` no longer needs the sequential-click workaround.
  - **Done when**: tests and e2e green; `integrations-page.tsx` has no `CreateSection`.

- [x] **T037** F8 Nueva propuesta
  - **Tags**: FR-026, AC-08, AC-19 | **Depends on**: T025 | **Commit**: `feat(web): create MCP proposals from a modal`
  - **Files**: `features/mcp-factory/components/{mcp-factory-page.tsx,proposal-form.tsx}` (+ tests), `e2e/mcp-factory.spec.ts`, `e2e/patterns-forms.spec.ts`
  - **Do**: size md; the textarea `onKeyDown` uses the Ctrl/Cmd+Enter helper; the conditional tool-name field (`setValueAs` → `undefined`) keeps working and is dirty-neutral; `onCreated(id)` runs through `useModalSubmit`'s `onSaved` after the close and opens the detail via `?proposalId` (≥ 1024 px: focus returns to the trigger, AC-05; < 1024 px: `useNarrowFocus` keeps focus in the detail, Q6).
  - **Done when**: tests: Ctrl+Enter and Cmd+Enter submit once, plain Enter inside the textarea adds a line (AC-08); success → dialog closed → detail panel shows the new proposal (AC-19); e2e updated for `mcp-factory.spec.ts:15-19` (no "formulario oculto").

- [x] **T038** F9 Registrar servidor de conocimiento
  - **Tags**: FR-027, AC-16 | **Depends on**: T030 | **Commit**: `feat(web): register knowledge servers from a modal`
  - **Files**: `features/mcp-catalog/components/{knowledge-servers.tsx,knowledge-server-form.tsx,mcp-tools-page.tsx}` (+ tests), `e2e/mcp-tools.spec.ts` (line 77), `e2e/patterns-forms.spec.ts`, `locales/es-CL.json`
  - **Do**: size sm; the dialog state lives in `KnowledgeServersPanel`; remove the `section` prop and the hoisted `useCreateSection` in `mcp-tools-page.tsx` (and the test wrapper); submit label while probing = "Verificando contrato…" (`knowledgeMcp.probing`) with `aria-disabled`; failure keeps `failureKey`; empty-state and populated list both open the same dialog.
  - **Done when**: tests: probing label and a single request; contract failure inline and dialog open; success → closed → toast → row; the `@critical` e2e keeps its tag.

## Phase 4: Remove the old pattern

- [x] **T040** Delete CreateSection and friends
  - **Tags**: FR-029, FR-030, AC-21, D-1, DV-1 | **Depends on**: T030-T038 | **Commit**: `refactor(web): remove CreateSection and the inline creation pattern`
  - **Files**: delete `shared/components/create-section.tsx`, `create-section.test.tsx`, `shared/hooks/use-create-section.ts`, `features/clients/hooks/use-create-submit.ts` (+ test), `features/integrations/hooks/create-submit.ts` (+ test); remove the transitional branch of `form-actions.tsx`; delete `createSection.*` keys from `es-CL.json`; update `e2e/patterns-forms.spec.ts` to a single dialog table.
  - **Done when**: `grep -rnE "CreateSection|useCreateSection|CreatedAnnouncer|useAnnounceCreated|createSection\.|Ocultar" apps/web/src apps/web/e2e` prints nothing; `check-i18n` and `check-component-tests` green; unit and the touched e2e specs green.

- [x] **T041** AC-21 hygiene spec
  - **Tags**: FR-029, FR-031, AC-21 | **Depends on**: T040 | **Commit**: `test(web): guard against the inline creation section`
  - **Files**: `apps/web/e2e/form-modals-hygiene.spec.ts` (modelled on `web-hygiene.spec.ts` with concatenated strings so the test does not match itself)
  - **Done when**: the spec fails if any of the names or the "Ocultar" literal comes back in `apps/web/src`; cites `022 AC-21`.

## Phase 5: New e2e matrix (`apps/web/e2e/form-dialog.spec.ts` and siblings; run through `with-env-local.sh`)

- [x] **T050** Geometry and structure
  - **Tags**: FR-003, FR-005, FR-006, FR-012, FR-017, FR-018, AC-01, AC-02, AC-03, AC-12, AC-13, AC-15 | **Depends on**: T038, T041 | **Commit**: `test(web): form dialog geometry and structure`
  - **Files**: `e2e/form-dialog.spec.ts`
  - **Do**: for the nine forms: `role="dialog"`, `aria-modal`, accessible name, `aria-haspopup` on the trigger, no `aria-expanded`; computed style: width 480/560 (sm/md), max-height rules at 1440×900 and 1280×720, `box-shadow` equals `--shadow-dialog-value`, no `backdrop-filter`, `border-radius` 8 px, header 56 px, footer buttons 36 px and 8 px gap, close button 32×32; body scrolls for F3/F8 with fixed footer; `form-stack` max-width none; at 375×812 the content is a bottom sheet (left 0, width 375, bottom = viewport, top radius only, wrapped buttons both full width when long); `reducedMotion`: no running animation on the content.
  - **Done when**: spec green on Chromium; each AC appears in a test name.

- [x] **T051** Behaviour: focus, keyboard, discard
  - **Tags**: FR-007..FR-010, D-3, D-7, DV-2, AC-04, AC-05, AC-06, AC-07, AC-08 | **Depends on**: T050 | **Commit**: `test(web): form dialog keyboard and discard behaviour`
  - **Files**: `e2e/form-dialog.spec.ts`
  - **Do**: Tab/Shift+Tab loop; page behind unreachable; focus return for all nine triggers (trigger, row button, fallback); Esc/overlay/X/Cancelar × clean/dirty; confirmation initial focus, Esc in the confirmation, "Seguir editando" focus, "Descartar" then reopen shows empty; F8 Ctrl/Cmd+Enter.
  - **Done when**: green; includes F2 and F5 from the row menu with keyboard.

- [x] **T052** Lifecycle: pending, failures, toast, announcement
  - **Tags**: FR-011..FR-014, DV-4, AC-09, AC-10, AC-11, AC-16..AC-19 | **Depends on**: T051 | **Commit**: `test(web): form dialog submit lifecycle`
  - **Files**: `e2e/form-dialog.spec.ts`
  - **Do**: route delayed 800 ms: button `aria-disabled`, label, one request, Esc ignored; 422/409/500 → inline text, dialog open, values kept; success: closed, toast visible after close, inline error absent, no danger toast on failure (DV-4); F2/F5 focus return; F8 detail open; F4 from the empty state.
  - **Done when**: green; request counts asserted.

- [x] **T053** axe matrix
  - **Tags**: FR-018, AC-14 | **Depends on**: T050 | **Commit**: `test(web): axe checks on form dialogs`
  - **Files**: `e2e/form-dialog-a11y.spec.ts`
  - **Do**: for each form × light/dark × 1440 and 375 px: open, wait for the entry to finish (reduced motion), run the project's axe helper (as `depth-a11y.spec.ts` does): zero violations; also with the discard confirmation open (one form).
  - **Done when**: 36 + 4 axe cases pass with zero violations (no rule disabled).

- [x] **T054** Decision panel untouched
  - **Tags**: FR-028, D-2, AC-20 | **Depends on**: T038 | **Commit**: `test(web): approve and reject stay in the detail panel`
  - **Files**: `e2e/form-dialog.spec.ts` (or `e2e/mcp-factory.spec.ts`)
  - **Do**: on a pending proposal, approve and reject-with-reason work in the panel with no `role="dialog"`; `git diff` must show no change to `decision-panel.tsx` or its tests (assert nothing; check in T070).
  - **Done when**: test green.

- [x] **T055** Back/Forward and reload guard in the browser
  - **Amended 16:56 (Q9, Q10)**: case 7 rewritten (Back while saving now waits; split into 7a success and 7b failure, plus 7c second Back while waiting); case 9 rewritten (reload dirty **shows** the native prompt) and case 9b added (reload clean shows none) and 9c (reload while saving shows it); tags add FR-012, FR-013, AC-10.
  - **Tags**: D-10, FR-010, FR-012, FR-013, AC-07, AC-10, SC-003 | **Depends on**: T026, T052 | **Commit**: `test(web): Back/Forward and reload ask before discarding a dirty form dialog`
  - **Files**: `e2e/form-dialog-history.spec.ts` (run through `scripts/with-env-local.sh`, `--workers=1`)
  - **Do**: build real history entries by in-app navigation (e.g. sidebar `/vault` → `/clients`), then open "Nuevo cliente". Trigger history with `page.evaluate(() => history.back())` / `history.forward()` (not `page.goBack()`, which waits for a navigation that a held move does not complete). Cases:
    1. Dirty + Back → "¿Descartar los cambios?" opens, focus on "Seguir editando"; choose it → still on `/clients` (URL restored), dialog open, typed values kept, focus back in the field.
    2. Dirty + Back → "Descartar" → lands on `/vault`, no dialog; returning to `/clients` and reopening shows empty fields.
    3. Dirty + Forward (go `/clients` → `/vault`, Back to `/clients`, open, type, `history.forward()`) → confirmation; "Seguir editando" keeps the values; repeat with "Descartar" → lands on `/vault`.
    4. Clean + Back and clean + Forward → no confirmation, navigation proceeds, dialog gone.
    5. Same page: on `/mcp-factory` select a proposal (`?proposalId`), open "Nueva propuesta" clean, Back → no confirmation and the dialog closes; dirty → confirmation.
    6. Escape first (confirmation open), then Back → a single confirmation; "Descartar" navigates. Variant: Back twice while the confirmation is open → "Seguir editando" restores `/clients`.
    7a. Saving + Back, success: POST delayed 800 ms (`page.route`), submit, Back → no confirmation, "Guardando…" stays, no navigation before the response; after the 201 → success toast visible, then lands on `/vault`; one POST. Same with F8 on `/mcp-factory`: lands on the previous entry and no `?proposalId` entry is pushed.
    7b. Saving + Back, failure: POST delayed 800 ms then 422 (or 500) → no navigation, URL back to `/clients`, dialog open, values kept, inline error shown, no danger toast.
    7c. Saving + Back twice: success → lands two entries back; failure → stays on `/clients`.
    8. 401: open, type, the next request returns 401 → login page replaces the console, no confirmation and no native prompt (spec edge case unchanged).
    9. Reload with a dirty dialog → the native `beforeunload` dialog fires (`page.on("dialog")`, `dialog.type() === "beforeunload"`); `dialog.dismiss()` → still on `/clients` with the dialog and values. If Chromium under Playwright does not surface it on `page.reload()`, assert it with `page.close({ runBeforeUnload: true })` instead and note it in the test (no `.skip`).
    9b. Reload with a clean open dialog, and with no dialog → no `beforeunload` dialog; the page reloads.
    9c. Reload while saving (POST delayed) → the native dialog fires.
    10. F8 success without a held move navigates (`?proposalId`) without any confirmation (complements AC-19).
  - **Done when**: all cases green on Chromium; test names cite `022 D-10` (`022 AC-07` for 1-3, `022 AC-10` for 7b); no `.skip`; every reload case types in the page first, because browsers show the beforeunload prompt only after a user interaction.


## Phase 6: Visual baselines (needs Javier)

- [x] **T060** Visual tests and map (no PNG)
  - **Tags**: FR-031, D-8, AC-22 | **Depends on**: T050 | **Commit**: `test(web): visual tests for the form dialog`
  - **Files**: `e2e/visual/patterns.spec.ts` (remove `create-section-light`), `e2e/visual/form-dialog.spec.ts` (new: `form-dialog-light` 1440×900 `/clients` Nuevo cliente; `form-dialog-scroll-dark` 1280×720 `/mcp-factory` Nueva propuesta, body scrolled; `form-dialog-mobile-light` 375×812 `/mcp-factory` Nueva propuesta), `e2e/visual/fidelity-map.json`, `apps/web/src/dependency-scope.spec.ts` (list of 13 screens: swap one, add two = 15; update the expected count)
  - **Do**: tests cite `022 AC-22`; no PNG added or removed here. `check-visual-policy` does not check PNG presence, so this commit is green.
  - **Done when**: `node scripts/check-visual-policy.mjs` and the dependency-scope test pass; the visual run (T061) is the first time the new tests are executed.

- [x] **T061** Compare the others, generate the three new PNGs, then STOP
  - **Tags**: D-8, AC-22 | **Depends on**: T060 | **Commit**: none
  - **Do**: run the visual config as in plan `11.2: the **12 unchanged baselines must pass**; if one fails, stop, write the screen name and the diff into the report, do not regenerate. Then run `--update-snapshots=missing -g "form-dialog"` to create only the three new PNGs under `e2e/visual/**-snapshots/` and leave them **untracked**. Do not use `scripts/generate-visual-baseline.mjs` (it may overwrite).
  - **Done when**: the 12 pass; three new files exist and are untracked. **STOP. Report to Haru the three paths** (and the compare result) so Javier can look at them. Do not commit and do not go to T062 without his explicit approval.

- [x] **T062** Commit approved baselines
  - **Tags**: D-8, AC-22 | **Depends on**: T061 and **Javier's approval of the three images** | **Commit**: `test(web): add approved form dialog baselines and drop create-section-light`
  - **Do**: `git add` only the approved PNGs; `git rm` `create-section-light-linux.png`; the message quotes Javier's approval. If he rejects one, fix and return to T061 for that one.
  - **Done when**: `git status` clean; visual compare passes with 15 baselines.

## Phase 7: Close

- [x] **T070** Full verify, size, dependencies, scope audit, draft PR
  - **Tags**: FR-031, D-9, AC-22, SC-001..SC-005 | **Depends on**: T054, T055, T053, T052, T062 | **Commit**: none (PR only)
  - **Do**: `pnpm verify` (and `verify:e2e` as the repo requires) with the heavy-run rules; `check-size-budget --require-bundle` within budget; `check-new-deps --base origin/master` reports nothing new and `package.json`/`pnpm-lock.yaml` are untouched; scope audit commands of plan `11.2` print nothing (no `apps/api`, `packages/contracts`, `routeTree.gen.ts`, `decision-panel` diff); the AC-21 grep prints nothing; `check-spec-traceability --spec specs/022-form-modals` covers all 22 AC. Open a **draft** PR against `master` (only if Javier's workflow already calls for it; no push without the usual rule) whose body lists: the decisions, the three baselines, the manual checks for Javier (autocomplete in Chrome and Firefox; look at the sheet on a real phone; reload with a dirty modal shows the native prompt in Chrome and Firefox, D-10), and "merge with `--no-ff`, never squash".
  - **Done when**: all green; logs in `~/.cache/agentlab-022/`; the report lists the exact commands and results.

## Coverage

### Functional requirements

| FR | Tasks |
| --- | --- |
| FR-001 | T021, T050 |
| FR-002 | T020 |
| FR-003 | T010, T021, T024, T050 |
| FR-004 | T010, T050 |
| FR-005 | T023, T050 |
| FR-006 | T024, T050 |
| FR-007 | T021, T051 |
| FR-008 | T021, T051 |
| FR-009 | T020, T021, T031, T033, T034, T051 |
| FR-010 | T012, T022, T026, T051, T055 |
| FR-011 | T024, T025, T052 |
| FR-012 | T011, T024, T025, T026, T050, T052, T055 |
| FR-013 | T025, T026, T034, T052, T055 |
| FR-014 | T021, T025, T052 |
| FR-015 | T020, T030-T038 |
| FR-016 | T033 |
| FR-017 | T010, T023, T050 |
| FR-018 | T010, T012, T021, T053 |
| FR-019 | T030 |
| FR-020 | T031 |
| FR-021 | T032 |
| FR-022 | T033 |
| FR-023 | T034 |
| FR-024 | T035 |
| FR-025 | T036 |
| FR-026 | T037 |
| FR-027 | T038 |
| FR-028 | T054, T070 |
| FR-029 | T002, T030-T038, T040, T041 |
| FR-030 | T021, T022, T024, T034, T038, T040 |
| FR-031 | T002, T041, T050-T053, T060-T062, T070 |

### Acceptance criteria

| AC | Tasks |
| --- | --- |
| AC-01 | T021, T030-T038, T050 |
| AC-02 | T023, T032, T050 |
| AC-03 | T010, T021, T024, T050 |
| AC-04 | T021, T051 |
| AC-05 | T020, T021, T033, T037, T051 |
| AC-06 | T022, T051 |
| AC-07 | T022, T026, T051, T055 |
| AC-08 | T024, T025, T037, T051 |
| AC-09 | T024, T025, T052 |
| AC-10 | T025, T026, T033, T052, T055 |
| AC-11 | T021, T025, T052 |
| AC-12 | T020, T030-T038, T050 |
| AC-13 | T010, T023, T050 |
| AC-14 | T053 |
| AC-15 | T010, T050 |
| AC-16 | T030-T038, T052 |
| AC-17 | T031, T052 |
| AC-18 | T034, T052 |
| AC-19 | T037, T052 |
| AC-20 | T054 |
| AC-21 | T040, T041 |
| AC-22 | T060, T061, T062, T070 |

### Decisions

| ID | Tasks |
| --- | --- |
| D-1 | T002, T030-T038, T040 |
| D-2 | T054 |
| D-3 | T022, T024, T051 |
| D-4 | T010, T023, T050 |
| D-5 | T031 |
| D-6 | T034 |
| D-7 | T022, T051 |
| D-8 | T060, T061, T062 |
| D-9 | T001, T026, T070 |
| D-10 (Q2/Q9/Q10 changes: Back/Forward asks, reload prompts, saving waits) | T002, T026, T055, T070 |
| DV-1 | T002, T030-T038, T040 |
| DV-2 | T022, T051 |
| DV-3 | T012, T022 |
| DV-4 | T025, T030, T052 |
| DV-5 | T010, T012 |

### Success criteria

| SC | Tasks |
| --- | --- |
| SC-001 (no creation form shifts the page; all 9 in a modal) | T030-T038, T040, T050 |
| SC-002 (initial focus, focus return, 0 axe violations, 2 themes x 2 widths) | T021, T051, T053 |
| SC-003 (0 data loss on accidental Escape/outside click, AC-07; and on Back/Forward, D-10) | T022, T026, T051, T055 |
| SC-004 (successful saves: announced toast and a single request) | T025, T052 |
| SC-005 (Javier approves the new baselines) | T061, T062 |

**Total: 33 tasks** (Phase 0: 2; Phase 1: 3; Phase 2: 7; Phase 3: 9; Phase 4: 2; Phase 5: 6; Phase 6: 3; Phase 7: 1). The only human stop is T061/T062.

## Review round (2026-12-17, on c843fe6)

- **Justified deviation (M2)**: `0b6f340` changes `apps/web/src/shared/components/toast.tsx`, outside the planned files: after a form dialog closes the toast layer is the highest and Radix closed the top toast on an Escape from anywhere, failing 021 AC-18 in `verify:e2e`. It now cancels an Escape whose target is outside the toast. 10 lines plus a test.
- Review fixes: A1/B6 (no suppression tokens in the prose), M1 (a Back blocked after the dialog closed proceeds), B1 (saving state), B3 (scroll-padding-top), B4 (`confirm` size). B1 adds the `loader` icon (21st icon). B2 is not done (see spec.md, "Desviaciones justificadas").

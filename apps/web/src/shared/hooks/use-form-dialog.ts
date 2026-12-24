import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useFormState, type Control, type FieldValues } from "react-hook-form";
import { useAfterClose, type AfterClose } from "./use-after-close";

const FALLBACK = "[data-form-dialog-fallback]";

/** A browser Back/Forward held by the router blocker (spec 022 D-10): proceed navigates, reset restores the entry. */
interface HistoryMove {
  readonly proceed: () => void;
  readonly reset: () => void;
}

/** State behind one form dialog (spec 022 FR-002, FR-009, FR-010, D-10). */
export interface FormDialogState {
  readonly id: string;
  readonly isOpen: boolean;
  readonly isDirty: boolean;
  readonly isBusy: boolean;
  readonly isDiscardOpen: boolean;
  /** Opens the dialog and remembers the element that opened it, for the focus return. */
  readonly open: (trigger: HTMLElement | null) => void;
  /** Escape, overlay, X and Cancelar: nothing while busy, the discard confirmation when dirty, otherwise close. */
  readonly requestClose: () => void;
  /** Closes without asking (after a save or "Descartar"); the form unmounts and its values are gone. */
  readonly close: () => void;
  /** "Seguir editando" (or Escape in the confirmation): closes only the confirmation; a held history move is reset. */
  readonly keepEditing: () => void;
  /** "Descartar": a held history move proceeds first, then the dialog closes (D-10). */
  readonly discard: () => void;
  /** A blocked Back/Forward (D-10): held; asks with the discard confirmation unless a save is running (then it waits). */
  readonly holdHistoryMove: (move: HistoryMove) => void;
  /** Hands the held move to whoever settles it (the save outcome); null when none. */
  readonly takeHistoryMove: () => HistoryMove | null;
  readonly setDirty: (isDirty: boolean) => void;
  readonly setBusy: (isBusy: boolean) => void;
  /** Focus chain on close: the trigger if still connected, then the view's fallback trigger, then the h1. */
  readonly returnFocus: () => void;
  readonly afterClose: AfterClose;
  /** Current values for handlers that run outside React's render (Radix and router callbacks). */
  readonly refs: { readonly isOpen: RefObject<boolean>; readonly isDirty: RefObject<boolean>; readonly isBusy: RefObject<boolean> };
}

function useFlag(): readonly [boolean, RefObject<boolean>, (value: boolean) => void] {
  const [isOn, setIsOn] = useState(false);
  const ref = useRef(false);
  const set = useCallback((isNext: boolean): void => {
    ref.current = isNext;
    setIsOn(isNext);
  }, []);
  return [isOn, ref, set] as const;
}

/** Where focus goes when a form dialog closes (FR-009). */
export function focusReturnTarget(trigger: HTMLElement | null): HTMLElement | null {
  if (trigger?.isConnected === true) return trigger;
  const fallback = document.querySelector<HTMLElement>(FALLBACK);
  if (fallback !== null) return fallback;
  const heading = document.querySelector<HTMLElement>("h1");
  heading?.setAttribute("tabindex", "-1");
  return heading;
}

/** Only the latest blocked move is kept: an older one is dropped, never resolved (resolving it would move history twice). */
function useHeldMove(): { readonly hold: (move: HistoryMove) => void; readonly take: () => HistoryMove | null } {
  const ref = useRef<HistoryMove | null>(null);
  const hold = useCallback((move: HistoryMove): void => { ref.current = move; }, []);
  const take = useCallback((): HistoryMove | null => {
    const move = ref.current;
    ref.current = null;
    return move;
  }, []);
  return useMemo(() => ({ hold, take }), [hold, take]);
}

/** Replaces the inline creation section (spec 022 FR-002): one instance per form, shared by all of its triggers (FR-016). */
export function useFormDialog(id: string): FormDialogState {
  const [isOpen, openRef, setOpen] = useFlag();
  const [isDirty, dirtyRef, setDirty] = useFlag();
  const [isBusy, busyRef, setBusy] = useFlag();
  const [isDiscardOpen, , setDiscardOpen] = useFlag();
  const triggerRef = useRef<HTMLElement | null>(null);
  const afterClose = useAfterClose();
  const held = useHeldMove();
  const { hold, take } = held;
  const open = useCallback((trigger: HTMLElement | null): void => {
    triggerRef.current = trigger;
    take();
    setDiscardOpen(false);
    setDirty(false);
    setBusy(false);
    setOpen(true);
  }, [setBusy, setDirty, setDiscardOpen, setOpen, take]);
  const close = useCallback((): void => {
    take()?.reset();
    setDiscardOpen(false);
    setDirty(false);
    setBusy(false);
    setOpen(false);
  }, [setBusy, setDirty, setDiscardOpen, setOpen, take]);
  const requestClose = useCallback((): void => {
    if (busyRef.current) return;
    if (dirtyRef.current) setDiscardOpen(true);
    else close();
  }, [busyRef, close, dirtyRef, setDiscardOpen]);
  const keepEditing = useCallback((): void => {
    setDiscardOpen(false);
    take()?.reset();
  }, [setDiscardOpen, take]);
  const discard = useCallback((): void => {
    take()?.proceed();
    close();
  }, [close, take]);
  const holdHistoryMove = useCallback((move: HistoryMove): void => {
    if (!openRef.current) {
      // Back pressed during a save that finished before React applied the blocked state: nothing is left to ask about.
      move.proceed();
      return;
    }
    hold(move);
    if (!busyRef.current) setDiscardOpen(true);
  }, [busyRef, hold, openRef, setDiscardOpen]);
  const returnFocus = useCallback((): void => {
    // Dialog-to-dialog handoffs (e.g. 409 conflict -> "Nuevo repositorio") open the next modal in afterClose;
    // skip restoring focus to the old trigger when another modal dialog is already active.
    if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
    focusReturnTarget(triggerRef.current)?.focus();
  }, []);
  const refs = useMemo(() => ({ isOpen: openRef, isDirty: dirtyRef, isBusy: busyRef }), [openRef, dirtyRef, busyRef]);
  return useMemo(
    () => ({ id, isOpen, isDirty, isBusy, isDiscardOpen, open, requestClose, close, keepEditing, discard, holdHistoryMove, takeHistoryMove: take, setDirty, setBusy, returnFocus, afterClose, refs }),
    [id, isOpen, isDirty, isBusy, isDiscardOpen, open, requestClose, close, keepEditing, discard, holdHistoryMove, take, setDirty, setBusy, returnFocus, afterClose, refs],
  );
}

/** What a form inside a FormDialog needs: dirty and busy reporting, Cancelar, and the success hand-off. */
export interface FormDialogControls {
  readonly isBusy: boolean;
  readonly requestClose: () => void;
  readonly setDirty: (isDirty: boolean) => void;
  readonly setBusy: (isBusy: boolean) => void;
  /**
   * After a successful save: arms the success toast for after the close, then closes. With a held Back/Forward (D-10)
   * the toast is raised at once, the move proceeds, then the dialog closes; returns true then (the caller skips onSaved).
   */
  readonly saved: () => boolean;
  /** After a failed save: a held Back/Forward is reset, so the dialog stays with its values and error (D-10). */
  readonly failed: () => void;
}

export const FormDialogContext = createContext<FormDialogControls | null>(null);

/** null outside a FormDialog. */
export function useFormDialogControls(): FormDialogControls | null {
  return useContext(FormDialogContext);
}

/**
 * Reports unsaved changes to the dialog (FR-010): defaults are the form's defaultValues, so a preselection is clean.
 * Dirty means "some field differs from its default" (dirtyFields, compared field by field on change). The form-wide
 * isDirty is not used: react-hook-form re-checks it after mount by deep-comparing every value, and an optional field
 * mapped "" -> undefined (allowedHost, toolName) then exists as a key the defaults lack, so a form never touched read as
 * dirty in the browser (spec R8, found by the 022 e2e).
 */
export function useFormDialogBinding<T extends FieldValues>(form: { readonly control: Control<T> }): void {
  const controls = useFormDialogControls();
  const { dirtyFields } = useFormState({ control: form.control });
  const isDirty = Object.keys(dirtyFields).length > 0;
  const setDirty = controls?.setDirty;
  useEffect(() => { setDirty?.(isDirty); }, [setDirty, isDirty]);
}

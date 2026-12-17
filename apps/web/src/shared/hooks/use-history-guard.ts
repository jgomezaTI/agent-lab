import { useBlocker, useRouter, type ShouldBlockFn } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import type { FormDialogState } from "./use-form-dialog";

type HistoryAction = Parameters<ShouldBlockFn>[0]["action"];

interface GuardFlags {
  readonly isOpen: boolean;
  readonly isDirty: boolean;
  readonly isBusy: boolean;
}

const HISTORY_MOVES: readonly string[] = ["BACK", "FORWARD", "GO"] as const;

/** D-10: only a browser Back/Forward/Go is held, and only while the dialog is open with unsaved changes or a running save. */
export function shouldBlockHistory({ action, isOpen, isDirty, isBusy }: GuardFlags & { readonly action: HistoryAction }): boolean {
  return HISTORY_MOVES.includes(action) && isOpen && (isDirty || isBusy);
}

/** D-10 (Javier 2026-12-16 16:56): reload or tab close asks with the browser's native prompt in the same state. */
export function shouldPromptUnload({ isOpen, isDirty, isBusy }: GuardFlags): boolean {
  return isOpen && (isDirty || isBusy);
}

/**
 * Back/Forward and reload guard of a form dialog (spec 022 D-10) on TanStack Router's useBlocker (no new dependency).
 * A held move asks with the discard confirmation, or waits for a running save (use-success-toast settles it).
 * PUSH/REPLACE are never blocked. A clean dialog closes when a history move stays on the same page.
 * A 401 replaces the console without a navigation, so no blocker runs (spec edge case unchanged).
 */
export function useHistoryGuard(dialog: FormDialogState): void {
  const { refs, isOpen, holdHistoryMove, close } = dialog;
  const flags = useCallback((): GuardFlags => ({ isOpen: refs.isOpen.current, isDirty: refs.isDirty.current, isBusy: refs.isBusy.current }), [refs]);
  const shouldBlockFn = useCallback(({ action }: { readonly action: HistoryAction }): boolean => shouldBlockHistory({ action, ...flags() }), [flags]);
  const enableBeforeUnload = useCallback((): boolean => shouldPromptUnload(flags()), [flags]);
  const resolver = useBlocker({ shouldBlockFn, withResolver: true, enableBeforeUnload, disabled: !isOpen });
  useEffect(() => {
    if (resolver.status === "blocked") holdHistoryMove({ proceed: resolver.proceed, reset: resolver.reset });
  }, [resolver, holdHistoryMove]);
  const { history } = useRouter();
  useEffect(() => {
    if (!isOpen) return undefined;
    return history.subscribe(({ action }) => {
      if (HISTORY_MOVES.includes(action.type) && !refs.isDirty.current && !refs.isBusy.current) close();
    });
  }, [isOpen, history, refs, close]);
}

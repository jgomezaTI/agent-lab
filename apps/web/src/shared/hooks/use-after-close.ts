import { useCallback, useMemo, useRef } from "react";

export interface AfterClose {
  /** Remember what to do once the dialog has closed (replaces anything armed before). */
  readonly arm: (action: () => void) => void;
  /** Call from the dialog's onOpenChange(false): runs the armed action once. */
  readonly flush: () => void;
}

/**
 * Defers a toast until a modal dialog has closed (spec 021 plan R8): while a Radix dialog is open the rest of the page
 * is aria-hidden, so a toast raised from inside it would not be announced.
 */
export function useAfterClose(): AfterClose {
  const pending = useRef<(() => void) | null>(null);
  const arm = useCallback((action: () => void) => { pending.current = action; }, []);
  const flush = useCallback(() => {
    const action = pending.current;
    pending.current = null;
    action?.();
  }, []);
  return useMemo(() => ({ arm, flush }), [arm, flush]);
}

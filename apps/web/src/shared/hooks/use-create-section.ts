import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

const FIELD = "input, select, textarea";

export interface CreateSectionState {
  readonly id: string;
  readonly isOpen: boolean;
  readonly open: (trigger: HTMLElement) => void;
  readonly close: () => void;
}

/**
 * Disclosure behind an inline creation section (spec 019 D-7, AC-08): opening shows the section and
 * focuses its first field (or only focuses when already open); closing keeps the values and sends
 * focus back to the trigger that opened it.
 */
export function useCreateSection(id: string): CreateSectionState {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const open = useCallback((trigger: HTMLElement) => {
    triggerRef.current = trigger;
    flushSync(() => {
      setIsOpen(true);
    });
    const section = document.getElementById(id);
    section?.scrollIntoView({ block: "start" });
    section?.querySelector<HTMLElement>(FIELD)?.focus();
  }, [id]);
  const close = useCallback(() => {
    flushSync(() => {
      setIsOpen(false);
    });
    triggerRef.current?.focus();
  }, []);
  return useMemo(() => ({ id, isOpen, open, close }), [id, isOpen, open, close]);
}

/** What a form inside `CreateSection` needs for its action row: Cancelar (clean values, close) and the saved message (review B3). */
interface CreateSectionControls {
  readonly cancel: () => void;
  readonly isSaved: boolean;
}

export const CreateSectionContext = createContext<CreateSectionControls | null>(null);

export function useCreateSectionControls(): CreateSectionControls | null {
  return useContext(CreateSectionContext);
}

/** Set by `CreateSection`: a form inside calls it after a successful save to announce it politely. */
export const CreatedAnnouncer = createContext<() => void>(() => undefined);

export function useAnnounceCreated(): () => void {
  return useContext(CreatedAnnouncer);
}

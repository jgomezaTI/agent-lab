import { useEffect, type RefObject } from "react";

const NARROW_BELOW = 1024;

/** Below 1024 px the detail replaces the list, so focus moves into it when it opens (spec 019 AC-10). */
export function useNarrowFocus(ref: RefObject<HTMLElement | null>, isOpen: boolean): void {
  useEffect(() => {
    if (isOpen && window.innerWidth < NARROW_BELOW) ref.current?.focus();
  }, [isOpen, ref]);
}

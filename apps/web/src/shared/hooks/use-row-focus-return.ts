import { useCallback, useEffect, useRef, type RefObject } from "react";

const SELECTED_ROW = "tbody tr[aria-current='true']";

function selectedRowIndex(list: HTMLElement | null): number {
  const rows = Array.from(list?.querySelectorAll("tbody tr") ?? []);
  const selected = list?.querySelector(SELECTED_ROW);
  return selected === null || selected === undefined ? -1 : rows.indexOf(selected);
}

/**
 * Remembers which list row was open when the detail closes and focuses that row's first button once
 * the list renders again (spec 019 AC-10). Runs after the URL change lands, not on the click.
 */
export function useRowFocusReturn(listRef: RefObject<HTMLElement | null>, isOpen: boolean): () => void {
  const pending = useRef(-1);
  const remember = useCallback(() => {
    pending.current = selectedRowIndex(listRef.current);
  }, [listRef]);
  useEffect(() => {
    if (isOpen || pending.current < 0) return;
    const row = Array.from(listRef.current?.querySelectorAll("tbody tr") ?? []).at(pending.current);
    pending.current = -1;
    row?.querySelector<HTMLElement>("button")?.focus();
  }, [isOpen, listRef]);
  return remember;
}

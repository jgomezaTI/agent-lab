import { useEffect, type RefObject } from "react";

/** Writes whether a scroller is at its top and bottom edge (exported for tests). */
export function markScrollEdges(body: HTMLElement, target: HTMLElement): void {
  const isTop = body.scrollTop <= 0;
  const isBottom = body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
  target.setAttribute("data-scroll-top", String(isTop));
  target.setAttribute("data-scroll-bottom", String(isBottom));
}

/**
 * Spec 022 FR-005: marks the dialog content with data-scroll-top/data-scroll-bottom so the header and footer show their
 * 1 px edge only while the body is scrolled away from them. jsdom has no ResizeObserver: guarded.
 */
export function useScrollEdges(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const body = ref.current;
    if (body === null) return undefined;
    const content = body.closest<HTMLElement>("[role='dialog']");
    if (content === null) return undefined;
    const update = (): void => { markScrollEdges(body, content); };
    update();
    body.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(body);
    return () => {
      body.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [ref]);
}

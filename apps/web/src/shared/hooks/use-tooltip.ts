import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const HOVER_DELAY_MS = 400;
const GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;
const HALF = 2;

export interface TooltipVisibility {
  readonly isOpen: boolean;
  readonly showNow: () => void;
  readonly scheduleShow: () => void;
  readonly hide: () => void;
}

/** Visibility of a tooltip: hover opens after 400 ms, focus opens at once, hide cancels a pending open. Timers are cleared on unmount. */
export function useTooltipVisibility(): TooltipVisibility {
  const [isOpen, setIsOpen] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = (): void => {
    if (timerRef.current === null) return;
    window.clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  useEffect(() => clearTimer, []);

  return {
    isOpen,
    showNow: () => {
      clearTimer();
      setIsOpen(true);
    },
    scheduleShow: () => {
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setIsOpen(true);
      }, HOVER_DELAY_MS);
    },
    hide: () => {
      clearTimer();
      setIsOpen(false);
    },
  };
}

/** While the tooltip is open, Escape, scroll and resize close it without blocking dialog Escape handling or moving focus. */
export function useTooltipDismiss(isOpen: boolean, hide: () => void): void {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      hide();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [isOpen, hide]);
}

/** Places the tooltip above its trigger (below if it would leave the viewport) through the CSSOM, so no inline style attribute is emitted. */
export interface TooltipPositionInput {
  readonly isOpen: boolean;
  readonly label: string;
  readonly wrapRef: RefObject<HTMLSpanElement | null>;
  readonly tipRef: RefObject<HTMLSpanElement | null>;
}

export function useTooltipPosition({ isOpen, label, wrapRef, tipRef }: TooltipPositionInput): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    const wrap = wrapRef.current;
    const tip = tipRef.current;
    if (wrap === null || tip === null) return;
    const rect = wrap.getBoundingClientRect();
    const tipRect = tip.getBoundingClientRect();
    let top = rect.top - tipRect.height - GAP_PX;
    if (top < VIEWPORT_MARGIN_PX) top = rect.bottom + GAP_PX;
    const centeredLeft = rect.left + rect.width / HALF - tipRect.width / HALF;
    const maxLeft = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - tipRect.width - VIEWPORT_MARGIN_PX);
    const left = Math.min(Math.max(centeredLeft, VIEWPORT_MARGIN_PX), maxLeft);
    tip.style.setProperty("top", `${String(Math.round(top))}px`);
    tip.style.setProperty("left", `${String(Math.round(left))}px`);
  }, [isOpen, label, wrapRef, tipRef]);
}

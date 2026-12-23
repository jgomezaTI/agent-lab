import { cloneElement, useId, useRef, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { useTooltipDismiss, useTooltipPosition, useTooltipVisibility } from "../hooks/use-tooltip";

export interface TooltipProps {
  readonly label: string;
  readonly children: ReactElement<{ readonly "aria-describedby"?: string | undefined }>;
}

/**
 * Dependency-free, strict-CSP-safe Tooltip (spec 026 D-5(a), FR-034, FR-035, FR-051).
 * Portals to document.body and positions via CSSOM (style.setProperty) with zero inline style attributes.
 */
export function Tooltip({ label, children }: TooltipProps): ReactElement {
  const tooltipId = useId();
  const { isOpen, showNow, scheduleShow, hide } = useTooltipVisibility();
  const triggerWrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  useTooltipDismiss(isOpen, hide);
  useTooltipPosition({ isOpen, label, wrapRef: triggerWrapRef, tipRef });

  const existingDescribedBy = children.props["aria-describedby"];
  const described = isOpen
    ? [existingDescribedBy, tooltipId].filter((part): part is string => part !== undefined && part.length > 0).join(" ")
    : existingDescribedBy;
  const trigger = cloneElement(children, { "aria-describedby": described });

  return (
    <span
      ref={triggerWrapRef}
      className="inline-flex"
      onMouseEnter={scheduleShow}
      onMouseLeave={hide}
      onPointerDown={hide}
      onFocus={showNow}
      onBlur={hide}
    >
      {trigger}
      {isOpen && typeof document !== "undefined"
        ? createPortal(
            <span
              ref={tipRef}
              id={tooltipId}
              role="tooltip"
              className="pointer-events-none fixed z-50 whitespace-nowrap rounded-md bg-popover px-2 py-1 text-xs text-popover-foreground shadow-popover"
            >
              {label}
            </span>,
            document.querySelector("main") ?? document.body,
          )
        : null}
    </span>
  );
}

import type { ReactElement, ReactNode } from "react";
import { Icon, type IconName } from "../../icons";

export interface EmptyStateProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ReactNode;
  /** "muted" is the default panel; "plain" drops the background for a state inside another surface. */
  readonly surface?: "muted" | "plain";
  /** Central icon shown in the pill; "search" for a filtered list (spec 021 FR-012). */
  readonly icon?: IconName;
}

const MUTED = "flex flex-col items-center gap-4 rounded-lg bg-muted/50 px-6 py-12 text-center";
const PLAIN = "flex flex-col items-center gap-4 px-6 py-8 text-center";
const PILL = "inline-flex size-8 items-center justify-center rounded-lg bg-card text-muted-foreground shadow-card";

/**
 * Designed empty state (spec 020 FR-006, spec 021 FR-012): a 32 px card pill holding one 16 px central icon (muted, hidden from
 * assistive technology), a short title, one guiding sentence and, when the user may act, one 36 px action. No frame, no image.
 */
export function EmptyState({ title, description, action = null, surface = "muted", icon = "inbox" }: EmptyStateProps): ReactElement {
  return (
    <div className={surface === "muted" ? MUTED : PLAIN}>
      <span aria-hidden="true" data-empty-icon="" className={PILL}>
        <Icon name={icon} />
      </span>
      <div className="flex max-w-[52ch] flex-col gap-1">
        <p className="text-sm font-semibold leading-5 text-foreground">{title}</p>
        <p className="text-sm leading-5 text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

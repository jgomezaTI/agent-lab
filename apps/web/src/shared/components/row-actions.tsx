import { Button } from "@agentlab/ui/components/button";
import { useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Icon, type IconName } from "../../icons";
import { Tooltip } from "./tooltip";

export interface RowAction {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  /** Receives this action's icon button so dialogs/modals can return focus directly to it on close (026 DV-3). */
  readonly onSelect: (trigger: HTMLElement | null) => void;
  readonly isDestructive?: boolean;
  /** While true, shows a spinning loader, sets aria-busy/aria-disabled and ignores extra clicks (026 FR-038). */
  readonly isPending?: boolean;
  /** Kept for compatibility with callers; icon buttons pass their own button ref directly. */
  readonly shouldMoveFocus?: boolean;
}

const DESTRUCTIVE_CLASSES =
  "text-muted-foreground hover:bg-danger/10 hover:text-danger focus-visible:text-danger";

function RowActionButton({
  action,
  rowName,
}: {
  readonly action: RowAction;
  readonly rowName: string;
}): ReactElement {
  const { t } = useTranslation();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isBusy = action.isPending === true;

  return (
    <Tooltip label={action.label}>
      <Button
        ref={buttonRef}
        type="button"
        variant="ghost"
        size="icon"
        className={`size-8 rounded-md ${action.isDestructive === true ? DESTRUCTIVE_CLASSES : "text-muted-foreground hover:text-foreground"}`}
        aria-label={t("rowActions.item", { action: action.label, name: rowName })}
        aria-disabled={isBusy ? "true" : undefined}
        aria-busy={isBusy ? "true" : undefined}
        onClick={() => {
          if (isBusy) return;
          action.onSelect(buttonRef.current);
        }}
      >
        {isBusy ? (
          <Icon name="loader" className="animate-spin motion-reduce:animate-none" />
        ) : (
          <Icon name={action.icon} />
        )}
      </Button>
    </Tooltip>
  );
}

/** Direct icon buttons per row with tooltip (spec 026 DV-2, FR-031..FR-041). */
export function RowActions({
  name,
  actions,
}: {
  readonly name: string;
  readonly actions: readonly RowAction[];
}): ReactElement | null {
  const { t } = useTranslation();
  if (actions.length === 0) return null;
  const regular = actions.filter((action) => action.isDestructive !== true);
  const destructive = actions.filter((action) => action.isDestructive === true);
  const ordered = [...regular, ...destructive];
  return (
    <div role="group" aria-label={t("rowActions.group", { name })} className="inline-flex items-center justify-end gap-1">
      {ordered.map((action) => (
        <RowActionButton key={action.id} action={action} rowName={name} />
      ))}
    </div>
  );
}

import { Button } from "@agentlab/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@agentlab/ui/components/dropdown-menu";
import { useRef, type ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface RowAction {
  readonly id: string;
  readonly label: string;
  /** Receives the row's "..." button so an action that opens a section can hand focus back to it on close. */
  readonly onSelect: (trigger: HTMLElement | null) => void;
  readonly isDestructive?: boolean;
  /** The action moves focus itself (opens a section): it runs once the menu has closed, and the menu does not return focus to its button. */
  readonly shouldMoveFocus?: boolean;
}

/** "..." menu per row (spec 019 AC-05): 36 px trigger, only allowed actions, destructive ones last after a separator. */
export function RowActions({ name, actions }: { readonly name: string; readonly actions: readonly RowAction[] }): ReactElement | null {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pending = useRef<RowAction | null>(null);
  if (actions.length === 0) return null;
  /** A focus-moving action waits for the menu to finish closing: its focus trap would pull focus back otherwise. */
  const select = (action: RowAction): void => {
    if (action.shouldMoveFocus === true) pending.current = action;
    else action.onSelect(triggerRef.current);
  };
  const regular = actions.filter((action) => action.isDestructive !== true);
  const destructive = actions.filter((action) => action.isDestructive === true);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} type="button" variant="ghost" size="icon" aria-label={t("rowActions.label", { name })}>
          {t("rowActions.more")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          const action = pending.current;
          pending.current = null;
          if (action === null) return;
          event.preventDefault();
          action.onSelect(triggerRef.current);
        }}
      >
        {regular.map((action) => (
          <DropdownMenuItem key={action.id} onSelect={() => { select(action); }}>
            {action.label}
          </DropdownMenuItem>
        ))}
        {regular.length > 0 && destructive.length > 0 ? <DropdownMenuSeparator /> : null}
        {destructive.map((action) => (
          <DropdownMenuItem key={action.id} className="text-danger" onSelect={() => { select(action); }}>
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

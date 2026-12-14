import { Button } from "@agentlab/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@agentlab/ui/components/dropdown-menu";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface RowAction {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly isDestructive?: boolean;
}

/** "..." menu per row (spec 019 AC-05): 36 px trigger, only allowed actions, destructive ones last after a separator. */
export function RowActions({ name, actions }: { readonly name: string; readonly actions: readonly RowAction[] }): ReactElement | null {
  const { t } = useTranslation();
  if (actions.length === 0) return null;
  const regular = actions.filter((action) => action.isDestructive !== true);
  const destructive = actions.filter((action) => action.isDestructive === true);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={t("rowActions.label", { name })}>
          {t("rowActions.more")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {regular.map((action) => (
          <DropdownMenuItem key={action.id} onSelect={action.onSelect}>
            {action.label}
          </DropdownMenuItem>
        ))}
        {regular.length > 0 && destructive.length > 0 ? <DropdownMenuSeparator /> : null}
        {destructive.map((action) => (
          <DropdownMenuItem key={action.id} className="text-danger" onSelect={action.onSelect}>
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

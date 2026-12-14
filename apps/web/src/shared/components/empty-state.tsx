import type { ReactElement, ReactNode } from "react";

/** One plain sentence and, when allowed, the action that fills the list (spec 019 AC-07). No icon. */
export function EmptyState({ message, action = null }: { readonly message: string; readonly action?: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6">
      <p className="text-sm text-muted-foreground">{message}</p>
      {action}
    </div>
  );
}

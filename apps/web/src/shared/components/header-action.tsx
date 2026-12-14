import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";

const FIELD = "input, select, textarea";

/** Brings the page's existing create form into view and focuses its first field (018 T028; 019 replaces the target). */
export function focusSection(targetId: string): void {
  const section = document.getElementById(targetId);
  if (section === null) return;
  section.scrollIntoView({ block: "start" });
  section.querySelector<HTMLElement>(FIELD)?.focus();
}

export function HeaderAction({ label, targetId }: { readonly label: string; readonly targetId: string }): ReactElement {
  return (
    <Button type="button" aria-controls={targetId} onClick={() => {
      focusSection(targetId);
    }}>
      {label}
    </Button>
  );
}

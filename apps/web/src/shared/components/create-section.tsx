import { Button } from "@agentlab/ui/components/button";
import { useId, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { CreateSectionState } from "../hooks/use-create-section";

export function CreateTrigger({ section, label, variant = "default" }: { readonly section: CreateSectionState; readonly label: string; readonly variant?: "default" | "outline" }): ReactElement {
  return (
    <Button
      type="button"
      variant={variant}
      aria-expanded={section.isOpen}
      aria-controls={section.id}
      onClick={(event) => {
        section.open(event.currentTarget);
      }}
    >
      {label}
    </Button>
  );
}

/** Inline creation section above its list (spec 019 D-7). Collapsed content stays mounted with `hidden`. */
export function CreateSection({ section, title, children }: { readonly section: CreateSectionState; readonly title: string; readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const headingId = useId();
  return (
    <section id={section.id} aria-labelledby={headingId} hidden={!section.isOpen} className="flex max-w-[640px] flex-col gap-4 rounded-lg border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={section.close}>
          {t("createSection.hide")}
        </Button>
      </div>
      {children}
    </section>
  );
}

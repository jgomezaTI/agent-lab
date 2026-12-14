import { Button } from "@agentlab/ui/components/button";
import { useCallback, useId, useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CreatedAnnouncer, type CreateSectionState } from "../hooks/use-create-section";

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

/**
 * Inline creation section above its list (spec 019 D-7, FR-008). Collapsed content stays mounted with
 * `hidden`; "Ocultar" keeps the values, "Cancelar" remounts the form (clean values) and closes, and a
 * successful save is announced in a polite status line.
 */
export function CreateSection({ section, title, children }: { readonly section: CreateSectionState; readonly title: string; readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const headingId = useId();
  const [revision, setRevision] = useState(0);
  const [isSaved, setIsSaved] = useState(false);
  const announce = useCallback(() => { setIsSaved(true); }, []);
  const cancel = (): void => {
    setRevision((value) => value + 1);
    setIsSaved(false);
    section.close();
  };
  return (
    <section id={section.id} aria-labelledby={headingId} hidden={!section.isOpen} className="flex max-w-[640px] flex-col gap-6 rounded-lg border border-border bg-card p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold">
          {title}
        </h2>
        <Button type="button" variant="ghost" size="sm" onClick={section.close}>
          {t("createSection.hide")}
        </Button>
      </div>
      <CreatedAnnouncer.Provider value={announce}>
        <div key={revision} className="contents">{children}</div>
      </CreatedAnnouncer.Provider>
      <div className="flex min-h-8 items-center justify-between gap-4">
        <p role="status" className="text-sm text-muted-foreground">
          {isSaved ? t("createSection.saved") : ""}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={cancel}>
          {t("createSection.cancel")}
        </Button>
      </div>
    </section>
  );
}

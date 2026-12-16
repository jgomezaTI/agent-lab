import { Button } from "@agentlab/ui/components/button";
import { useCallback, useId, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CreatedAnnouncer, CreateSectionContext, type CreateSectionState } from "../hooks/use-create-section";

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
 * `hidden`; "Ocultar" keeps the values. The form's `FormActions` row puts "Cancelar" next to the submit
 * button and the polite saved message after them (review B3); "Cancelar" remounts the form (clean values) and closes.
 */
export function CreateSection({ section, title, children }: { readonly section: CreateSectionState; readonly title: string; readonly children: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const headingId = useId();
  const [revision, setRevision] = useState(0);
  const [isSaved, setIsSaved] = useState(false);
  const announce = useCallback(() => { setIsSaved(true); }, []);
  const { close } = section;
  const cancel = useCallback((): void => {
    setRevision((value) => value + 1);
    setIsSaved(false);
    close();
  }, [close]);
  const controls = useMemo(() => ({ cancel, isSaved }), [cancel, isSaved]);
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
      <CreateSectionContext.Provider value={controls}>
        <CreatedAnnouncer.Provider value={announce}>
          <div key={revision} className="contents">{children}</div>
        </CreatedAnnouncer.Provider>
      </CreateSectionContext.Provider>
    </section>
  );
}

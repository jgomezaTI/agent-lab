import { Button } from "@agentlab/ui/components/button";
import { useCallback, useId, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useToast } from "../hooks/use-toast";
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

/** What a section creates; one copy key each so the toast agrees in gender ("Cliente creado", "Conexión creada"). */
export type CreatedEntity = "customer" | "product" | "repository" | "secret" | "connection" | "rule" | "proposal" | "knowledgeServer";

const CREATED: Readonly<Record<CreatedEntity, { readonly i18nKey: string }>> = {
  customer: { i18nKey: "toast.created.customer" },
  product: { i18nKey: "toast.created.product" },
  repository: { i18nKey: "toast.created.repository" },
  secret: { i18nKey: "toast.created.secret" },
  connection: { i18nKey: "toast.created.connection" },
  rule: { i18nKey: "toast.created.rule" },
  proposal: { i18nKey: "toast.created.proposal" },
  knowledgeServer: { i18nKey: "toast.created.knowledgeServer" },
};

interface CreateSectionProps {
  readonly section: CreateSectionState;
  readonly title: string;
  readonly entity: CreatedEntity;
  readonly children: ReactNode;
}

/**
 * Inline creation section above its list (spec 019 D-7, FR-008). Collapsed content stays mounted with
 * `hidden`; "Ocultar" keeps the values. The form's `FormActions` row puts "Cancelar" next to the submit
 * button (review B3); "Cancelar" remounts the form (clean values) and closes. A save raises the entity's success toast
 * (spec 021 FR-022, DV-4) instead of the old saved status line.
 */
export function CreateSection({ section, title, entity, children }: CreateSectionProps): ReactElement {
  const { t } = useTranslation();
  const toast = useToast();
  const headingId = useId();
  const [revision, setRevision] = useState(0);
  const created = t(CREATED[entity].i18nKey);
  const announce = useCallback(() => { toast.success(created); }, [toast, created]);
  const { close } = section;
  const cancel = useCallback((): void => {
    setRevision((value) => value + 1);
    close();
  }, [close]);
  const controls = useMemo(() => ({ cancel }), [cancel]);
  return (
    <section id={section.id} aria-labelledby={headingId} hidden={!section.isOpen} className="flex max-w-[640px] flex-col gap-6 rounded-lg bg-card shadow-card p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 id={headingId} className="text-base font-semibold leading-6 tracking-title">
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

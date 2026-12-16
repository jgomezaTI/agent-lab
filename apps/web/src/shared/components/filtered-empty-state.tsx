import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "./empty-state";

/** A filtered list with no rows: the same state as an empty list plus the way out, "Limpiar filtros" (spec 020 FR-006). */
export function FilteredEmptyState({ onClear }: { readonly onClear: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon="search"
      title={t("empty.filteredTitle")}
      description={t("empty.filtered")}
      action={<Button type="button" variant="outline" onClick={onClear}>{t("filters.clear")}</Button>}
    />
  );
}

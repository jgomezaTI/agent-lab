import { Button } from "@agentlab/ui/components/button";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

/** "No disponible" + "Reintentar" for one dashboard block (spec 018 FR-008). */
export function UnavailableRetry({ onRetry }: { readonly onRetry: () => void }): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-sm text-muted-foreground">{t("dashboard.unavailable")}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t("dashboard.retry")}
      </Button>
    </div>
  );
}

import { Button } from "@agentlab/ui/components/button";
import { useId, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Label, NativeSelect } from "./form-fields";

export interface FilterOption {
  readonly value: string;
  readonly label: string;
}

export interface FilterField {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly FilterOption[];
}

function FilterSelect({ field, onChange }: { readonly field: FilterField; readonly onChange: (id: string, value: string) => void }): ReactElement {
  const { t } = useTranslation();
  const selectId = useId();
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={selectId}>{field.label}</Label>
      <NativeSelect id={selectId} value={field.value} onChange={(event) => { onChange(field.id, event.target.value); }}>
        <option value="">{t("common.all")}</option>
        {field.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** Visible filters with labels, "Limpiar filtros" only when one is active, and the count line (spec 019 AC-03). */
export function FilterBar({ fields, onChange, onClear, count }: { readonly fields: readonly FilterField[]; readonly onChange: (id: string, value: string) => void; readonly onClear: () => void; readonly count: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const isActive = fields.some((field) => field.value !== "");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-3">
        {fields.map((field) => (
          <FilterSelect key={field.id} field={field} onChange={onChange} />
        ))}
        {isActive ? (
          <Button type="button" variant="ghost" onClick={onClear}>
            {t("filters.clear")}
          </Button>
        ) : null}
      </div>
      {count}
    </div>
  );
}

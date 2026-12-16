import { Button } from "@agentlab/ui/components/button";
import { useId, type ReactElement, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Input, Label, NativeSelect } from "./form-fields";

interface FilterOption {
  readonly value: string;
  readonly label: string;
}

export interface FilterField {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly options: readonly FilterOption[];
  /** False when the list has no "all" choice (a work queue); the field then never counts as an active filter. */
  readonly hasAll?: boolean;
}

interface FilterSearch {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

const LABEL_CLASS = "text-[13px] font-medium leading-4 text-muted-foreground";

function FilterSelect({ field, onChange }: { readonly field: FilterField; readonly onChange: (id: string, value: string) => void }): ReactElement {
  const { t } = useTranslation();
  const selectId = useId();
  return (
    <div className="flex w-full flex-col gap-1 sm:w-56">
      <Label htmlFor={selectId} className={LABEL_CLASS}>{field.label}</Label>
      <NativeSelect id={selectId} className="h-9 w-full" value={field.value} onChange={(event) => { onChange(field.id, event.target.value); }}>
        {field.hasAll === false ? null : <option value="">{t("common.all")}</option>}
        {field.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

function FilterSearchField({ search }: { readonly search: FilterSearch }): ReactElement {
  const inputId = useId();
  return (
    <div className="flex w-full flex-col gap-1 sm:w-64">
      <Label htmlFor={inputId} className={LABEL_CLASS}>{search.label}</Label>
      <Input id={inputId} type="search" value={search.value} onChange={(event) => { search.onChange(event.target.value); }} />
    </div>
  );
}

export interface FilterBarProps {
  readonly fields: readonly FilterField[];
  readonly search?: FilterSearch;
  readonly onChange: (id: string, value: string) => void;
  readonly onClear: () => void;
  readonly count?: ReactNode;
}

/**
 * The toolbar of every list (spec 019 AC-03, spec 020 FR-005): label above each 36 px control, 4 px apart, fields 224 px
 * (search 256 px) wide from 640 px and full width below, 16 px apart; "Limpiar filtros" appears only while a filter is active.
 */
export function FilterBar({ fields, search, onChange, onClear, count = null }: FilterBarProps): ReactElement {
  const { t } = useTranslation();
  const isActive = fields.some((field) => field.hasAll !== false && field.value !== "") || (search !== undefined && search.value !== "");
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-4">
        {search === undefined ? null : <FilterSearchField search={search} />}
        {fields.map((field) => (
          <FilterSelect key={field.id} field={field} onChange={onChange} />
        ))}
        {isActive ? (
          <Button type="button" variant="ghost" className="h-9 self-start text-muted-foreground sm:self-end" onClick={onClear}>
            {t("filters.clear")}
          </Button>
        ) : null}
      </div>
      {count === null ? null : <div className="text-[13px] leading-5 text-muted-foreground sm:pb-2">{count}</div>}
    </div>
  );
}

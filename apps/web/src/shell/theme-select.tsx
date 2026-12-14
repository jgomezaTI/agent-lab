import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { THEMES, type Theme } from "../shared/theme/ui-preferences";

const THEME_LABELS: Readonly<Record<Theme, { readonly i18nKey: string }>> = {
  light: { i18nKey: "shell.theme.light" },
  dark: { i18nKey: "shell.theme.dark" },
  system: { i18nKey: "shell.theme.system" },
};

const OPTION_CLASS =
  "flex h-7 cursor-pointer items-center justify-center rounded-[5px] text-[13px] text-muted-foreground transition-colors peer-checked:bg-muted peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-ring";

/**
 * Segmented control built on native radios (a radiogroup): arrow keys move and select, Tab enters and
 * leaves the group, and screen readers announce "Tema" plus the option, with no custom key handling.
 */
export function ThemeSelect({ theme, onChange }: { readonly theme: Theme; readonly onChange: (next: Theme) => void }): ReactElement {
  const { t } = useTranslation();
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-[13px] text-muted-foreground">{t("shell.theme.label")}</legend>
      <div className="grid grid-cols-3 gap-0.5 rounded-md border border-border bg-background p-0.5">
        {THEMES.map((value) => (
          <div key={value}>
            <input
              id={name + value}
              type="radio"
              name={name}
              value={value}
              checked={theme === value}
              className="peer sr-only"
              onChange={() => {
                onChange(value);
              }}
            />
            <label htmlFor={name + value} className={OPTION_CLASS}>
              {t(THEME_LABELS[value].i18nKey)}
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  );
}

import { NativeSelect } from "@agentlab/ui/components/native-select";
import { useId, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { THEMES, type Theme } from "../shared/theme/ui-preferences";

const THEME_LABELS: Readonly<Record<Theme, { readonly i18nKey: string }>> = {
  light: { i18nKey: "shell.theme.light" },
  dark: { i18nKey: "shell.theme.dark" },
  system: { i18nKey: "shell.theme.system" },
};

function isTheme(value: string): value is Theme {
  return (THEMES as readonly string[]).includes(value);
}

/** Native select: fully keyboard and screen-reader accessible without custom key handling. */
export function ThemeSelect({ theme, onChange }: { readonly theme: Theme; readonly onChange: (next: Theme) => void }): ReactElement {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[13px] text-muted-foreground">
        {t("shell.theme.label")}
      </label>
      <NativeSelect
        id={id}
        value={theme}
        onChange={(event) => {
          if (isTheme(event.target.value)) onChange(event.target.value);
        }}
      >
        {THEMES.map((value) => (
          <option key={value} value={value}>
            {t(THEME_LABELS[value].i18nKey)}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

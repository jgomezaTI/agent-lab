import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";

/** Contract messages are i18n keys (e.g. `repos.validation.sameBranch`); anything else falls back to a generic text. */
export function FieldError({ message }: { readonly message: string | undefined }): ReactElement | null {
  const { t, i18n } = useTranslation();
  if (message === undefined) return null;
  return <p role="alert">{i18n.exists(message) ? t(message) : t("form.invalid")}</p>;
}

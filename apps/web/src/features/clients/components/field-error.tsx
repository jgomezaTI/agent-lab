import type { AriaAttributes, ReactElement } from "react";
import { useTranslation } from "react-i18next";

export interface FieldErrorProps {
  readonly id?: string | undefined;
  readonly message: string | undefined;
}

export function errMsg(
  errors: Readonly<Record<string, { readonly message?: unknown } | undefined>>,
  key: string,
): string | undefined {
  const value = errors[key]?.message;
  return typeof value === "string" ? value : undefined;
}

export function fieldAriaProps(
  id: string,
  message: string | undefined,
  hintId?: string,
): Pick<AriaAttributes, "aria-invalid" | "aria-describedby"> {
  const errId = message === undefined ? undefined : `${id}-err`;
  const parts = [hintId, errId].filter((part): part is string => part !== undefined);
  return {
    "aria-invalid": message !== undefined,
    "aria-describedby": parts.length > 0 ? parts.join(" ") : undefined,
  };
}

/** Contract messages are i18n keys (e.g. `repos.validation.sameBranch`); anything else falls back to a generic text. */
export function FieldError({ id, message }: FieldErrorProps): ReactElement | null {
  const { t, i18n } = useTranslation();
  if (message === undefined) return null;
  return <p id={id} role="alert" className="text-[13px] text-danger">{i18n.exists(message) ? t(message) : t("form.invalid")}</p>;
}

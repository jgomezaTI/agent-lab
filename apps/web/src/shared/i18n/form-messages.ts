/** Root form errors are stored as i18n keys and rendered through FieldError. */
export const FORM_MESSAGES = {
  saveFailed: { i18nKey: "form.saveFailed" },
  invalidCredentials: { i18nKey: "auth.invalidCredentials" },
} as const;

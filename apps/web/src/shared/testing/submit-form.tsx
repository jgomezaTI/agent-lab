import type { BaseSyntheticEvent, ReactElement } from "react";

/** Button label of SubmitForm, for tests that click it. */
export const SUBMIT_LABEL = "Guardar";

/**
 * Minimal create form for submit-hook tests (spec 021 AC-16): a real submit button and the inline root error as an alert,
 * the same user path the feature forms render.
 */
export function SubmitForm({ onSubmit, error }: { readonly onSubmit: (event?: BaseSyntheticEvent) => Promise<unknown>; readonly error: string | undefined }): ReactElement {
  return (
    <form onSubmit={(event) => void onSubmit(event)}>
      <button type="submit">{SUBMIT_LABEL}</button>
      {error === undefined ? null : <p role="alert">{error}</p>}
    </form>
  );
}

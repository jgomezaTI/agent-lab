import { useRef, type BaseSyntheticEvent } from "react";
import type { DefaultValues, FieldValues, UseFormReturn } from "react-hook-form";
import { problemKey } from "../components/problem-message";
import { useFormDialogControls } from "./use-form-dialog";

export interface ModalSubmitOptions<T extends FieldValues, R> {
  /** Values the form returns to after a save (clears a secret before the form unmounts). */
  readonly defaults?: DefaultValues<T> | undefined;
  /** A form's own failure copy; falls back to the shared problem mapping (FR-013). */
  readonly failureKey?: ((error: unknown) => string) | undefined;
  /** Runs after the dialog closed on success (F8 opens the new proposal). */
  readonly onSaved?: ((result: R) => void) | undefined;
}

/**
 * Submit lifecycle shared by the form dialogs (spec 022 FR-011..FR-014), replacing the two per-feature submit helpers of the inline sections:
 * one request per submit (a second click or Enter while pending is ignored), busy while it runs, on success reset,
 * close and raise the success toast after the close; on failure keep the dialog open with the values and an inline
 * error, and no failure toast (DV-4).
 */
export function useModalSubmit<T extends FieldValues, R, O extends FieldValues = T>(
  form: UseFormReturn<T, unknown, O>,
  save: (values: O) => Promise<R>,
  options: ModalSubmitOptions<T, R> = {},
): (event?: BaseSyntheticEvent) => Promise<void> {
  const controls = useFormDialogControls();
  const inFlight = useRef(false);
  const { defaults, failureKey, onSaved } = options;
  const submit = form.handleSubmit(async (values) => {
    controls?.setBusy(true);
    await save(values)
      .then((result) => {
        form.reset(defaults);
        // With a Back/Forward held during the save (D-10) the dialog navigates away instead: onSaved is skipped.
        const isNavigating = controls?.saved() === true;
        if (!isNavigating) onSaved?.(result);
      })
      .catch((error: unknown) => {
        form.setError("root", { message: failureKey?.(error) ?? problemKey(error) });
        controls?.failed();
      })
      .finally(() => {
        controls?.setBusy(false);
      });
  });
  return async (event?: BaseSyntheticEvent): Promise<void> => {
    if (inFlight.current) {
      event?.preventDefault();
      return;
    }
    inFlight.current = true;
    try {
      await submit(event);
    } finally {
      inFlight.current = false;
    }
  };
}

/** Ctrl+Enter or Cmd+Enter submits from a textarea (F8, FR-011); plain Enter adds a line. */
export function isCtrlEnter(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey">): boolean {
  return event.key === "Enter" && (event.ctrlKey || event.metaKey);
}

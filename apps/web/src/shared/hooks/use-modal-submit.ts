import type { ProblemFieldError } from "@agentlab/contracts/problem";
import { useRef, type BaseSyntheticEvent } from "react";
import type { DefaultValues, FieldPath, FieldValues, UseFormReturn } from "react-hook-form";
import { ApiError } from "../api/http";
import { problemKey } from "../components/problem-message";
import { useFormDialogControls } from "./use-form-dialog";

const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;

interface ConflictFieldMapping<T extends FieldValues> {
  readonly field: FieldPath<T>;
  readonly messageKey: string;
}

export interface ModalSubmitOptions<T extends FieldValues, R> {
  /** Values the form returns to after a save (clears a secret before the form unmounts). */
  readonly defaults?: DefaultValues<T> | undefined;
  /** A form's own failure copy; falls back to the shared problem mapping (FR-013). */
  readonly failureKey?: ((error: unknown) => string) | undefined;
  /** Visible field paths in DOM order so 422 errors[] map directly to fields and focus the first (026 FR-013). */
  readonly fieldNames?: readonly FieldPath<T>[] | undefined;
  /** Optional translator from a server 422 field error to an i18n key. */
  readonly translateFieldError?: ((error: ProblemFieldError) => string) | undefined;
  /** Optional 409 duplicate mapping to the identifying field (e.g. slug, name). */
  readonly conflictField?: ConflictFieldMapping<T> | undefined;
  /** Runs after the dialog closed on success (F8 opens the new proposal). */
  readonly onSaved?: ((result: R) => void) | undefined;
}

function applyFieldErrors<T extends FieldValues, R, O extends FieldValues>(
  form: UseFormReturn<T, unknown, O>,
  serverErrors: readonly ProblemFieldError[],
  options: ModalSubmitOptions<T, R>,
): boolean {
  const { fieldNames, translateFieldError } = options;
  if (serverErrors.length === 0 || fieldNames === undefined || fieldNames.length === 0) return false;
  const allowed = new Set<string>(fieldNames);
  const matched = new Set<FieldPath<T>>();
  let hasUnmatched = false;
  for (const item of serverErrors) {
    if (!allowed.has(item.path)) {
      hasUnmatched = true;
      continue;
    }
    const path = item.path as FieldPath<T>;
    matched.add(path);
    form.setError(path, { type: "server", message: translateFieldError?.(item) ?? item.message });
  }
  const firstInOrder = fieldNames.find((name) => matched.has(name));
  if (firstInOrder !== undefined) form.setFocus(firstInOrder);
  return matched.size > 0 && !hasUnmatched;
}

function applyServerError<T extends FieldValues, R, O extends FieldValues>(
  form: UseFormReturn<T, unknown, O>,
  error: unknown,
  options: ModalSubmitOptions<T, R>,
): void {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === HTTP_UNPROCESSABLE && applyFieldErrors(form, (error as ApiError).problem?.errors ?? [], options)) return;
  const conflict = status === HTTP_CONFLICT ? options.conflictField : undefined;
  if (conflict !== undefined) {
    form.setError(conflict.field, { type: "server", message: conflict.messageKey });
    form.setFocus(conflict.field);
    return;
  }
  form.setError("root", { message: options.failureKey?.(error) ?? problemKey(error) });
}

/**
 * Submit lifecycle shared by the form dialogs (spec 022 FR-011..FR-014, spec 026 FR-013):
 * one request per submit, busy while running, on success reset/close/toast; on failure keep open
 * with field-level 422 mapping or root error.
 */
export function useModalSubmit<T extends FieldValues, R, O extends FieldValues = T>(
  form: UseFormReturn<T, unknown, O>,
  save: (values: O) => Promise<R>,
  options: ModalSubmitOptions<T, R> = {},
): (event?: BaseSyntheticEvent) => Promise<void> {
  const controls = useFormDialogControls();
  const inFlight = useRef(false);
  const { defaults, onSaved } = options;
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
        applyServerError(form, error, options);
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

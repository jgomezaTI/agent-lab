import { Label } from "@agentlab/ui/components/label";
import type { ReactElement, ReactNode } from "react";

function describedBy(helpId?: string, errorId?: string): string | undefined {
  const ids = [helpId, errorId].filter((value): value is string => value !== undefined && value.length > 0);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function fieldHintId(id: string): string {
  return `${id}-hint`;
}

function fieldErrorId(id: string): string {
  return `${id}-error`;
}

export type FieldControlA11y = { readonly id: string } & Partial<Record<"aria-invalid", true>> & Partial<Record<"aria-describedby", string>>;

export function fieldControlProps(
  id: string,
  state: { readonly hasHint?: boolean; readonly hasError?: boolean },
): FieldControlA11y {
  const hint = state.hasHint === true ? fieldHintId(id) : undefined;
  const err = state.hasError === true ? fieldErrorId(id) : undefined;
  const described = describedBy(hint, err);
  return {
    id,
    ...(state.hasError === true ? { "aria-invalid": true as const } : {}),
    ...(described !== undefined ? { "aria-describedby": described } : {}),
  };
}

export function FieldError({ id, message }: { readonly id?: string | undefined; readonly message?: string | undefined }): ReactElement | null {
  if (message === undefined || message.length === 0) return null;
  return (
    <p id={id} role={id === undefined ? "alert" : undefined} className="text-[13px] leading-5 text-danger">
      {message}
    </p>
  );
}

export interface FieldShellProps {
  readonly id: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}

/** Shared form field wrapper: label, control, permanent format hint and field-specific error (spec 026 FR-008..010). */
export function FieldShell({ id, label, hint, error, children }: FieldShellProps): ReactElement {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint !== undefined && hint.length > 0 ? (
        <p id={fieldHintId(id)} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <FieldError id={fieldErrorId(id)} message={error} />
    </div>
  );
}

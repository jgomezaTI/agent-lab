import { useRef, type BaseSyntheticEvent, type ReactElement, type ReactNode } from "react";
import { useFormDialogControls } from "../hooks/use-form-dialog";
import { useScrollEdges } from "../hooks/use-scroll-edges";

interface ModalFormProps {
  readonly onSubmit: (event?: BaseSyntheticEvent) => Promise<unknown>;
  readonly "aria-label"?: string | undefined;
  readonly children: ReactNode;
}

/** The form of a form dialog (spec 022 FR-006, FR-011): a flex column so the body scrolls and the footer stays fixed. */
export function ModalForm({ onSubmit, children, "aria-label": label }: ModalFormProps): ReactElement {
  return (
    <form noValidate aria-label={label} className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void onSubmit(event)}>
      {children}
    </form>
  );
}

/** The scrolling body (FR-005): the form rhythm without its width cap, busy while saving (FR-012). */
export function FormBody({ children }: { readonly children: ReactNode }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const controls = useFormDialogControls();
  useScrollEdges(ref);
  return (
    <div ref={ref} aria-busy={controls?.isBusy === true} className="form-stack form-dialog-body min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-6">
      {children}
    </div>
  );
}

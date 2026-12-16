import type { ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FormActions, SubmitButton } from "../components/form-actions";
import { FormBody, ModalForm } from "../components/form-body";
import { FormDialog } from "../components/form-dialog";
import { ToastHost } from "../components/toast";
import { useFormDialog, useFormDialogBinding } from "../hooks/use-form-dialog";
import { useModalSubmit } from "../hooks/use-modal-submit";

interface Values { readonly value: string }

/** Labels and behaviour of the one-field modal form used by the shared-hook tests (spec 022). */
export interface ModalFormHarnessProps {
  readonly entity: "customer" | "secret";
  readonly openLabel: string;
  readonly fieldLabel: string;
  readonly submitLabel: string;
  readonly isSecret?: boolean;
  /** Passes the defaults to useModalSubmit so a success resets the field (secret forms). */
  readonly shouldReset?: boolean;
  readonly save: (values: Values) => Promise<string>;
  readonly onSaved?: ((result: string) => void) | undefined;
}

function Fields(props: ModalFormHarnessProps): ReactElement {
  const { t } = useTranslation();
  const form = useForm<Values>({ defaultValues: { value: "" } });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, props.save, props.shouldReset === true ? { defaults: { value: "" }, onSaved: props.onSaved } : { onSaved: props.onSaved });
  const error = form.formState.errors.root?.message;
  return (
    <ModalForm onSubmit={onSubmit}>
      <FormBody>
        <label htmlFor="value">{props.fieldLabel}</label>
        <input id="value" type={props.isSecret === true ? "password" : "text"} {...form.register("value")} />
        {error === undefined ? null : <p role="alert">{t(error)}</p>}
      </FormBody>
      <FormActions>
        <SubmitButton>{props.submitLabel}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

/** A trigger button plus a FormDialog with one field, inside the toast host, as the feature pages render it. */
export function ModalFormHarness(props: ModalFormHarnessProps): ReactElement {
  const dialog = useFormDialog(props.entity);
  return (
    <ToastHost>
      <button type="button" onClick={(event) => { dialog.open(event.currentTarget); }}>{props.openLabel}</button>
      <FormDialog dialog={dialog} title={props.openLabel} size="sm" entity={props.entity}>
        <Fields {...props} />
      </FormDialog>
    </ToastHost>
  );
}

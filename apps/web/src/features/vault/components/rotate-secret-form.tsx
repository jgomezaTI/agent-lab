import { secretRotateSchema, type SecretRotate, type SecretView } from "@agentlab/contracts/vault";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useRotateSecret } from "../api/vault";
import { Input, Label } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

const DEFAULTS: SecretRotate = { value: "" };

/**
 * F5 "Rotar {name}" (spec 022 FR-023, D-6): one write-only field, empty on open and after close (the form unmounts with
 * the dialog); a failure shows the shared problem copy inline (Q4) instead of the old fixed message.
 */
export function RotateSecretForm({ secret }: { readonly secret: SecretView }): ReactElement {
  const { t } = useTranslation();
  const rotate = useRotateSecret();
  const inputId = useId();
  const form = useForm<SecretRotate>({ resolver: zodResolver(secretRotateSchema), defaultValues: DEFAULTS });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, (values: SecretRotate) => rotate.mutateAsync({ id: secret.id, value: values.value }), { defaults: DEFAULTS });
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("vault.rotateTitle", { name: secret.name })} onSubmit={onSubmit}>
      <FormBody>
        <Label htmlFor={inputId}>{t("vault.fields.newValue")}</Label>
        <Input id={inputId} type="password" autoComplete="off" {...form.register("value")} />
        {errors.value === undefined ? null : <p role="alert">{t("form.invalid")}</p>}
        {errors.root?.message === undefined ? null : <p role="alert">{t(errors.root.message)}</p>}
      </FormBody>
      <FormActions>
        <SubmitButton>{t("vault.actions.rotate")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

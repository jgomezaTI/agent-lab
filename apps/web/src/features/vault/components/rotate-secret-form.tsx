import { secretRotateSchema, type SecretRotate, type SecretView } from "@agentlab/contracts/vault";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { Input } from "../../../shared/components/form-fields";
import { resolveFieldError } from "../../../shared/i18n/field-validation";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { useRotateSecret } from "../api/vault";
import { rotateFailureKey } from "../rotate-failure-key";

const DEFAULTS: SecretRotate = { value: "" };
const FIELDS = ["value"] as const;

/** F5 "Rotar {name}" (spec 022 FR-023, spec 026 FR-008..015). */
export function RotateSecretForm({ secret }: { readonly secret: SecretView }): ReactElement {
  const { t } = useTranslation();
  const rotate = useRotateSecret();
  const inputId = useId();
  const form = useForm<SecretRotate>({
    resolver: zodResolver(secretRotateSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(
    form,
    (values: SecretRotate) => rotate.mutateAsync({ id: secret.id, value: values.value }),
    {
      defaults: DEFAULTS,
      fieldNames: FIELDS,
      translateFieldError: () => "validation.secretValue",
      failureKey: rotateFailureKey,
    },
  );
  const { errors } = form.formState;
  const valueError = resolveFieldError(t, errors.value, "validation.secretValue");
  return (
    <ModalForm aria-label={t("vault.rotateTitle", { name: secret.name })} onSubmit={onSubmit}>
      <FormBody>
        <FieldShell id={inputId} label={t("vault.fields.newValue")} error={valueError}>
          <Input
            type="password"
            autoComplete="off"
            {...fieldControlProps(inputId, { hasError: valueError !== undefined })}
            {...form.register("value")}
          />
        </FieldShell>
        <FieldError message={errors.root?.message !== undefined ? t(errors.root.message) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("vault.actions.rotate")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

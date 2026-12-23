import { repositoryUpdateSchema, type RepositoryUpdate, type RepositoryView } from "@agentlab/contracts/clients";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { FieldError, FieldShell } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { NativeSelect } from "../../../shared/components/form-fields";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { usePermission } from "../../auth/index";
import { useCustomerActiveSecrets, useUpdateRepository } from "../api/clients";

interface EditRepositoryFormValues {
  readonly secretRefId: string;
}

/** Modal "Editar repositorio" (spec 026 FR-023, D-6(a)): updates secretRefId via PATCH /api/v1/repositories/:id. */
export function EditRepositoryForm({ repository }: { readonly repository: RepositoryView }): ReactElement {
  const { t } = useTranslation();
  const update = useUpdateRepository();
  const secretId = useId();
  const defaults: EditRepositoryFormValues = { secretRefId: repository.secretRefId ?? "" };
  const form = useForm<EditRepositoryFormValues>({
    defaultValues: defaults,
    mode: "onSubmit",
    reValidateMode: "onChange",
  });
  const canViewSecrets = usePermission("secretos:ver");
  const activeSecrets = (useCustomerActiveSecrets(repository.customerId).data?.items ?? []).filter((secret) => secret.status === "active");
  const missingSecretId = repository.secretRefId !== null && !activeSecrets.some((secret) => secret.id === repository.secretRefId) ? repository.secretRefId : null;
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(
    form,
    (values: EditRepositoryFormValues) => {
      const body: RepositoryUpdate = repositoryUpdateSchema.parse({
        secretRefId: values.secretRefId.length > 0 ? values.secretRefId : null,
      });
      return update.mutateAsync({ id: repository.id, body });
    },
    { defaults },
  );
  const rootMessage = form.formState.errors.root?.message;
  return (
    <ModalForm aria-label={t("repos.edit.title")} onSubmit={onSubmit}>
      <FormBody>
        <p className="truncate font-mono text-xs text-muted-foreground" title={repository.gitUrl}>
          {repository.gitUrl}
        </p>
        <FieldShell
          id={secretId}
          label={t("repos.fields.secretRef")}
          hint={canViewSecrets ? undefined : t("repos.secretRef.noPermissionHint")}
        >
          <NativeSelect id={secretId} disabled={!canViewSecrets} {...form.register("secretRefId")}>
            <option value="">{t("repos.secretRef.public")}</option>
            {missingSecretId !== null ? (
              <option value={missingSecretId}>{t("repos.secretRef.current")}</option>
            ) : null}
            {activeSecrets.map((secret) => (
              <option key={secret.id} value={secret.id}>
                {secret.name}
              </option>
            ))}
          </NativeSelect>
        </FieldShell>
        <FieldError message={rootMessage !== undefined ? t(rootMessage) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("repos.edit.save")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

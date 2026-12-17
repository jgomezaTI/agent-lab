import { customerCreateSchema, type CustomerCreate } from "@agentlab/contracts/clients";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateCustomer } from "../api/clients";
import { FieldError } from "./field-error";
import { Input, Label } from "../../../shared/components/form-fields";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";

const DEFAULTS: CustomerCreate = { slug: "", displayName: "" };

/** F1 "Nuevo cliente" (spec 022 FR-019), rendered inside its FormDialog. */
export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const slugId = useId();
  const nameId = useId();
  const form = useForm<CustomerCreate>({ resolver: zodResolver(customerCreateSchema), defaultValues: DEFAULTS });
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, create.mutateAsync, { defaults: DEFAULTS });
  const { errors } = form.formState;
  return (
    <ModalForm aria-label={t("clients.actions.create")} onSubmit={onSubmit}>
      <FormBody>
        <Label htmlFor={slugId}>{t("clients.fields.slug")}</Label>
        <Input id={slugId} {...form.register("slug")} />
        <FieldError message={errors.slug?.message} />
        <Label htmlFor={nameId}>{t("clients.fields.displayName")}</Label>
        <Input id={nameId} {...form.register("displayName")} />
        <FieldError message={errors.displayName?.message} />
        <FieldError message={errors.root?.message} />
      </FormBody>
      <FormActions>
        <SubmitButton>{t("clients.actions.create")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

import { customerCreateSchema, type CustomerCreate } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateCustomer } from "../api/clients";
import { FieldError } from "./field-error";
import { useCreateSubmit } from "../hooks/use-create-submit";
import { Input, Label } from "../../../shared/components/form-fields";
import { FormActions } from "../../../shared/components/form-actions";

export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const slugId = useId();
  const nameId = useId();
  const form = useForm<CustomerCreate>({ resolver: zodResolver(customerCreateSchema), defaultValues: { slug: "", displayName: "" } });
  const onSubmit = useCreateSubmit(form, create.mutateAsync);
  const { errors } = form.formState;
  return (
    <form aria-label={t("clients.actions.create")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Label htmlFor={slugId}>{t("clients.fields.slug")}</Label>
      <Input id={slugId} {...form.register("slug")} />
      <FieldError message={errors.slug?.message} />
      <Label htmlFor={nameId}>{t("clients.fields.displayName")}</Label>
      <Input id={nameId} {...form.register("displayName")} />
      <FieldError message={errors.displayName?.message} />
      <FieldError message={errors.root?.message} />
      <FormActions>
        <Button type="submit">{t("clients.actions.create")}</Button>
      </FormActions>
    </form>
  );
}

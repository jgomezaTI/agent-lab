import { customerCreateSchema, type CustomerCreate } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateCustomer } from "../api/clients";
import { FieldError } from "./field-error";
import { useCreateSubmit } from "../hooks/use-create-submit";

export function CustomerForm(): ReactElement {
  const { t } = useTranslation();
  const create = useCreateCustomer();
  const slugId = useId();
  const nameId = useId();
  const form = useForm<CustomerCreate>({ resolver: zodResolver(customerCreateSchema), defaultValues: { slug: "", displayName: "" } });
  const onSubmit = useCreateSubmit(form, create.mutateAsync);
  const { errors } = form.formState;
  return (
    <form aria-label={t("clients.actions.create")} className="flex flex-wrap items-end gap-2" onSubmit={(event) => void onSubmit(event)} noValidate>
      <label htmlFor={slugId}>{t("clients.fields.slug")}</label>
      <input id={slugId} className="rounded border px-2 py-1" {...form.register("slug")} />
      <FieldError message={errors.slug?.message} />
      <label htmlFor={nameId}>{t("clients.fields.displayName")}</label>
      <input id={nameId} className="rounded border px-2 py-1" {...form.register("displayName")} />
      <FieldError message={errors.displayName?.message} />
      <FieldError message={errors.root?.message} />
      <Button type="submit">{t("clients.actions.create")}</Button>
    </form>
  );
}

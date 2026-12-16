import type { CustomerView } from "@agentlab/contracts/clients";
import { PROVIDER_TYPES, secretCreateSchema, type SecretCreate } from "@agentlab/contracts/vault";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useCreateSecret } from "../api/vault";
import { FORM_MESSAGES } from "../../../shared/i18n/form-messages";
import { PROVIDER_LABELS } from "./labels";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { FormActions } from "../../../shared/components/form-actions";

/** The value is write-only: the input is a password field, never echoed, and the form resets after saving. */
export function SecretForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const create = useCreateSecret();
  const ids = { customer: useId(), name: useId(), provider: useId(), host: useId(), value: useId() };
  const defaults: SecretCreate = { customerId: "", name: "", providerType: "github_pat", value: "" };
  const form = useForm<SecretCreate>({ resolver: zodResolver(secretCreateSchema), defaultValues: defaults });
  const announce = useAnnounceCreated();
  const failed = useFailureToast();
  const onSubmit = form.handleSubmit(async (values) => {
    await create
      .mutateAsync(values)
      .then(() => {
        form.reset(defaults);
        announce();
      })
      .catch((error: unknown) => {
        form.setError("root", { message: FORM_MESSAGES.saveFailed.i18nKey });
        failed(error);
      });
  });
  const { errors } = form.formState;
  const hasFieldError = Object.keys(errors).some((key) => key !== "root");
  return (
    <form aria-label={t("vault.actions.create")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Label htmlFor={ids.customer}>{t("repos.fields.customer")}</Label>
      <NativeSelect id={ids.customer} {...form.register("customerId")}>
        <option value="">{t("common.select")}</option>
        {customers.map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.displayName}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.name}>{t("vault.fields.name")}</Label>
      <Input id={ids.name} {...form.register("name")} />
      <Label htmlFor={ids.provider}>{t("vault.fields.provider")}</Label>
      <NativeSelect id={ids.provider} {...form.register("providerType")}>
        {PROVIDER_TYPES.map((provider) => (
          <option key={provider} value={provider}>
            {t(PROVIDER_LABELS[provider].i18nKey)}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor={ids.host}>{t("vault.fields.allowedHost")}</Label>
      <Input
        id={ids.host}
       
        {...form.register("allowedHost", { setValueAs: (value: string) => (value === "" ? undefined : value) })}
      />
      <Label htmlFor={ids.value}>{t("vault.fields.value")}</Label>
      <Input id={ids.value} type="password" autoComplete="off" {...form.register("value")} />
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {errors.root?.message !== undefined ? <p role="alert">{t(errors.root.message)}</p> : null}
      <FormActions>
        <Button type="submit">
          {t("vault.actions.create")}
        </Button>
      </FormActions>
    </form>
  );
}

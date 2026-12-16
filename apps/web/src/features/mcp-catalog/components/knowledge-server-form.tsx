import type { CustomerView } from "@agentlab/contracts/clients";
import { knowledgeServerRegisterSchema, type KnowledgeServerRegister } from "@agentlab/contracts/knowledge-mcp";
import { Button } from "@agentlab/ui/components/button";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../../shared/api/http";
import { Input, Label, NativeSelect } from "../../../shared/components/form-fields";
import { problemKey } from "../../../shared/components/problem-message";
import { useRegisterKnowledgeServer, useServiceTokens } from "../api/knowledge-servers";
import { useAnnounceCreated } from "../../../shared/hooks/use-create-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { FormActions } from "../../../shared/components/form-actions";

const DEFAULTS: KnowledgeServerRegister = { customerId: "", clientId: "", baseUrl: "", bearerSecretRefId: "" };
const KNOWLEDGE_PREFIX = "knowledgeMcp.validation.";

/** The API answers 422 with a `knowledgeMcp.validation.*` key (host not allowed, probe failed...); anything else is the same
 * shared problem text the danger toast shows (021 review B7). */
export function failureKey(error: unknown): string {
  const message = error instanceof ApiError ? error.problem?.errors?.[0]?.message : undefined;
  return message?.startsWith(KNOWLEDGE_PREFIX) === true ? message : problemKey(error);
}

/** Placeholder first, then one option per choice (the placeholder keeps the empty value the schema rejects). */
function optionList(placeholder: string, choices: readonly { id: string; label: string }[]): ReactElement[] {
  return [{ id: "", label: placeholder }, ...choices].map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>);
}

/** Registers a knowledge server: AgentLab probes the Slide 10 contract before storing it. Only the secret reference is sent. */
export function KnowledgeServerForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const register = useRegisterKnowledgeServer();
  const ids = { customer: useId(), client: useId(), url: useId(), token: useId() };
  const form = useForm<KnowledgeServerRegister>({ resolver: zodResolver(knowledgeServerRegisterSchema), defaultValues: DEFAULTS });
  const tokens = useServiceTokens(form.watch("customerId")).data ?? [];
  const announce = useAnnounceCreated();
  const failed = useFailureToast();
  const onSubmit = form.handleSubmit((values) =>
    register.mutateAsync(values).then(
      () => {
        form.reset(DEFAULTS);
        announce();
      },
      (error: unknown) => {
        form.setError("root", { message: failureKey(error) });
        failed(error);
      },
    ),
  );
  const hasFieldError = Object.keys(form.formState.errors).some((key) => key !== "root");
  const rootMessage = form.formState.errors.root?.message;
  return (
    <form aria-label={t("knowledgeMcp.register")} className="form-stack" onSubmit={(event) => void onSubmit(event)} noValidate>
      <Label htmlFor={ids.customer}>{t("knowledgeMcp.fields.customer")}</Label>
      <NativeSelect id={ids.customer} {...form.register("customerId")}>
        {optionList(t("common.select"), customers.map((customer) => ({ id: customer.id, label: customer.displayName })))}
      </NativeSelect>
      <Label htmlFor={ids.client}>{t("knowledgeMcp.fields.clientId")}</Label>
      <Input id={ids.client} {...form.register("clientId")} />
      <Label htmlFor={ids.url}>{t("knowledgeMcp.fields.baseUrl")}</Label>
      <Input id={ids.url} placeholder={t("knowledgeMcp.fields.baseUrlHint")} {...form.register("baseUrl")} />
      <Label htmlFor={ids.token}>{t("knowledgeMcp.fields.bearer")}</Label>
      <NativeSelect id={ids.token} {...form.register("bearerSecretRefId")}>
        {optionList(t("common.select"), tokens.map((secret) => ({ id: secret.id, label: secret.name })))}
      </NativeSelect>
      {hasFieldError ? <p role="alert">{t("form.invalid")}</p> : null}
      {rootMessage === undefined ? null : <p role="alert">{t(rootMessage)}</p>}
      <FormActions>
        <Button type="submit" disabled={register.isPending}>
          {register.isPending ? t("knowledgeMcp.probing") : t("knowledgeMcp.register")}
        </Button>
      </FormActions>
    </form>
  );
}

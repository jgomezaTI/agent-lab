import type { CustomerView } from "@agentlab/contracts/clients";
import { knowledgeServerRegisterSchema, type KnowledgeServerRegister } from "@agentlab/contracts/knowledge-mcp";
import { zodResolver } from "@hookform/resolvers/zod";
import { useId, type ReactElement } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../../shared/api/http";
import { FieldError, FieldShell, fieldControlProps } from "../../../shared/components/field-shell";
import { FormActions, SubmitButton } from "../../../shared/components/form-actions";
import { FormBody, ModalForm } from "../../../shared/components/form-body";
import { Input, NativeSelect } from "../../../shared/components/form-fields";
import { problemKey } from "../../../shared/components/problem-message";
import { useFormDialogBinding } from "../../../shared/hooks/use-form-dialog";
import { useModalSubmit } from "../../../shared/hooks/use-modal-submit";
import { resolveFieldError, VALIDATION_KEYS } from "../../../shared/i18n/field-validation";
import { useRegisterKnowledgeServer, useServiceTokens } from "../api/knowledge-servers";

const DEFAULTS: KnowledgeServerRegister = { customerId: "", clientId: "", baseUrl: "", bearerSecretRefId: "" };
const FIELDS = ["customerId", "clientId", "baseUrl", "bearerSecretRefId"] as const;
const KNOWLEDGE_PREFIX = "knowledgeMcp.validation.";

export function failureKey(error: unknown): string {
  const message = error instanceof ApiError ? error.problem?.errors?.[0]?.message : undefined;
  return message?.startsWith(KNOWLEDGE_PREFIX) === true ? message : problemKey(error);
}

function optionList(placeholder: string, choices: readonly { id: string; label: string }[]): ReactElement[] {
  return [{ id: "", label: placeholder }, ...choices].map((choice) => (
    <option key={choice.id} value={choice.id}>
      {choice.label}
    </option>
  ));
}

function translateKnowledgeFieldError(path: string, message: string): string {
  if (message.startsWith(KNOWLEDGE_PREFIX)) return message;
  if (path === "customerId" || path === "bearerSecretRefId") return VALIDATION_KEYS.selectRequired.i18nKey;
  if (path === "clientId") return "validation.clientId";
  if (path === "baseUrl") return "validation.httpsUrl";
  return VALIDATION_KEYS.required.i18nKey;
}

/** F6 "Registrar servidor de conocimiento" (spec 022 FR-027, spec 026 FR-008..015). */
export function KnowledgeServerForm({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const register = useRegisterKnowledgeServer();
  const ids = { customer: useId(), client: useId(), url: useId(), token: useId() };
  const form = useForm<KnowledgeServerRegister>({
    resolver: zodResolver(knowledgeServerRegisterSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    shouldFocusError: true,
    defaultValues: DEFAULTS,
  });
  const tokens = useServiceTokens(form.watch("customerId")).data ?? [];
  useFormDialogBinding(form);
  const onSubmit = useModalSubmit(form, register.mutateAsync, {
    defaults: DEFAULTS,
    failureKey,
    fieldNames: FIELDS,
    translateFieldError: (err) => translateKnowledgeFieldError(err.path, err.message),
  });
  const { errors } = form.formState;
  const customerError = resolveFieldError(t, errors.customerId, VALIDATION_KEYS.selectRequired.i18nKey);
  const clientError = resolveFieldError(t, errors.clientId, form.getValues("clientId").trim().length === 0 ? VALIDATION_KEYS.required.i18nKey : "validation.clientId");
  const urlError = resolveFieldError(t, errors.baseUrl, form.getValues("baseUrl").trim().length === 0 ? VALIDATION_KEYS.required.i18nKey : "validation.httpsUrl");
  const tokenError = resolveFieldError(t, errors.bearerSecretRefId, VALIDATION_KEYS.selectRequired.i18nKey);
  const rootMessage = errors.root?.message;
  return (
    <ModalForm aria-label={t("knowledgeMcp.register")} onSubmit={onSubmit}>
      <FormBody>
        <FieldShell id={ids.customer} label={t("knowledgeMcp.fields.customer")} error={customerError}>
          <NativeSelect {...fieldControlProps(ids.customer, { hasError: customerError !== undefined })} {...form.register("customerId")}>
            {optionList(t("common.select"), customers.map((customer) => ({ id: customer.id, label: customer.displayName })))}
          </NativeSelect>
        </FieldShell>
        <FieldShell id={ids.client} label={t("knowledgeMcp.fields.clientId")} hint={t("knowledgeMcp.hint.clientId")} error={clientError}>
          <Input {...fieldControlProps(ids.client, { hasHint: true, hasError: clientError !== undefined })} {...form.register("clientId")} />
        </FieldShell>
        <FieldShell id={ids.url} label={t("knowledgeMcp.fields.baseUrl")} hint={t("knowledgeMcp.hint.baseUrl")} error={urlError}>
          <Input
            placeholder={t("knowledgeMcp.fields.baseUrlHint")}
            {...fieldControlProps(ids.url, { hasHint: true, hasError: urlError !== undefined })}
            {...form.register("baseUrl")}
          />
        </FieldShell>
        <FieldShell id={ids.token} label={t("knowledgeMcp.fields.bearer")} error={tokenError}>
          <NativeSelect {...fieldControlProps(ids.token, { hasError: tokenError !== undefined })} {...form.register("bearerSecretRefId")}>
            {optionList(t("common.select"), tokens.map((secret) => ({ id: secret.id, label: secret.name })))}
          </NativeSelect>
        </FieldShell>
        <FieldError message={rootMessage !== undefined ? t(rootMessage) : undefined} />
      </FormBody>
      <FormActions>
        <SubmitButton pendingLabel={t("knowledgeMcp.probing")}>{t("knowledgeMcp.register")}</SubmitButton>
      </FormActions>
    </ModalForm>
  );
}

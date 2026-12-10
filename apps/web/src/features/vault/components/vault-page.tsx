import type { SecretView } from "@agentlab/contracts/vault";
import { Button } from "@agentlab/ui/components/button";
import { useId, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Pager } from "../../../shared/components/pager";
import { can, useCurrentSession } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { useRevokeSecret, useRotateSecret, useSecrets, useTestSecret } from "../api/vault";
import { SecretForm } from "./secret-form";
import { PROVIDER_LABELS, SECRET_STATUS_LABELS } from "./labels";

function RotateForm({ secret }: { readonly secret: SecretView }): ReactElement {
  const { t } = useTranslation();
  const rotate = useRotateSecret();
  const inputId = useId();
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("value");
        if (!(input instanceof HTMLInputElement) || input.value === "") return;
        rotate.mutate({ id: secret.id, value: input.value });
        input.value = "";
      }}
    >
      <label htmlFor={inputId}>{t("vault.fields.newValue")}</label>
      <input id={inputId} name="value" type="password" autoComplete="off" className="rounded border px-2 py-1" />
      <Button type="submit">{t("vault.actions.rotate")}</Button>
    </form>
  );
}

function SecretRow({ secret }: { readonly secret: SecretView }): ReactElement {
  const { t } = useTranslation();
  const session = useCurrentSession();
  const test = useTestSecret();
  const revoke = useRevokeSecret();
  const isActive = secret.status === "active";
  return (
    <tr>
      <td>{secret.name}</td>
      <td>{t(PROVIDER_LABELS[secret.providerType].i18nKey)}</td>
      <td>{secret.version}</td>
      <td>{t(SECRET_STATUS_LABELS[secret.status].i18nKey)}</td>
      <td className="flex flex-wrap gap-2">
        {isActive && can(session, "secretos:rotar") ? <RotateForm secret={secret} /> : null}
        {isActive && can(session, "secretos:probar") ? (
          <Button type="button" onClick={() => {
            test.mutate(secret.id);
          }}>
            {t("vault.actions.test")}
          </Button>
        ) : null}
        {isActive && can(session, "secretos:revocar") ? (
          <Button type="button" onClick={() => {
            revoke.mutate(secret.id);
          }}>
            {t("vault.actions.revoke")}
          </Button>
        ) : null}
        {test.data ? <span role="status">{test.data.isOk ? t("vault.test.ok") : t("vault.test.failed")}</span> : null}
        {revoke.isError ? <span role="alert">{t("vault.revokeBlocked")}</span> : null}
      </td>
    </tr>
  );
}

function SecretsTable({ secrets }: { readonly secrets: readonly SecretView[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">{t("vault.fields.name")}</th>
            <th scope="col">{t("vault.fields.provider")}</th>
            <th scope="col">{t("vault.fields.version")}</th>
            <th scope="col">{t("vault.fields.status")}</th>
            <th scope="col">{t("common.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {secrets.map((secret) => (
            <SecretRow key={secret.id} secret={secret} />
          ))}
        </tbody>
      </table>
      {secrets.length === 0 ? <p>{t("vault.empty")}</p> : null}
    </>
  );
}

export function VaultPage(): ReactElement {
  const { t } = useTranslation();
  const session = useCurrentSession();
  const [page, setPage] = useState(1);
  const secrets = useSecrets(page);
  const customers = useCustomers();
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("nav.vault")}</h1>
      <p>{t("vault.writeOnly")}</p>
      <SecretsTable secrets={secrets.data?.items ?? []} />
      <Pager page={page} pageSize={secrets.data?.pageSize ?? 1} total={secrets.data?.total ?? 0} onPage={setPage} />
      {can(session, "secretos:crear") ? <SecretForm customers={customers.data?.items ?? []} /> : null}
    </main>
  );
}

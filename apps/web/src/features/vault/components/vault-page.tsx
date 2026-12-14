import type { SecretView } from "@agentlab/contracts/vault";
import { Button } from "@agentlab/ui/components/button";
import { useId, useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { useRevokeSecret, useRotateSecret, useSecrets, useTestSecret } from "../api/vault";
import { SecretForm } from "./secret-form";
import { PROVIDER_LABELS, SECRET_STATUS_LABELS } from "./labels";
import { useVaultPage } from "../hooks/use-vault-page";
import { Input, Label } from "../../../shared/components/form-fields";
import { PageLayout } from "../../../shared/components/page-layout";
import { HeaderAction } from "../../../shared/components/header-action";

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
      <Label htmlFor={inputId}>{t("vault.fields.newValue")}</Label>
      <Input id={inputId} name="value" type="password" autoComplete="off" className="w-auto" />
      <Button type="submit">{t("vault.actions.rotate")}</Button>
    </form>
  );
}

function SecretActions({ secret }: { readonly secret: SecretView }): ReactElement {
  const { t } = useTranslation();
  const canRotate = usePermission("secretos:rotar");
  const canTest = usePermission("secretos:probar");
  const canRevoke = usePermission("secretos:revocar");
  const test = useTestSecret();
  const revoke = useRevokeSecret();
  const isActive = secret.status === "active";
  return (
    <div className="flex flex-wrap gap-2">
      {isActive && canRotate ? <RotateForm secret={secret} /> : null}
      {isActive && canTest ? (
        <Button type="button" onClick={() => {
          test.mutate(secret.id);
        }}>
          {t("vault.actions.test")}
        </Button>
      ) : null}
      {isActive && canRevoke ? (
        <Button type="button" onClick={() => {
          revoke.mutate(secret.id);
        }}>
          {t("vault.actions.revoke")}
        </Button>
      ) : null}
      {test.data ? <span role="status">{test.data.isOk ? t("vault.test.ok") : t("vault.test.failed")}</span> : null}
      {revoke.isError ? <span role="alert">{t("vault.revokeBlocked")}</span> : null}
    </div>
  );
}

function useSecretColumns(): readonly DataColumn<SecretView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "name", header: () => t("vault.fields.name"), cell: ({ row }) => row.original.name },
      { id: "provider", header: () => t("vault.fields.provider"), cell: ({ row }) => t(PROVIDER_LABELS[row.original.providerType].i18nKey) },
      { id: "version", header: () => t("vault.fields.version"), cell: ({ row }) => row.original.version },
      { id: "status", header: () => t("vault.fields.status"), cell: ({ row }) => t(SECRET_STATUS_LABELS[row.original.status].i18nKey) },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <SecretActions secret={row.original} /> },
    ],
    [t],
  );
}

function SecretsTable({ secrets }: { readonly secrets: readonly SecretView[] }): ReactElement {
  const { t } = useTranslation();
  const columns = useSecretColumns();
  return (
    <>
      <DataTable columns={columns} data={secrets} rowId={(secret) => secret.id} />
      {secrets.length === 0 ? <p>{t("vault.empty")}</p> : null}
    </>
  );
}

export function VaultPage(): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useVaultPage();
  const secrets = useSecrets(page);
  const customers = useCustomers();
  return (
    <PageLayout title={t("nav.vault")} description={t("pages.vault.description")} actions={<Can I="secretos:crear" a="all"><HeaderAction label={t("actions.newSecret")} targetId="create-secret" /></Can>}>
      <p>{t("vault.writeOnly")}</p>
      <SecretsTable secrets={secrets.data?.items ?? []} />
      <Pager page={page} pageSize={secrets.data?.pageSize ?? 1} total={secrets.data?.total ?? 0} onPage={setPage} />
      <Can I="secretos:crear" a="all">
        <div id="create-secret">
          <SecretForm customers={customers.data?.items ?? []} />
        </div>
      </Can>
    </PageLayout>
  );
}

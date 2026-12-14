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
import { PROVIDER_LABELS, SECRET_STATUS_LABELS, SECRET_STATUS_TONES } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { ConfirmAction } from "../../../shared/components/confirm-action";
import { EmptyState } from "../../../shared/components/empty-state";
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection, type CreateSectionState } from "../../../shared/hooks/use-create-section";
import { useVaultPage } from "../hooks/use-vault-page";
import { Input, Label } from "../../../shared/components/form-fields";
import { PageLayout } from "../../../shared/components/page-layout";

const NEW_SECRET = { i18nKey: "actions.newSecret" } as const;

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
        <ConfirmAction
          triggerLabel={t("vault.actions.revoke")}
          title={t("vault.confirmRevoke.title", { name: secret.name })}
          description={t("vault.confirmRevoke.description")}
          confirmLabel={t("vault.actions.revoke")}
          isPending={revoke.isPending}
          onConfirm={() => {
            revoke.mutate(secret.id);
          }}
        />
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
      { id: "status", header: () => t("vault.fields.status"), cell: ({ row }) => <StatusBadge tone={SECRET_STATUS_TONES[row.original.status]} label={t(SECRET_STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <SecretActions secret={row.original} /> },
    ],
    [t],
  );
}

function SecretsTable({ secrets, section }: { readonly secrets: readonly SecretView[]; readonly section: CreateSectionState }): ReactElement {
  const { t } = useTranslation();
  const columns = useSecretColumns();
  if (secrets.length === 0) {
    return <EmptyState message={t("vault.empty")} action={<Can I="secretos:crear" a="all"><CreateTrigger section={section} label={t(NEW_SECRET.i18nKey)} variant="outline" /></Can>} />;
  }
  return <DataTable columns={columns} data={secrets} rowId={(secret) => secret.id} />;
}

export function VaultPage(): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useVaultPage();
  const secrets = useSecrets(page);
  const customers = useCustomers();
  const section = useCreateSection("create-secret");
  return (
    <PageLayout title={t("nav.vault")} description={t("pages.vault.description")} actions={<Can I="secretos:crear" a="all"><CreateTrigger section={section} label={t(NEW_SECRET.i18nKey)} /></Can>}>
      <p>{t("vault.writeOnly")}</p>
      <Can I="secretos:crear" a="all">
        <CreateSection section={section} title={t(NEW_SECRET.i18nKey)}>
          <SecretForm customers={customers.data?.items ?? []} />
        </CreateSection>
      </Can>
      <SecretsTable secrets={secrets.data?.items ?? []} section={section} />
      <Pager page={page} pageSize={secrets.data?.pageSize ?? 1} total={secrets.data?.total ?? 0} onPage={setPage} />
    </PageLayout>
  );
}

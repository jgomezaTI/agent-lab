import type { SecretView } from "@agentlab/contracts/vault";
import type { CustomerView } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { useId, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { DEFAULT_SECRET_LIST, useRevokeSecret, useRotateSecret, useSecrets, useTestSecret, type SecretListOptions } from "../api/vault";
import { FilterBar } from "../../../shared/components/filter-bar";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { SECRET_STATUSES, type SecretStatus } from "@agentlab/contracts/vault";
import { SecretForm } from "./secret-form";
import { PROVIDER_LABELS, SECRET_STATUS_LABELS, SECRET_STATUS_TONES } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { ConfirmDialog } from "../../../shared/components/confirm-action";
import { EmptyState } from "../../../shared/components/empty-state";
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection, type CreateSectionState } from "../../../shared/hooks/use-create-section";
import { useVaultPage } from "../hooks/use-vault-page";
import { Input, Label } from "../../../shared/components/form-fields";
import { PageLayout } from "../../../shared/components/page-layout";
import { ListState } from "../../../shared/components/list-state";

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
  const [isConfirming, setIsConfirming] = useState(false);
  const isActive = secret.status === "active";
  const actions: RowAction[] = [];
  if (isActive && canTest) actions.push({ id: "test", label: t("vault.actions.test"), onSelect: () => { test.mutate(secret.id); } });
  if (isActive && canRevoke) actions.push({ id: "revoke", label: t("vault.actions.revoke"), isDestructive: true, onSelect: () => { setIsConfirming(true); } });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {isActive && canRotate ? <RotateForm secret={secret} /> : null}
      <RowActions name={secret.name} actions={actions} />
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={setIsConfirming}
        title={t("vault.confirmRevoke.title", { name: secret.name })}
        description={t("vault.confirmRevoke.description")}
        confirmLabel={t("vault.actions.revoke")}
        isPending={revoke.isPending}
        onConfirm={() => {
          revoke.mutate(secret.id);
        }}
      />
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

function SecretsTable({ secrets, section, options, onOptions }: { readonly secrets: readonly SecretView[]; readonly section: CreateSectionState; readonly options: SecretListOptions; readonly onOptions: (next: SecretListOptions) => void }): ReactElement {
  const { t } = useTranslation();
  const columns = useSecretColumns();
  const isFiltered = options.status !== "" || options.customerId !== "";
  if (secrets.length === 0 && isFiltered) {
    return <EmptyState message={t("vault.emptyFiltered")} action={<Button type="button" variant="outline" size="sm" onClick={() => { onOptions({ ...options, status: "", customerId: "" }); }}>{t("filters.clear")}</Button>} />;
  }
  if (secrets.length === 0) {
    return <EmptyState message={t("vault.empty")} action={<Can I="secretos:crear" a="all"><CreateTrigger section={section} label={t(NEW_SECRET.i18nKey)} variant="outline" /></Can>} />;
  }
  return (
    <DataTable
      columns={columns}
      data={secrets}
      rowId={(secret) => secret.id}
      sort={{ fields: ["name"], value: { sort: "name", order: options.order }, onChange: (next) => { onOptions({ ...options, order: next.order }); } }}
    />
  );
}

function VaultFilters({ options, customers, onOptions }: { readonly options: SecretListOptions; readonly customers: readonly CustomerView[]; readonly onOptions: (next: SecretListOptions) => void }): ReactElement {
  const { t } = useTranslation();
  const changeOptions = onOptions;
  return (
    <FilterBar
      fields={[
        { id: "status", label: t("vault.fields.status"), value: options.status, options: SECRET_STATUSES.map((status) => ({ value: status, label: t(SECRET_STATUS_LABELS[status].i18nKey) })) },
        { id: "customerId", label: t("vault.fields.customer"), value: options.customerId, options: customers.map((customer) => ({ value: customer.id, label: customer.displayName })) },
      ]}
      onChange={(id, value) => {
        changeOptions(id === "status" ? { ...options, status: toStatus(value) } : { ...options, customerId: value });
      }}
      onClear={() => { changeOptions({ ...options, status: "", customerId: "" }); }}
      count={null}
    />
  );
}

function toStatus(value: string): SecretStatus | "" {
  return SECRET_STATUSES.find((status) => status === value) ?? "";
}

export function VaultPage(): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useVaultPage();
  const customers = useCustomers();
  const section = useCreateSection("create-secret");
  const [options, setOptions] = useState<SecretListOptions>(DEFAULT_SECRET_LIST);
  const changeOptions = (next: SecretListOptions): void => {
    setOptions(next);
    setPage(1);
  };
  const secretsQuery = useSecrets(page, options);
  const secrets = secretsQuery.data;
  const customerList = customers.data?.items ?? [];
  return (
    <PageLayout title={t("nav.vault")} description={t("pages.vault.description")} actions={<Can I="secretos:crear" a="all"><CreateTrigger section={section} label={t(NEW_SECRET.i18nKey)} /></Can>}>
      <p>{t("vault.writeOnly")}</p>
      <Can I="secretos:crear" a="all">
        <CreateSection section={section} title={t(NEW_SECRET.i18nKey)}>
          <SecretForm customers={customerList} />
        </CreateSection>
      </Can>
      <VaultFilters options={options} customers={customerList} onOptions={changeOptions} />
      <ListState query={secretsQuery}>
        <SecretsTable secrets={secrets?.items ?? []} section={section} options={options} onOptions={changeOptions} />
      </ListState>
      <Pager page={page} pageSize={secrets?.pageSize ?? 1} total={secrets?.total ?? 0} onPage={setPage} />
    </PageLayout>
  );
}

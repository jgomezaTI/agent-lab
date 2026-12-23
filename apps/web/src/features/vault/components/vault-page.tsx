import type { SecretView } from "@agentlab/contracts/vault";
import type { CustomerView } from "@agentlab/contracts/clients";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { DEFAULT_SECRET_LIST, useRevokeSecret, useSecrets, useTestSecret, type SecretListOptions } from "../api/vault";
import { FilterBar } from "../../../shared/components/filter-bar";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { SECRET_STATUSES, type SecretStatus } from "@agentlab/contracts/vault";
import { SecretForm } from "./secret-form";
import { RotateSecretForm } from "./rotate-secret-form";
import { PROVIDER_LABELS, SECRET_STATUS_LABELS, SECRET_STATUS_TONES } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { ConfirmDialog } from "../../../shared/components/confirm-action";
import { EmptyState } from "../../../shared/components/empty-state";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useFormDialog, type FormDialogState } from "../../../shared/hooks/use-form-dialog";
import { useVaultPage } from "../hooks/use-vault-page";
import { ListBlock, PageNote, PageSection } from "../../../shared/components/page-section";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { PageLayout } from "../../../shared/components/page-layout";
import { ListState } from "../../../shared/components/list-state";
import { useAfterClose } from "../../../shared/hooks/use-after-close";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { useToast } from "../../../shared/hooks/use-toast";
import { problemKey } from "../../../shared/components/problem-message";

const NEW_SECRET = { i18nKey: "actions.newSecret" } as const;
const REVOKED = { i18nKey: "toast.revoked" } as const;

/** Opens "Rotar {name}" for one secret (spec 022 D-6): the row's "Acciones" button is the trigger focus returns to. */
type OpenRotate = (secret: SecretView, trigger: HTMLElement | null) => void;

function SecretActions({ secret, onRotate }: { readonly secret: SecretView; readonly onRotate: OpenRotate }): ReactElement {
  const { t } = useTranslation();
  const canRotate = usePermission("secretos:rotar");
  const canTest = usePermission("secretos:probar");
  const canRevoke = usePermission("secretos:revocar");
  const test = useTestSecret();
  const revoke = useRevokeSecret();
  const toast = useToast();
  const failed = useFailureToast();
  const afterClose = useAfterClose();
  const [isConfirming, setIsConfirming] = useState(false);
  const confirmRevoke = (): Promise<void> =>
    revoke.mutateAsync(secret.id).then(
      () => { afterClose.arm(() => { toast.success(t(REVOKED.i18nKey)); }); },
      (error: unknown) => { afterClose.arm(() => { failed(error); }); },
    );
  const isActive = secret.status === "active";
  const actions: RowAction[] = [];
  if (isActive && canRotate) actions.push({ id: "rotate", label: t("vault.actions.rotate"), shouldMoveFocus: true, onSelect: (trigger) => { onRotate(secret, trigger); } });
  if (isActive && canTest) actions.push({ id: "test", label: t("vault.actions.test"), onSelect: () => { test.mutate(secret.id); } });
  if (isActive && canRevoke) actions.push({ id: "revoke", label: t("vault.actions.revoke"), isDestructive: true, onSelect: () => { setIsConfirming(true); } });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <RowActions name={secret.name} actions={actions} />
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={(isOpen) => {
          setIsConfirming(isOpen);
          if (!isOpen) afterClose.flush();
        }}
        title={t("vault.confirmRevoke.title", { name: secret.name })}
        description={t("vault.confirmRevoke.description")}
        confirmLabel={t("vault.actions.revoke")}
        isPending={revoke.isPending}
        onConfirm={confirmRevoke}
      />
      {test.data ? <span role="status">{test.data.isOk ? t("vault.test.ok") : t("vault.test.failed")}</span> : null}
      {revoke.isError ? <span role="alert">{t(problemKey(revoke.error))}</span> : null}
    </div>
  );
}

function useSecretColumns(onRotate: OpenRotate): readonly DataColumn<SecretView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "name", header: () => t("vault.fields.name"), meta: { isMain: true }, cell: ({ row }) => <span className="block max-w-[320px] truncate" title={row.original.name}>{row.original.name}</span> },
      { id: "provider", header: () => t("vault.fields.provider"), cell: ({ row }) => t(PROVIDER_LABELS[row.original.providerType].i18nKey) },
      { id: "version", header: () => t("vault.fields.version"), cell: ({ row }) => row.original.version },
      { id: "status", header: () => t("vault.fields.status"), cell: ({ row }) => <StatusBadge tone={SECRET_STATUS_TONES[row.original.status]} label={t(SECRET_STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <SecretActions secret={row.original} onRotate={onRotate} /> },
    ],
    [t, onRotate],
  );
}

function SecretsTable({ secrets, create, options, onOptions }: { readonly secrets: readonly SecretView[]; readonly create: FormDialogState; readonly options: SecretListOptions; readonly onOptions: (next: SecretListOptions) => void }): ReactElement {
  const { t } = useTranslation();
  const rotate = useFormDialog("rotate-secret");
  // Kept after close so the title does not change during the exit animation (spec 022 T034).
  const [rotating, setRotating] = useState<SecretView | null>(null);
  const { open: openRotateDialog } = rotate;
  // Stable on purpose: the columns memoize on it, and a new function would remount the row buttons.
  const openRotate = useCallback<OpenRotate>((secret, trigger) => {
    setRotating(secret);
    openRotateDialog(trigger);
  }, [openRotateDialog]);
  const columns = useSecretColumns(openRotate);
  const isFiltered = options.status !== "" || options.customerId !== "";
  if (secrets.length === 0 && isFiltered) {
    return <FilteredEmptyState onClear={() => { onOptions({ ...options, status: "", customerId: "" }); }} />;
  }
  if (secrets.length === 0) {
    return <EmptyState title={t("vault.emptyTitle")} description={t("vault.empty")} action={<Can I="secretos:crear" a="all"><FormDialogTrigger dialog={create}>{t(NEW_SECRET.i18nKey)}</FormDialogTrigger></Can>} />;
  }
  return (
    <>
      <FormDialog dialog={rotate} title={t("vault.rotateTitle", { name: rotating?.name ?? "" })} size="sm" entity="rotated">
        {rotating === null ? null : <RotateSecretForm key={rotating.id} secret={rotating} />}
      </FormDialog>
      <DataTable
        columns={columns}
        data={secrets}
        rowId={(secret) => secret.id}
        caption={t("nav.vault")}
        sort={{ fields: ["name"], value: { sort: "name", order: options.order }, onChange: (next) => { onOptions({ ...options, order: next.order }); } }}
      />
    </>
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
  const create = useFormDialog("secret");
  const [options, setOptions] = useState<SecretListOptions>(DEFAULT_SECRET_LIST);
  const changeOptions = (next: SecretListOptions): void => {
    setOptions(next);
    setPage(1);
  };
  const secretsQuery = useSecrets(page, options);
  const secrets = secretsQuery.data;
  const customerList = customers.data?.items ?? [];
  return (
    <PageLayout icon="lock" title={t("nav.vault")} description={t("pages.vault.description")} actions={<Can I="secretos:crear" a="all"><FormDialogTrigger dialog={create} isFallback>{t(NEW_SECRET.i18nKey)}</FormDialogTrigger></Can>}>
      <PageNote>{t("vault.writeOnly")}</PageNote>
      <Can I="secretos:crear" a="all">
        <FormDialog dialog={create} title={t(NEW_SECRET.i18nKey)} size="sm" entity="secret">
          <SecretForm customers={customerList} />
        </FormDialog>
      </Can>
      <PageSection>
        <ListBlock toolbar={<VaultFilters options={options} customers={customerList} onOptions={changeOptions} />}>
          <ListState query={secretsQuery}>
            <SecretsTable secrets={secrets?.items ?? []} create={create} options={options} onOptions={changeOptions} />
          </ListState>
          <Pager page={page} pageSize={secrets?.pageSize ?? 1} total={secrets?.total ?? 0} onPage={setPage} />
        </ListBlock>
      </PageSection>
    </PageLayout>
  );
}

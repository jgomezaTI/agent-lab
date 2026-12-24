import type { CustomerView } from "@agentlab/contracts/clients";
import { SECRET_STATUSES, type SecretStatus, type SecretView } from "@agentlab/contracts/vault";
import { useCallback, useMemo, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../../shared/api/http";
import { ActionResultDialog } from "../../../shared/components/action-result-dialog";
import { ConfirmDialog } from "../../../shared/components/confirm-action";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { EmptyState } from "../../../shared/components/empty-state";
import { FilterBar } from "../../../shared/components/filter-bar";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { ListState } from "../../../shared/components/list-state";
import { PageLayout } from "../../../shared/components/page-layout";
import { ListBlock, PageNote, PageSection } from "../../../shared/components/page-section";
import { Pager } from "../../../shared/components/pager";
import { correlationOf, problemKey } from "../../../shared/components/problem-message";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { StatusBadge } from "../../../shared/components/status-badge";
import { useAfterClose } from "../../../shared/hooks/use-after-close";
import { useFormDialog, type FormDialogState } from "../../../shared/hooks/use-form-dialog";
import { useToast } from "../../../shared/hooks/use-toast";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { DEFAULT_SECRET_LIST, useRevokeSecret, useSecrets, useTestSecret, type SecretListOptions } from "../api/vault";
import { useVaultPage } from "../hooks/use-vault-page";
import { PROVIDER_LABELS, SECRET_STATUS_LABELS, SECRET_STATUS_TONES } from "./labels";
import { RotateSecretForm } from "./rotate-secret-form";
import { SecretForm } from "./secret-form";

const NEW_SECRET = { i18nKey: "actions.newSecret" } as const;
const REVOKED = { i18nKey: "toast.revoked" } as const;
const HTTP_CONFLICT = 409;

type OpenRotate = (secret: SecretView, trigger: HTMLElement | null) => void;

interface ActionAlertState {
  readonly title: string;
  readonly description: string;
  readonly technicalCode: string | null;
  readonly correlationId: string | null;
  readonly trigger: HTMLElement | null;
}

function buildSecretActions(params: {
  readonly isActive: boolean;
  readonly canRotate: boolean;
  readonly canTest: boolean;
  readonly canRevoke: boolean;
  readonly isTesting: boolean;
  readonly labels: { readonly rotate: string; readonly test: string; readonly revoke: string };
  readonly onRotate: (trigger: HTMLElement | null) => void;
  readonly onTest: (trigger: HTMLElement | null) => void;
  readonly onRevoke: (trigger: HTMLElement | null) => void;
}): RowAction[] {
  if (!params.isActive) return [];
  const actions: RowAction[] = [];
  if (params.canRotate) actions.push({ id: "rotate", label: params.labels.rotate, icon: "rotate-cw", shouldMoveFocus: true, onSelect: params.onRotate });
  if (params.canTest) actions.push({ id: "test", label: params.labels.test, icon: "plug-zap", isPending: params.isTesting, onSelect: params.onTest });
  if (params.canRevoke) actions.push({ id: "revoke", label: params.labels.revoke, icon: "ban", isDestructive: true, onSelect: params.onRevoke });
  return actions;
}

function SecretAlertDialog({ alert, onClose }: { readonly alert: ActionAlertState | null; readonly onClose: () => void }): ReactElement | null {
  if (alert === null) return null;
  return (
    <ActionResultDialog
      isOpen
      tone="error"
      title={alert.title}
      description={alert.description}
      technicalCode={alert.technicalCode}
      correlationId={alert.correlationId}
      onClose={onClose}
      returnFocusTo={alert.trigger}
    />
  );
}

interface SecretTestInput {
  readonly secret: SecretView;
  readonly test: ReturnType<typeof useTestSecret>;
  readonly toast: ReturnType<typeof useToast>;
  readonly setAlert: (alert: ActionAlertState) => void;
}

/** Tests a secret connection: success raises a toast, a failed test or request error opens ActionResultDialog. */
function useSecretTest({ secret, test, toast, setAlert }: SecretTestInput): (trigger: HTMLElement | null) => void {
  const { t } = useTranslation();
return (trigger: HTMLElement | null): void => {
  test.mutate(secret.id, {
    onSuccess: (result) => {
      if (result.isOk) {
        toast.success(t("vault.test.succeededToast", { name: secret.name }));
        return;
      }
      setAlert({
        title: t("vault.test.failedTitle", { name: secret.name }),
        description: t("vault.test.failedDescription"),
        technicalCode: "secret_test_failed",
        correlationId: null,
        trigger,
      });
    },
    onError: (error: unknown) => {
      setAlert({
        title: t("vault.test.failedTitle", { name: secret.name }),
        description: t(problemKey(error)),
        technicalCode: null,
        correlationId: correlationOf(error),
        trigger,
      });
    },
  });
};

}

function revokeFailureAlert(input: {
  readonly error: unknown;
  readonly secretName: string;
  readonly trigger: HTMLElement | null;
  readonly t: ReturnType<typeof useTranslation>["t"];
}): ActionAlertState {
  const { error, secretName, trigger, t } = input;
  const isConflict = error instanceof ApiError && error.status === HTTP_CONFLICT;
  const code = error instanceof ApiError ? error.problem?.errors?.[0]?.code : undefined;
  let description = t(problemKey(error));
  let technicalCode: string | null = null;
  if (code === "bound_to_customer_mcp_config" || code === "bound_to_provisioning_job") {
    technicalCode = code;
  } else if (isConflict) {
    description = t("vault.revokeBlocked");
    technicalCode = "secret_in_use";
  }
  return { title: t("vault.revoke.failedTitle", { name: secretName }), description, technicalCode, correlationId: correlationOf(error), trigger };
}

function SecretActions({ secret, onRotate }: { readonly secret: SecretView; readonly onRotate: OpenRotate }): ReactElement {
  const { t } = useTranslation();
  const canRotate = usePermission("secretos:rotar");
  const canTest = usePermission("secretos:probar");
  const canRevoke = usePermission("secretos:revocar");
  const test = useTestSecret();
  const revoke = useRevokeSecret();
  const toast = useToast();
  const afterClose = useAfterClose();
  const [isConfirming, setIsConfirming] = useState(false);
  const [alert, setAlert] = useState<ActionAlertState | null>(null);
  const revokeTriggerRef = useRef<HTMLElement | null>(null);

  const runTest = useSecretTest({ secret, test, toast, setAlert });

  const confirmRevoke = (): Promise<void> =>
    revoke.mutateAsync(secret.id).then(
      () => { afterClose.arm(() => { toast.success(t(REVOKED.i18nKey)); }); },
      (error: unknown) => {
        afterClose.arm(() => { setAlert(revokeFailureAlert({ error, secretName: secret.name, trigger: revokeTriggerRef.current, t })); });
      },
    );

  const actions = buildSecretActions({
    isActive: secret.status === "active",
    canRotate,
    canTest,
    canRevoke,
    isTesting: test.isPending,
    labels: { rotate: t("vault.actions.rotate"), test: t("vault.actions.test"), revoke: t("vault.actions.revoke") },
    onRotate: (trigger) => { onRotate(secret, trigger); },
    onTest: (trigger) => { runTest(trigger); },
    onRevoke: (trigger) => { revokeTriggerRef.current = trigger; setIsConfirming(true); },
  });
  return (
    <>
      <RowActions name={secret.name} actions={actions} />
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={(isNextOpen) => { setIsConfirming(isNextOpen); if (!isNextOpen) afterClose.flush(); }}
        title={t("vault.confirmRevoke.title", { name: secret.name })}
        description={t("vault.confirmRevoke.description")}
        confirmLabel={t("vault.actions.revoke")}
        isPending={revoke.isPending}
        onConfirm={confirmRevoke}
      />
      <SecretAlertDialog alert={alert} onClose={() => { setAlert(null); }} />
    </>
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
  const [rotating, setRotating] = useState<SecretView | null>(null);
  const { open: openRotateDialog } = rotate;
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

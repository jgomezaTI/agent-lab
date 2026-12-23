import type { DeliveryView, JiraConnectionView, RoutingRuleView } from "@agentlab/contracts/integrations";
import { useMemo, useRef, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../../shared/api/http";
import { ActionResultDialog } from "../../../shared/components/action-result-dialog";
import { ConfirmDialog } from "../../../shared/components/confirm-action";
import { correlationOf, problemKey } from "../../../shared/components/problem-message";
import { useAfterClose } from "../../../shared/hooks/use-after-close";
import { RowActions } from "../../../shared/components/row-actions";
import { AvatarName } from "../../../shared/components/avatar";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { formatDateTime } from "../../../format";
import { usePermission } from "../../auth/index";
import { useDeleteConnection, useDeleteRule } from "../api/integrations";
import { DELIVERY_STATUS_LABELS, DELIVERY_TONES, MODE_LABELS } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";
import { EmptyState } from "../../../shared/components/empty-state";
import { PageNote } from "../../../shared/components/page-section";
import { ShortId } from "../../../shared/components/short-id";

const CUSTOMER_HEADER = "integrations.fields.customer";
const NONE = "common.none";

/** Customer id -> display name, from the customer list the page already loaded. */
export type CustomerNames = ReadonlyMap<string, string>;

function nameOf(names: CustomerNames, customerId: string): string {
  return names.get(customerId) ?? customerId;
}

interface DeleteRowProps {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly failedTitle: string;
  readonly label: string;
  readonly remove: { readonly isPending: boolean; readonly mutateAsync: () => Promise<unknown> };
  readonly blocked: string | null;
}

/** Direct delete icon button behind a ConfirmDialog, with failures reported in ActionResultDialog (026 FR-045). */
function DeleteRow({ name, title, description, failedTitle, label, remove, blocked }: DeleteRowProps): ReactElement {
  const { t } = useTranslation();
  const afterClose = useAfterClose();
  const [isConfirming, setIsConfirming] = useState(false);
  const [failure, setFailure] = useState<{ readonly description: string; readonly technicalCode: string | null; readonly correlationId: string | null } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  return (
    <>
      <RowActions
        name={name}
        actions={[
          {
            id: "delete",
            label,
            icon: "trash-2",
            isDestructive: true,
            onSelect: (trigger) => {
              triggerRef.current = trigger;
              setIsConfirming(true);
            },
          },
        ]}
      />
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={(isOpen) => {
          setIsConfirming(isOpen);
          if (!isOpen) afterClose.flush();
        }}
        title={title}
        description={description}
        confirmLabel={label}
        isPending={remove.isPending}
        onConfirm={() =>
          remove.mutateAsync().catch((error: unknown) => {
            afterClose.arm(() => {
              const isBlocked = blocked !== null && error instanceof ApiError && error.status === 409;
              setFailure({
                description: isBlocked ? blocked : t(problemKey(error)),
                technicalCode: isBlocked ? "delete_blocked" : null,
                correlationId: correlationOf(error),
              });
            });
          })
        }
      />
      <ActionResultDialog
        isOpen={failure !== null}
        tone="error"
        title={failedTitle}
        description={failure?.description ?? ""}
        technicalCode={failure?.technicalCode ?? null}
        correlationId={failure?.correlationId ?? null}
        onClose={() => { setFailure(null); }}
        returnFocusTo={triggerRef.current}
      />
    </>
  );
}

function DeleteConnection({ connection }: { readonly connection: JiraConnectionView }): ReactElement {
  const { t } = useTranslation();
  const remove = useDeleteConnection();
  return (
    <DeleteRow
      name={connection.siteUrl}
      title={t("integrations.connections.confirmDelete.title")}
      description={t("integrations.connections.confirmDelete.description")}
      failedTitle={t("integrations.connections.deleteFailedTitle", { name: connection.siteUrl })}
      label={t("integrations.connections.delete")}
      remove={{ isPending: remove.isPending, mutateAsync: () => remove.mutateAsync(connection.id) }}
      blocked={t("integrations.connections.deleteBlocked")}
    />
  );
}

function DeleteRule({ rule }: { readonly rule: RoutingRuleView }): ReactElement {
  const { t } = useTranslation();
  const remove = useDeleteRule();
  return (
    <DeleteRow
      name={rule.jiraProjectKey + " · " + rule.triggerLabel}
      title={t("integrations.rules.confirmDelete.title")}
      description={t("integrations.rules.confirmDelete.description")}
      failedTitle={t("integrations.rules.deleteFailedTitle", { name: rule.jiraProjectKey + " · " + rule.triggerLabel })}
      label={t("integrations.rules.delete")}
      remove={{ isPending: remove.isPending, mutateAsync: () => remove.mutateAsync(rule.id) }}
      blocked={null}
    />
  );
}

export function ConnectionsTable({ connections, names }: { readonly connections: readonly JiraConnectionView[]; readonly names: CustomerNames }): ReactElement {
  const { t } = useTranslation();
  const canConfigure = usePermission("integraciones:configurar");
  const columns = useMemo<readonly DataColumn<JiraConnectionView>[]>(
    () => [
      { id: "customer", header: () => t(CUSTOMER_HEADER), cell: ({ row }) => <AvatarName name={nameOf(names, row.original.customerId)} /> },
      { id: "site", header: () => t("integrations.connections.siteUrl"), cell: ({ row }) => <span className="block max-w-[320px] truncate" title={row.original.siteUrl}>{row.original.siteUrl}</span> },
      { id: "webhook", header: () => t("integrations.connections.webhookUrl"), meta: { priority: "secondary" }, cell: ({ row }) => <code className="block max-w-[320px] truncate" title={row.original.webhookPath}>{row.original.webhookPath}</code> },
      ...(canConfigure ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <DeleteConnection connection={row.original} /> } satisfies DataColumn<JiraConnectionView>] : []),
    ],
    [t, names, canConfigure],
  );
  return (
    <>
      {connections.length === 0 ? <EmptyState title={t("integrations.connections.emptyTitle")} description={t("integrations.connections.empty")} /> : <DataTable columns={columns} data={connections} rowId={(connection) => connection.id} caption={t("integrations.connections.title")} />}
      {connections.length === 0 ? null : <PageNote>{t("integrations.connections.webhookHint")}</PageNote>}
    </>
  );
}

export function RulesTable({ rules, names }: { readonly rules: readonly RoutingRuleView[]; readonly names: CustomerNames }): ReactElement {
  const { t } = useTranslation();
  const canConfigure = usePermission("integraciones:configurar");
  const columns = useMemo<readonly DataColumn<RoutingRuleView>[]>(
    () => [
      { id: "customer", header: () => t(CUSTOMER_HEADER), cell: ({ row }) => <AvatarName name={nameOf(names, row.original.customerId)} /> },
      { id: "project", header: () => t("integrations.rules.project"), meta: { isMain: true }, cell: ({ row }) => row.original.jiraProjectKey },
      { id: "label", header: () => t("integrations.rules.label"), cell: ({ row }) => row.original.triggerLabel },
      { id: "mode", header: () => t("integrations.rules.mode"), meta: { priority: "secondary" }, cell: ({ row }) => t(MODE_LABELS[row.original.defaultMode].i18nKey) },
      ...(canConfigure ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <DeleteRule rule={row.original} /> } satisfies DataColumn<RoutingRuleView>] : []),
    ],
    [t, names, canConfigure],
  );
  return (
    <>
      {rules.length === 0 ? <EmptyState title={t("integrations.rules.emptyTitle")} description={t("integrations.rules.empty")} /> : <DataTable columns={columns} data={rules} rowId={(rule) => rule.id} caption={t("integrations.rules.title")} />}
    </>
  );
}

export function DeliveriesTable({ deliveries, names }: { readonly deliveries: readonly DeliveryView[]; readonly names: CustomerNames }): ReactElement {
  const { t, i18n } = useTranslation();
  const columns = useMemo<readonly DataColumn<DeliveryView>[]>(
    () => [
      { id: "createdAt", header: () => t("integrations.fields.createdAt"), cell: ({ row }) => <span className="tabular-nums">{formatDateTime(row.original.createdAt, i18n.language)}</span> },
      { id: "customer", header: () => t(CUSTOMER_HEADER), meta: { priority: "secondary" }, cell: ({ row }) => <AvatarName name={nameOf(names, row.original.customerId)} /> },
      { id: "issue", header: () => t("integrations.deliveries.issue"), cell: ({ row }) => row.original.jiraIssueKey },
      { id: "status", header: () => t("integrations.deliveries.status"), cell: ({ row }) => <StatusBadge tone={DELIVERY_TONES[row.original.status]} label={t(DELIVERY_STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "proposal", header: () => t("integrations.fields.proposal"), meta: { priority: "secondary" }, cell: ({ row }) => (row.original.proposalId === null ? t(NONE) : <ShortId value={row.original.proposalId} />) },
      { id: "error", header: () => t("integrations.deliveries.errorCode"), meta: { priority: "secondary" }, cell: ({ row }) => row.original.errorCode ?? t(NONE) },
      { id: "correlation", header: () => t("integrations.deliveries.correlation"), meta: { priority: "secondary" }, cell: ({ row }) => (row.original.correlationId === null ? t(NONE) : <ShortId value={row.original.correlationId} />) },
    ],
    [t, i18n.language, names],
  );
  return (
    <>
      {deliveries.length === 0 ? <EmptyState title={t("integrations.deliveries.emptyTitle")} description={t("integrations.deliveries.empty")} /> : <DataTable columns={columns} data={deliveries} rowId={(delivery) => delivery.id} caption={t("integrations.deliveries.title")} />}
    </>
  );
}

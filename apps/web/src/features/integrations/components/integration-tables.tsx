import type { DeliveryView, JiraConnectionView, RoutingRuleView } from "@agentlab/contracts/integrations";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmAction } from "../../../shared/components/confirm-action";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { formatDateTime } from "../../../format";
import { usePermission } from "../../auth/index";
import { useDeleteConnection, useDeleteRule } from "../api/integrations";
import { DELIVERY_STATUS_LABELS, DELIVERY_TONES, MODE_LABELS } from "./labels";
import { StatusBadge } from "../../../shared/components/status-badge";

const CUSTOMER_HEADER = "integrations.fields.customer";
const NONE = "common.none";

/** Customer id -> display name, from the customer list the page already loaded. */
export type CustomerNames = ReadonlyMap<string, string>;

function nameOf(names: CustomerNames, customerId: string): string {
  return names.get(customerId) ?? customerId;
}

function DeleteConnection({ id }: { readonly id: string }): ReactElement {
  const { t } = useTranslation();
  const remove = useDeleteConnection();
  return (
    <div className="flex flex-wrap gap-2">
      <ConfirmAction
        triggerLabel={t("integrations.connections.delete")}
        title={t("integrations.connections.confirmDelete.title")}
        description={t("integrations.connections.confirmDelete.description")}
        confirmLabel={t("integrations.connections.delete")}
        isPending={remove.isPending}
        onConfirm={() => { remove.mutate(id); }}
      />
      {remove.isError ? <span role="alert">{t("integrations.connections.deleteBlocked")}</span> : null}
    </div>
  );
}

function DeleteRule({ id }: { readonly id: string }): ReactElement {
  const { t } = useTranslation();
  const remove = useDeleteRule();
  return (
    <ConfirmAction
      triggerLabel={t("integrations.rules.delete")}
      title={t("integrations.rules.confirmDelete.title")}
      description={t("integrations.rules.confirmDelete.description")}
      confirmLabel={t("integrations.rules.delete")}
      isPending={remove.isPending}
      onConfirm={() => { remove.mutate(id); }}
    />
  );
}

export function ConnectionsTable({ connections, names }: { readonly connections: readonly JiraConnectionView[]; readonly names: CustomerNames }): ReactElement {
  const { t } = useTranslation();
  const canConfigure = usePermission("integraciones:configurar");
  const columns = useMemo<readonly DataColumn<JiraConnectionView>[]>(
    () => [
      { id: "customer", header: () => t(CUSTOMER_HEADER), cell: ({ row }) => nameOf(names, row.original.customerId) },
      { id: "site", header: () => t("integrations.connections.siteUrl"), cell: ({ row }) => row.original.siteUrl },
      { id: "webhook", header: () => t("integrations.connections.webhookUrl"), cell: ({ row }) => <code>{row.original.webhookPath}</code> },
      ...(canConfigure ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <DeleteConnection id={row.original.id} /> } satisfies DataColumn<JiraConnectionView>] : []),
    ],
    [t, names, canConfigure],
  );
  return (
    <>
      <DataTable columns={columns} data={connections} rowId={(connection) => connection.id} />
      {connections.length === 0 ? <p>{t("integrations.connections.empty")}</p> : <p>{t("integrations.connections.webhookHint")}</p>}
    </>
  );
}

export function RulesTable({ rules, names }: { readonly rules: readonly RoutingRuleView[]; readonly names: CustomerNames }): ReactElement {
  const { t } = useTranslation();
  const canConfigure = usePermission("integraciones:configurar");
  const columns = useMemo<readonly DataColumn<RoutingRuleView>[]>(
    () => [
      { id: "customer", header: () => t(CUSTOMER_HEADER), cell: ({ row }) => nameOf(names, row.original.customerId) },
      { id: "project", header: () => t("integrations.rules.project"), cell: ({ row }) => row.original.jiraProjectKey },
      { id: "label", header: () => t("integrations.rules.label"), cell: ({ row }) => row.original.triggerLabel },
      { id: "mode", header: () => t("integrations.rules.mode"), cell: ({ row }) => t(MODE_LABELS[row.original.defaultMode].i18nKey) },
      ...(canConfigure ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <DeleteRule id={row.original.id} /> } satisfies DataColumn<RoutingRuleView>] : []),
    ],
    [t, names, canConfigure],
  );
  return (
    <>
      <DataTable columns={columns} data={rules} rowId={(rule) => rule.id} />
      {rules.length === 0 ? <p>{t("integrations.rules.empty")}</p> : null}
    </>
  );
}

export function DeliveriesTable({ deliveries, names }: { readonly deliveries: readonly DeliveryView[]; readonly names: CustomerNames }): ReactElement {
  const { t, i18n } = useTranslation();
  const columns = useMemo<readonly DataColumn<DeliveryView>[]>(
    () => [
      { id: "createdAt", header: () => t("integrations.fields.createdAt"), cell: ({ row }) => formatDateTime(row.original.createdAt, i18n.language) },
      { id: "customer", header: () => t(CUSTOMER_HEADER), cell: ({ row }) => nameOf(names, row.original.customerId) },
      { id: "issue", header: () => t("integrations.deliveries.issue"), cell: ({ row }) => row.original.jiraIssueKey },
      { id: "status", header: () => t("integrations.deliveries.status"), cell: ({ row }) => <StatusBadge tone={DELIVERY_TONES[row.original.status]} label={t(DELIVERY_STATUS_LABELS[row.original.status].i18nKey)} /> },
      { id: "proposal", header: () => t("integrations.fields.proposal"), cell: ({ row }) => row.original.proposalId ?? t(NONE) },
      { id: "error", header: () => t("integrations.deliveries.errorCode"), cell: ({ row }) => row.original.errorCode ?? t(NONE) },
      { id: "correlation", header: () => t("integrations.deliveries.correlation"), cell: ({ row }) => (row.original.correlationId === null ? t(NONE) : <code>{row.original.correlationId}</code>) },
    ],
    [t, i18n.language, names],
  );
  return (
    <>
      <DataTable columns={columns} data={deliveries} rowId={(delivery) => delivery.id} />
      {deliveries.length === 0 ? <p>{t("integrations.deliveries.empty")}</p> : null}
    </>
  );
}

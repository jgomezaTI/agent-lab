import type { KnowledgeServerView } from "@agentlab/contracts/knowledge-mcp";
import { Badge } from "@agentlab/ui/components/badge";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { AvatarName } from "../../../shared/components/avatar";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { RowActions } from "../../../shared/components/row-actions";
import { formatDateTime } from "../../../format";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { useKnowledgeServers, useSyncKnowledgeServer } from "../api/knowledge-servers";
import { KnowledgeServerForm } from "./knowledge-server-form";
import { KNOWLEDGE_CHECK_LABELS, KNOWLEDGE_STATUS_LABELS, KNOWLEDGE_SYNC_LABELS } from "./labels";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useFormDialog } from "../../../shared/hooks/use-form-dialog";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";
import { PageNote, PageSection } from "../../../shared/components/page-section";
import { useFailureToast } from "../../../shared/hooks/use-failure-toast";
import { useToast } from "../../../shared/hooks/use-toast";

const SYNC_STARTED = { i18nKey: "toast.syncStarted" } as const;

function SyncButton({ id, name }: { readonly id: string; readonly name: string }): ReactElement {
  const { t } = useTranslation();
  const sync = useSyncKnowledgeServer();
  const toast = useToast();
  const failed = useFailureToast();
  const onSuccess = (): void => { toast.success(t(SYNC_STARTED.i18nKey)); };
  return (
    <RowActions
      name={name}
      actions={[
        {
          id: "sync",
          label: t("knowledgeMcp.syncAction"),
          icon: "refresh-cw",
          isPending: sync.isPending,
          onSelect: () => { sync.mutate(id, { onSuccess, onError: failed }); },
        },
      ]}
    />
  );
}

function StatusCell({ server }: { readonly server: KnowledgeServerView }): ReactElement {
  const { t } = useTranslation();
  const failing = server.checks.filter((check) => !check.isPassing).map((check) => t(KNOWLEDGE_CHECK_LABELS[check.check].i18nKey));
  const detail = failing.length > 0 ? t("knowledgeMcp.failingChecks", { checks: failing.join(", ") }) : undefined;
  return (
    <span className="flex items-center gap-2" title={detail}>
      <Badge variant={server.status === "compliant" ? "secondary" : "destructive"} className="w-fit">
        {t(KNOWLEDGE_STATUS_LABELS[server.status].i18nKey)}
      </Badge>
      {detail === undefined ? null : <span className="sr-only">{detail}</span>}
    </span>
  );
}

function useServerColumns(names: ReadonlyMap<string, string>): readonly DataColumn<KnowledgeServerView>[] {
  const { t, i18n } = useTranslation();
  const canSync = usePermission("servidores_mcp:sincronizar");
  return useMemo(
    () => [
      { id: "customer", header: () => t("knowledgeMcp.fields.customer"), cell: ({ row }) => <AvatarName name={names.get(row.original.customerId) ?? row.original.customerId} /> },
      { id: "clientId", header: () => t("knowledgeMcp.fields.clientId"), meta: { priority: "secondary" }, cell: ({ row }) => <code>{row.original.clientId}</code> },
      { id: "status", header: () => t("knowledgeMcp.fields.status"), cell: ({ row }) => <StatusCell server={row.original} /> },
      {
        id: "corpus",
        header: () => t("knowledgeMcp.fields.corpus"),
        meta: { priority: "wide" },
        cell: ({ row }) => t("knowledgeMcp.corpusSummary", { documents: row.original.documentCount, quarantined: row.original.quarantinedCount }),
      },
      { id: "sync", header: () => t("knowledgeMcp.fields.lastSync"), meta: { priority: "secondary" }, cell: ({ row }) => `${t(KNOWLEDGE_SYNC_LABELS[row.original.lastSyncStatus].i18nKey)} · ${row.original.lastSyncedAt === null ? t("common.none") : formatDateTime(row.original.lastSyncedAt, i18n.language)}` },
      ...(canSync ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <SyncButton id={row.original.id} name={row.original.clientId} /> } satisfies DataColumn<KnowledgeServerView>] : []),
    ],
    [t, i18n.language, names, canSync],
  );
}

/** Spec 017: per-client knowledge MCP servers (manuals and PRDs) next to the tool inventory, with the Slide 10 probe result. */
export function KnowledgeServersPanel(): ReactElement {
  const { t } = useTranslation();
  const register = useFormDialog("knowledge-server");
  const servers = useKnowledgeServers();
  const loaded = useCustomers().data?.items;
  const customers = useMemo(() => loaded ?? [], [loaded]);
  const names = useMemo(() => new Map(customers.map((customer) => [customer.id, customer.displayName])), [customers]);
  const columns = useServerColumns(names);
  const items = servers.data?.items ?? [];
  return (
    <PageSection title={t("knowledgeMcp.sectionTitle")} actions={<Can I="servidores_mcp:registrar" a="all"><FormDialogTrigger dialog={register} variant="outline">{t("actions.registerKnowledgeServer")}</FormDialogTrigger></Can>}>
      <div className="flex flex-col gap-2">
        <PageNote>{t("knowledgeMcp.description")}</PageNote>
        <p className="text-[13px] leading-5 text-muted-foreground">
          {t("mcpCatalog.compliance.slide10")} · {t("knowledgeMcp.quarantine.active")}
        </p>
      </div>
      <Can I="servidores_mcp:registrar" a="all">
        <FormDialog dialog={register} title={t("actions.registerKnowledgeServer")} size="sm" entity="knowledgeServer">
          <KnowledgeServerForm customers={customers} />
        </FormDialog>
      </Can>
      <ListState query={servers} isEmpty={items.length === 0} empty={<EmptyState title={t("knowledgeMcp.emptyTitle")} description={t("knowledgeMcp.empty")} />}>
        <DataTable columns={columns} data={items} rowId={(server) => server.id} caption={t("knowledgeMcp.sectionTitle")} />
      </ListState>
    </PageSection>
  );
}

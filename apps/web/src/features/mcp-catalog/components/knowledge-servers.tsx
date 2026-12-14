import type { KnowledgeServerView } from "@agentlab/contracts/knowledge-mcp";
import { Badge } from "@agentlab/ui/components/badge";
import { Button } from "@agentlab/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@agentlab/ui/components/card";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { formatDateTime } from "../../../format";
import { Can, usePermission } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { useKnowledgeServers, useSyncKnowledgeServer } from "../api/knowledge-servers";
import { KnowledgeServerForm } from "./knowledge-server-form";
import { KNOWLEDGE_CHECK_LABELS, KNOWLEDGE_STATUS_LABELS, KNOWLEDGE_SYNC_LABELS } from "./labels";
import { CreateSection } from "../../../shared/components/create-section";
import type { CreateSectionState } from "../../../shared/hooks/use-create-section";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";

function SyncButton({ id }: { readonly id: string }): ReactElement {
  const { t } = useTranslation();
  const sync = useSyncKnowledgeServer();
  return (
    <Button type="button" disabled={sync.isPending} onClick={() => { sync.mutate(id); }}>
      {t("knowledgeMcp.syncAction")}
    </Button>
  );
}

function StatusCell({ server }: { readonly server: KnowledgeServerView }): ReactElement {
  const { t } = useTranslation();
  const failing = server.checks.filter((check) => !check.isPassing).map((check) => t(KNOWLEDGE_CHECK_LABELS[check.check].i18nKey));
  return (
    <div className="flex flex-col gap-1">
      <Badge variant={server.status === "compliant" ? "secondary" : "destructive"} className="w-fit">
        {t(KNOWLEDGE_STATUS_LABELS[server.status].i18nKey)}
      </Badge>
      {failing.length > 0 ? <span>{t("knowledgeMcp.failingChecks", { checks: failing.join(", ") })}</span> : null}
    </div>
  );
}

function useServerColumns(names: ReadonlyMap<string, string>): readonly DataColumn<KnowledgeServerView>[] {
  const { t, i18n } = useTranslation();
  const canSync = usePermission("servidores_mcp:sincronizar");
  return useMemo(
    () => [
      { id: "customer", header: () => t("knowledgeMcp.fields.customer"), cell: ({ row }) => names.get(row.original.customerId) ?? row.original.customerId },
      { id: "clientId", header: () => t("knowledgeMcp.fields.clientId"), cell: ({ row }) => <code>{row.original.clientId}</code> },
      { id: "status", header: () => t("knowledgeMcp.fields.status"), cell: ({ row }) => <StatusCell server={row.original} /> },
      {
        id: "corpus",
        header: () => t("knowledgeMcp.fields.corpus"),
        cell: ({ row }) => t("knowledgeMcp.corpusSummary", { documents: row.original.documentCount, quarantined: row.original.quarantinedCount }),
      },
      { id: "sync", header: () => t("knowledgeMcp.fields.lastSync"), cell: ({ row }) => `${t(KNOWLEDGE_SYNC_LABELS[row.original.lastSyncStatus].i18nKey)} · ${row.original.lastSyncedAt === null ? t("common.none") : formatDateTime(row.original.lastSyncedAt, i18n.language)}` },
      ...(canSync ? [{ id: "actions", header: () => t("common.actions"), cell: ({ row }) => <SyncButton id={row.original.id} /> } satisfies DataColumn<KnowledgeServerView>] : []),
    ],
    [t, i18n.language, names, canSync],
  );
}

/** Spec 017: per-client knowledge MCP servers (manuals and PRDs) next to the tool inventory, with the Slide 10 probe result. */
export function KnowledgeServersPanel({ section }: { readonly section: CreateSectionState }): ReactElement {
  const { t } = useTranslation();
  const servers = useKnowledgeServers();
  const loaded = useCustomers().data?.items;
  const customers = useMemo(() => loaded ?? [], [loaded]);
  const names = useMemo(() => new Map(customers.map((customer) => [customer.id, customer.displayName])), [customers]);
  const columns = useServerColumns(names);
  const items = servers.data?.items ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("mcpCatalog.type.knowledge")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">{t("mcpCatalog.compliance.slide10")}</Badge>
          <Badge variant="outline">{t("knowledgeMcp.quarantine.active")}</Badge>
        </div>
        <p>{t("knowledgeMcp.description")}</p>
        <ListState query={servers} isEmpty={items.length === 0} empty={<EmptyState message={t("knowledgeMcp.empty")} />}>
          <DataTable columns={columns} data={items} rowId={(server) => server.id} />
        </ListState>
        <Can I="servidores_mcp:registrar" a="all">
          <CreateSection section={section} title={t("actions.registerKnowledgeServer")}>
            <KnowledgeServerForm customers={customers} />
          </CreateSection>
        </Can>
      </CardContent>
    </Card>
  );
}

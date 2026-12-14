import type { CustomerView } from "@agentlab/contracts/clients";
import type { VaultStatusView } from "@agentlab/contracts/integrations";
import { Badge } from "@agentlab/ui/components/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@agentlab/ui/components/card";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Pager } from "../../../shared/components/pager";
import { Can } from "../../auth/index";
import { useCustomers } from "../../clients/index";
import { useConnections, useDeliveries, useRules, useVaultStatus } from "../api/integrations";
import { useIntegrationsSearch } from "../hooks/use-integrations-search";
import { ConnectionForm } from "./connection-form";
import { RuleForm } from "./rule-form";
import { ConnectionsTable, DeliveriesTable, RulesTable, type CustomerNames } from "./integration-tables";
import { BACKEND_LABELS, backendBadge } from "./labels";
import { PageLayout } from "../../../shared/components/page-layout";
import { PageNote, PageSection } from "../../../shared/components/page-section";
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection, type CreateSectionState } from "../../../shared/hooks/use-create-section";
import { ListState } from "../../../shared/components/list-state";

function VaultCard({ status }: { readonly status: VaultStatusView | undefined }): ReactElement {
  const { t } = useTranslation();
  return (
    <Card className="max-w-xl">
      <CardHeader className="p-4 pb-3">
        <CardTitle>{t("integrations.aws.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 p-4 pt-0">
        {status === undefined ? (
          <p>{t("common.loading")}</p>
        ) : (
          <>
          <Badge variant={status.backend === "local_dev_encrypted" ? "secondary" : "default"} className="w-fit">
            {t(backendBadge(status).i18nKey)}
          </Badge>
          <dl className="grid grid-cols-[120px_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("integrations.vault.backend")}</dt>
            <dd>{t(BACKEND_LABELS[status.backend].i18nKey)}</dd>
            <dt className="text-muted-foreground">{t("integrations.vault.environment")}</dt>
            <dd>
              {status.environment} ({status.isProduction ? t("integrations.vault.production") : t("integrations.vault.development")})
            </dd>
          </dl>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const NEW_CONNECTION = { i18nKey: "actions.newJiraConnection" } as const;
const NEW_RULE = { i18nKey: "actions.newRoutingRule" } as const;

type Pages = ReturnType<typeof useIntegrationsSearch>;

function ConnectionsSection({ customers, names, section }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames; readonly section: CreateSectionState }): ReactElement {
  const { t } = useTranslation();
  const connections = useConnections();
  return (
    <PageSection title={t("integrations.connections.title")} level={3}>
      <Can I="integraciones:configurar" a="all">
        <CreateSection section={section} title={t(NEW_CONNECTION.i18nKey)}><ConnectionForm customers={customers} /></CreateSection>
      </Can>
      <ListState query={connections}><ConnectionsTable connections={connections.data?.items ?? []} names={names} /></ListState>
    </PageSection>
  );
}

function RulesSection({ customers, names, search }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const rules = useRules(pages.rulesPage);
  const section = useCreateSection("create-routing-rule");
  return (
    <PageSection title={t("integrations.rules.title")} level={3} actions={<Can I="integraciones:configurar" a="all"><CreateTrigger section={section} label={t(NEW_RULE.i18nKey)} variant="outline" /></Can>}>
      <Can I="integraciones:configurar" a="all">
        <CreateSection section={section} title={t(NEW_RULE.i18nKey)}><RuleForm customers={customers} /></CreateSection>
      </Can>
      <ListState query={rules}><RulesTable rules={rules.data?.items ?? []} names={names} /></ListState>
      <Pager page={pages.rulesPage} pageSize={rules.data?.pageSize ?? 1} total={rules.data?.total ?? 0} onPage={(page) => { setPages({ ...pages, rulesPage: page }); }} />
    </PageSection>
  );
}

function DeliveriesSection({ names, search }: { readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const deliveries = useDeliveries(pages.deliveriesPage);
  return (
    <PageSection title={t("integrations.deliveries.title")} level={3}>
      <ListState query={deliveries}><DeliveriesTable deliveries={deliveries.data?.items ?? []} names={names} /></ListState>
      <Pager
        page={pages.deliveriesPage}
        pageSize={deliveries.data?.pageSize ?? 1}
        total={deliveries.data?.total ?? 0}
        onPage={(page) => { setPages({ ...pages, deliveriesPage: page }); }}
      />
    </PageSection>
  );
}

/** What Jira sees: the webhook answers and the fixed es-CL comment texts (no ticket text is ever echoed). */
function JiraGuide(): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex max-w-prose flex-col gap-2 text-sm">
      <p className="text-muted-foreground">{t("integrations.jira.answers", { accepted: t("integrations.status.accepted"), duplicate: t("integrations.status.duplicate") })}</p>
      <p className="font-medium">{t("integrations.jira.commentPreview")}</p>
      <ul className="list-disc pl-6 text-muted-foreground">
        <li>{t("integrations.jira.commentHeader")}</li>
        <li>{t("integrations.jira.unmappedComment")}</li>
      </ul>
    </div>
  );
}

export function IntegrationsPage(): ReactElement {
  const { t } = useTranslation();
  const search = useIntegrationsSearch();
  const customers = useCustomers();
  const vault = useVaultStatus();
  const connection = useCreateSection("create-jira-connection");
  const customerItems = useMemo(() => customers.data?.items ?? [], [customers.data]);
  const names = useMemo(() => new Map(customerItems.map((customer) => [customer.id, customer.displayName])), [customerItems]);
  return (
    <PageLayout title={t("integrations.title")} description={t("pages.integrations.description")} actions={<Can I="integraciones:configurar" a="all"><CreateTrigger section={connection} label={t(NEW_CONNECTION.i18nKey)} /></Can>}>
      <PageNote>{t("integrations.intro")}</PageNote>
      <VaultCard status={vault.data} />
      <PageSection title={t("integrations.jira.title")}>
        <JiraGuide />
        <div className="mt-5 flex flex-col gap-8">
          <ConnectionsSection customers={customerItems} names={names} section={connection} />
          <RulesSection customers={customerItems} names={names} search={search} />
          <DeliveriesSection names={names} search={search} />
        </div>
      </PageSection>
    </PageLayout>
  );
}

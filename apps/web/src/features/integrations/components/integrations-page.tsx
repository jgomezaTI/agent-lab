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
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection, type CreateSectionState } from "../../../shared/hooks/use-create-section";
import { ListState } from "../../../shared/components/list-state";

function VaultCard({ status }: { readonly status: VaultStatusView | undefined }): ReactElement {
  const { t } = useTranslation();
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>{t("integrations.aws.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {status === undefined ? (
          <p>{t("common.loading")}</p>
        ) : (
          <>
          <Badge variant={status.backend === "local_dev_encrypted" ? "outline" : "default"} className="w-fit">
            {t(backendBadge(status).i18nKey)}
          </Badge>
          <dl className="grid grid-cols-2 gap-1">
            <dt>{t("integrations.vault.backend")}</dt>
            <dd>{t(BACKEND_LABELS[status.backend].i18nKey)}</dd>
            <dt>{t("integrations.vault.environment")}</dt>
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
    <section className="flex flex-col gap-2" aria-labelledby="jira-connections">
      <h3 id="jira-connections" className="text-lg font-semibold">{t("integrations.connections.title")}</h3>
      <Can I="integraciones:configurar" a="all">
        <CreateSection section={section} title={t(NEW_CONNECTION.i18nKey)}><ConnectionForm customers={customers} /></CreateSection>
      </Can>
      <ListState query={connections}><ConnectionsTable connections={connections.data?.items ?? []} names={names} /></ListState>
    </section>
  );
}

function RulesSection({ customers, names, search }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const rules = useRules(pages.rulesPage);
  const section = useCreateSection("create-routing-rule");
  return (
    <section className="flex flex-col gap-2" aria-labelledby="jira-rules">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="jira-rules" className="text-lg font-semibold">{t("integrations.rules.title")}</h3>
        <Can I="integraciones:configurar" a="all"><CreateTrigger section={section} label={t(NEW_RULE.i18nKey)} variant="outline" /></Can>
      </div>
      <Can I="integraciones:configurar" a="all">
        <CreateSection section={section} title={t(NEW_RULE.i18nKey)}><RuleForm customers={customers} /></CreateSection>
      </Can>
      <ListState query={rules}><RulesTable rules={rules.data?.items ?? []} names={names} /></ListState>
      <Pager page={pages.rulesPage} pageSize={rules.data?.pageSize ?? 1} total={rules.data?.total ?? 0} onPage={(page) => { setPages({ ...pages, rulesPage: page }); }} />
    </section>
  );
}

function DeliveriesSection({ names, search }: { readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const deliveries = useDeliveries(pages.deliveriesPage);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="jira-deliveries">
      <h3 id="jira-deliveries" className="text-lg font-semibold">{t("integrations.deliveries.title")}</h3>
      <ListState query={deliveries}><DeliveriesTable deliveries={deliveries.data?.items ?? []} names={names} /></ListState>
      <Pager
        page={pages.deliveriesPage}
        pageSize={deliveries.data?.pageSize ?? 1}
        total={deliveries.data?.total ?? 0}
        onPage={(page) => { setPages({ ...pages, deliveriesPage: page }); }}
      />
    </section>
  );
}

/** What Jira sees: the webhook answers and the fixed es-CL comment texts (no ticket text is ever echoed). */
function JiraGuide(): ReactElement {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <p>{t("integrations.jira.answers", { accepted: t("integrations.status.accepted"), duplicate: t("integrations.status.duplicate") })}</p>
      <p className="font-medium">{t("integrations.jira.commentPreview")}</p>
      <ul className="list-disc pl-6">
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
      <p>{t("integrations.intro")}</p>
      <VaultCard status={vault.data} />
      <section className="flex flex-col gap-4" aria-labelledby="jira-automation">
        <h2 id="jira-automation" className="text-lg font-semibold">{t("integrations.jira.title")}</h2>
        <JiraGuide />
        <ConnectionsSection customers={customerItems} names={names} section={connection} />
        <RulesSection customers={customerItems} names={names} search={search} />
        <DeliveriesSection names={names} search={search} />
      </section>
    </PageLayout>
  );
}

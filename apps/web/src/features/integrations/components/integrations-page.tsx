import type { CustomerView } from "@agentlab/contracts/clients";
import type { VaultStatusView } from "@agentlab/contracts/integrations";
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
import { BACKEND_LABELS } from "./labels";

function VaultCard({ status }: { readonly status: VaultStatusView | undefined }): ReactElement {
  const { t } = useTranslation();
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>{t("integrations.vault.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {status === undefined ? (
          <p>{t("common.loading")}</p>
        ) : (
          <dl className="grid grid-cols-2 gap-1">
            <dt>{t("integrations.vault.backend")}</dt>
            <dd>{t(BACKEND_LABELS[status.backend].i18nKey)}</dd>
            <dt>{t("integrations.vault.environment")}</dt>
            <dd>
              {status.environment} ({status.isProduction ? t("integrations.vault.production") : t("integrations.vault.development")})
            </dd>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

type Pages = ReturnType<typeof useIntegrationsSearch>;

function ConnectionsSection({ customers, names }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames }): ReactElement {
  const { t } = useTranslation();
  const connections = useConnections();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="jira-connections">
      <h2 id="jira-connections" className="text-lg font-semibold">{t("integrations.connections.title")}</h2>
      <ConnectionsTable connections={connections.data?.items ?? []} names={names} />
      <Can I="integraciones:configurar" a="all">
        <ConnectionForm customers={customers} />
      </Can>
    </section>
  );
}

function RulesSection({ customers, names, search }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const rules = useRules(pages.rulesPage);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="jira-rules">
      <h2 id="jira-rules" className="text-lg font-semibold">{t("integrations.rules.title")}</h2>
      <RulesTable rules={rules.data?.items ?? []} names={names} />
      <Pager page={pages.rulesPage} pageSize={rules.data?.pageSize ?? 1} total={rules.data?.total ?? 0} onPage={(page) => { setPages({ ...pages, rulesPage: page }); }} />
      <Can I="integraciones:configurar" a="all">
        <RuleForm customers={customers} />
      </Can>
    </section>
  );
}

function DeliveriesSection({ names, search }: { readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const deliveries = useDeliveries(pages.deliveriesPage);
  return (
    <section className="flex flex-col gap-2" aria-labelledby="jira-deliveries">
      <h2 id="jira-deliveries" className="text-lg font-semibold">{t("integrations.deliveries.title")}</h2>
      <DeliveriesTable deliveries={deliveries.data?.items ?? []} names={names} />
      <Pager
        page={pages.deliveriesPage}
        pageSize={deliveries.data?.pageSize ?? 1}
        total={deliveries.data?.total ?? 0}
        onPage={(page) => { setPages({ ...pages, deliveriesPage: page }); }}
      />
    </section>
  );
}

export function IntegrationsPage(): ReactElement {
  const { t } = useTranslation();
  const search = useIntegrationsSearch();
  const customers = useCustomers();
  const vault = useVaultStatus();
  const customerItems = useMemo(() => customers.data?.items ?? [], [customers.data]);
  const names = useMemo(() => new Map(customerItems.map((customer) => [customer.id, customer.displayName])), [customerItems]);
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">{t("nav.integrations")}</h1>
      <p>{t("integrations.intro")}</p>
      <VaultCard status={vault.data} />
      <ConnectionsSection customers={customerItems} names={names} />
      <RulesSection customers={customerItems} names={names} search={search} />
      <DeliveriesSection names={names} search={search} />
    </main>
  );
}

import { Skeleton } from "@agentlab/ui/components/skeleton";
import type { CustomerView } from "@agentlab/contracts/clients";
import type { VaultStatusView } from "@agentlab/contracts/integrations";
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
import { ListBlock, PageNote, PageSection } from "../../../shared/components/page-section";
import { StatusBadge } from "../../../shared/components/status-badge";
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection } from "../../../shared/hooks/use-create-section";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useFormDialog, type FormDialogState } from "../../../shared/hooks/use-form-dialog";
import { ListState } from "../../../shared/components/list-state";

/** Secret store status as a two-column definition list (state, backend, environment); below 640 px each label sits above its value (spec 020 FR-016, review B5). */
function VaultSummary({ status }: { readonly status: VaultStatusView | undefined }): ReactElement {
  const { t } = useTranslation();
  if (status === undefined) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        <span className="sr-only">{t("common.loading")}</span>
        <Skeleton aria-hidden="true" className="h-5 w-48" />
        <Skeleton aria-hidden="true" className="h-5 w-48" />
      </div>
    );
  }
  const tone = status.backend === "local_dev_encrypted" ? "neutral" : "success";
  return (
    <dl className="grid max-w-[640px] grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-y-2">
      <dt className="text-[13px] text-muted-foreground">{t("integrations.vault.status")}</dt>
      <dd className="min-w-0 break-words"><StatusBadge tone={tone} label={t(backendBadge(status).i18nKey)} /></dd>
      <dt className="text-[13px] text-muted-foreground">{t("integrations.vault.backend")}</dt>
      <dd className="min-w-0 break-words">{t(BACKEND_LABELS[status.backend].i18nKey)}</dd>
      <dt className="text-[13px] text-muted-foreground">{t("integrations.vault.environment")}</dt>
      <dd className="min-w-0 break-words">
        {status.environment} ({status.isProduction ? t("integrations.vault.production") : t("integrations.vault.development")})
      </dd>
    </dl>
  );
}

const NEW_CONNECTION = { i18nKey: "actions.newJiraConnection" } as const;
const NEW_RULE = { i18nKey: "actions.newRoutingRule" } as const;

type Pages = ReturnType<typeof useIntegrationsSearch>;

function ConnectionsSection({ customers, names, create }: { readonly customers: readonly CustomerView[]; readonly names: CustomerNames; readonly create: FormDialogState }): ReactElement {
  const { t } = useTranslation();
  const connections = useConnections();
  return (
    <PageSection title={t("integrations.connections.title")}>
      <JiraGuide />
      <Can I="integraciones:configurar" a="all">
        <FormDialog dialog={create} title={t(NEW_CONNECTION.i18nKey)} size="sm" entity="connection"><ConnectionForm customers={customers} /></FormDialog>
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
    <PageSection title={t("integrations.rules.title")}  actions={<Can I="integraciones:configurar" a="all"><CreateTrigger section={section} label={t(NEW_RULE.i18nKey)} variant="outline" /></Can>}>
      <Can I="integraciones:configurar" a="all">
        <CreateSection section={section} title={t(NEW_RULE.i18nKey)} entity="rule"><RuleForm customers={customers} /></CreateSection>
      </Can>
      <ListBlock>
        <ListState query={rules}><RulesTable rules={rules.data?.items ?? []} names={names} /></ListState>
        <Pager page={pages.rulesPage} pageSize={rules.data?.pageSize ?? 1} total={rules.data?.total ?? 0} onPage={(page) => { setPages({ ...pages, rulesPage: page }); }} />
      </ListBlock>
    </PageSection>
  );
}

function DeliveriesSection({ names, search }: { readonly names: CustomerNames; readonly search: Pages }): ReactElement {
  const { t } = useTranslation();
  const [pages, setPages] = search;
  const deliveries = useDeliveries(pages.deliveriesPage);
  return (
    <PageSection title={t("integrations.deliveries.title")} >
      <ListBlock>
        <ListState query={deliveries}><DeliveriesTable deliveries={deliveries.data?.items ?? []} names={names} /></ListState>
        <Pager
          page={pages.deliveriesPage}
          pageSize={deliveries.data?.pageSize ?? 1}
          total={deliveries.data?.total ?? 0}
          onPage={(page) => { setPages({ ...pages, deliveriesPage: page }); }}
        />
      </ListBlock>
    </PageSection>
  );
}

/** What Jira sees: the webhook answers and the fixed es-CL comment texts (no ticket text is ever echoed), collapsed by default. */
function JiraGuide(): ReactElement {
  const { t } = useTranslation();
  return (
    <details className="rounded-lg bg-muted/50 px-4 py-3">
      <summary className="flex min-h-9 cursor-pointer items-center text-sm font-medium">{t("integrations.jira.guideSummary")}</summary>
      <div className="flex max-w-[65ch] flex-col gap-2 pt-3 text-sm leading-5">
        <p className="text-muted-foreground">{t("integrations.jira.answers", { accepted: t("integrations.status.accepted"), duplicate: t("integrations.status.duplicate") })}</p>
        <p className="font-medium">{t("integrations.jira.commentPreview")}</p>
        <ul className="list-disc pl-6 text-muted-foreground">
          <li>{t("integrations.jira.commentHeader")}</li>
          <li>{t("integrations.jira.unmappedComment")}</li>
        </ul>
      </div>
    </details>
  );
}

export function IntegrationsPage(): ReactElement {
  const { t } = useTranslation();
  const search = useIntegrationsSearch();
  const customers = useCustomers();
  const vault = useVaultStatus();
  const connection = useFormDialog("jira-connection");
  const customerItems = useMemo(() => customers.data?.items ?? [], [customers.data]);
  const names = useMemo(() => new Map(customerItems.map((customer) => [customer.id, customer.displayName])), [customerItems]);
  return (
    <PageLayout icon="link" title={t("integrations.title")} description={t("pages.integrations.description")} actions={<Can I="integraciones:configurar" a="all"><FormDialogTrigger dialog={connection} isFallback>{t(NEW_CONNECTION.i18nKey)}</FormDialogTrigger></Can>}>
      <PageNote>{t("integrations.intro")}</PageNote>
      <PageSection title={t("integrations.vault.sectionTitle")}>
        <VaultSummary status={vault.data} />
      </PageSection>
      <ConnectionsSection customers={customerItems} names={names} create={connection} />
      <RulesSection customers={customerItems} names={names} search={search} />
      <DeliveriesSection names={names} search={search} />
    </PageLayout>
  );
}

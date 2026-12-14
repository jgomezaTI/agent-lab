import type { CustomerView, RepositoryView } from "@agentlab/contracts/clients";
import type { ScanSnapshotView } from "@agentlab/contracts/scanner";
import { Button } from "@agentlab/ui/components/button";
import { useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { Can } from "../../auth/index";
import { useClientsPage } from "../hooks/use-clients-page";
import { useCustomers, useRepositories, useScanRepository } from "../api/clients";
import { CustomerForm } from "./customer-form";
import { ProductForm } from "./product-form";
import { RepositoryForm } from "./repository-form";
import { ROLE_LABELS, SCAN_LABELS } from "./labels";
import { PageLayout } from "../../../shared/components/page-layout";
import { HeaderAction } from "../../../shared/components/header-action";

function ScanSummary({ snapshot }: { readonly snapshot: ScanSnapshotView }): ReactElement {
  const { t } = useTranslation();
  const key = SCAN_LABELS[snapshot.status].i18nKey;
  return (
    <p role="status">
      {t(key, { files: snapshot.scannedFileCount, endpoints: snapshot.discoveredEndpoints.length, tools: snapshot.discoveredToolsCount })}
    </p>
  );
}

function RepositoryActions({ repository }: { readonly repository: RepositoryView }): ReactElement {
  const { t } = useTranslation();
  const scan = useScanRepository();
  return (
    <>
      <Can I="repositorios:escanear" a="all">
        <Button type="button" disabled={scan.isPending} onClick={() => {
          scan.mutate(repository.id);
        }}>
          {t("repos.actions.scan")}
        </Button>
      </Can>
      {scan.data ? <ScanSummary snapshot={scan.data} /> : null}
    </>
  );
}

function useRepositoryColumns(): readonly DataColumn<RepositoryView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "gitUrl", header: () => t("repos.fields.gitUrl"), cell: ({ row }) => row.original.gitUrl },
      { id: "role", header: () => t("repos.fields.role"), cell: ({ row }) => t(ROLE_LABELS[row.original.repoRole].i18nKey) },
      { id: "productionBranch", header: () => t("repos.fields.productionBranch"), cell: ({ row }) => row.original.productionBranch },
      { id: "integrationBranch", header: () => t("repos.fields.integrationBranch"), cell: ({ row }) => row.original.integrationBranch },
      { id: "scannedFiles", header: () => t("repos.fields.scannedFiles"), cell: ({ row }) => row.original.lastScannedFileCount ?? t("common.none") },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <RepositoryActions repository={row.original} /> },
    ],
    [t],
  );
}

function CustomersSection({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="clients-heading" className="flex flex-col gap-2">
      <h2 id="clients-heading">{t("clients.title")}</h2>
      <ul>
        {customers.map((customer) => (
          <li key={customer.id}>
            {customer.displayName} ({customer.slug})
          </li>
        ))}
      </ul>
      <Can I="clients:crear" a="all">
        <div id="create-customer">
          <CustomerForm />
        </div>
      </Can>
      <Can I="productos:crear" a="all">
        <ProductForm customers={customers} />
      </Can>
    </section>
  );
}

function RepositoriesTable({ repositories }: { readonly repositories: readonly RepositoryView[] }): ReactElement {
  const { t } = useTranslation();
  const columns = useRepositoryColumns();
  return (
    <>
      <DataTable columns={columns} data={repositories} rowId={(repository) => repository.id} />
      {repositories.length === 0 ? <p>{t("repos.empty")}</p> : null}
    </>
  );
}

export function ClientsPage(): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useClientsPage();
  const customers = useCustomers();
  const repositories = useRepositories(page);
  const customerItems = customers.data?.items ?? [];
  return (
    <PageLayout title={t("nav.clientsRepos")} description={t("pages.clients.description")} actions={<Can I="clients:crear" a="all"><HeaderAction label={t("actions.newClient")} targetId="create-customer" /></Can>}>
      <CustomersSection customers={customerItems} />
      <section aria-labelledby="repos-heading" className="flex flex-col gap-2">
        <h2 id="repos-heading">{t("repos.title")}</h2>
        <RepositoriesTable repositories={repositories.data?.items ?? []} />
        <Pager page={page} pageSize={repositories.data?.pageSize ?? 1} total={repositories.data?.total ?? 0} onPage={setPage} />
        <Can I="repositorios:crear" a="all">
          <RepositoryForm customers={customerItems} />
        </Can>
      </section>
    </PageLayout>
  );
}

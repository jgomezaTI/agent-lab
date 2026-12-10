import type { CustomerView, RepositoryView } from "@agentlab/contracts/clients";
import type { ScanSnapshotView } from "@agentlab/contracts/scanner";
import { Button } from "@agentlab/ui/components/button";
import { useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Pager } from "../../../shared/components/pager";
import { can, useCurrentSession } from "../../auth/index";
import { useCustomers, useRepositories, useScanRepository } from "../api/clients";
import { CustomerForm } from "./customer-form";
import { ProductForm } from "./product-form";
import { RepositoryForm } from "./repository-form";
import { ROLE_LABELS, SCAN_LABELS } from "./labels";

function ScanSummary({ snapshot }: { readonly snapshot: ScanSnapshotView }): ReactElement {
  const { t } = useTranslation();
  const key = SCAN_LABELS[snapshot.status].i18nKey;
  return (
    <p role="status">
      {t(key, { files: snapshot.scannedFileCount, endpoints: snapshot.discoveredEndpoints.length, tools: snapshot.discoveredToolsCount })}
    </p>
  );
}

function RepositoryRow({ repository, canScan }: { readonly repository: RepositoryView; readonly canScan: boolean }): ReactElement {
  const { t } = useTranslation();
  const scan = useScanRepository();
  return (
    <tr>
      <td>{repository.gitUrl}</td>
      <td>{t(ROLE_LABELS[repository.repoRole].i18nKey)}</td>
      <td>{repository.productionBranch}</td>
      <td>{repository.integrationBranch}</td>
      <td>{repository.lastScannedFileCount ?? t("common.none")}</td>
      <td>
        {canScan ? (
          <Button type="button" disabled={scan.isPending} onClick={() => {
            scan.mutate(repository.id);
          }}>
            {t("repos.actions.scan")}
          </Button>
        ) : null}
        {scan.data ? <ScanSummary snapshot={scan.data} /> : null}
      </td>
    </tr>
  );
}

function CustomersSection({ customers }: { readonly customers: readonly CustomerView[] }): ReactElement {
  const { t } = useTranslation();
  const session = useCurrentSession();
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
      {can(session, "clients:crear") ? <CustomerForm /> : null}
      {can(session, "productos:crear") ? <ProductForm customers={customers} /> : null}
    </section>
  );
}

function RepositoriesTable({ repositories }: { readonly repositories: readonly RepositoryView[] }): ReactElement {
  const { t } = useTranslation();
  const session = useCurrentSession();
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">{t("repos.fields.gitUrl")}</th>
            <th scope="col">{t("repos.fields.role")}</th>
            <th scope="col">{t("repos.fields.productionBranch")}</th>
            <th scope="col">{t("repos.fields.integrationBranch")}</th>
            <th scope="col">{t("repos.fields.scannedFiles")}</th>
            <th scope="col">{t("common.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {repositories.map((repository) => (
            <RepositoryRow key={repository.id} repository={repository} canScan={can(session, "repositorios:escanear")} />
          ))}
        </tbody>
      </table>
      {repositories.length === 0 ? <p>{t("repos.empty")}</p> : null}
    </>
  );
}

export function ClientsPage(): ReactElement {
  const { t } = useTranslation();
  const session = useCurrentSession();
  const [page, setPage] = useState(1);
  const customers = useCustomers();
  const repositories = useRepositories(page);
  const customerItems = customers.data?.items ?? [];
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1 className="text-xl font-semibold">{t("nav.clientsRepos")}</h1>
      <CustomersSection customers={customerItems} />
      <section aria-labelledby="repos-heading" className="flex flex-col gap-2">
        <h2 id="repos-heading">{t("repos.title")}</h2>
        <RepositoriesTable repositories={repositories.data?.items ?? []} />
        <Pager page={page} pageSize={repositories.data?.pageSize ?? 1} total={repositories.data?.total ?? 0} onPage={setPage} />
        {can(session, "repositorios:crear") ? <RepositoryForm customers={customerItems} /> : null}
      </section>
    </main>
  );
}

import type { CustomerView, RepositoryView } from "@agentlab/contracts/clients";
import type { ScanSnapshotView } from "@agentlab/contracts/scanner";
import { Button } from "@agentlab/ui/components/button";
import { useId, useMemo, useState, type ReactElement, type ReactNode } from "react";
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
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection, type CreateSectionState } from "../../../shared/hooks/use-create-section";
import { useDebouncedValue } from "../../../shared/hooks/use-debounced-value";
import { EmptyState } from "../../../shared/components/empty-state";
import { Input, Label } from "../../../shared/components/form-fields";
import { ListState } from "../../../shared/components/list-state";

const NEW_CLIENT = { i18nKey: "actions.newClient" } as const;
const NEW_PRODUCT = { i18nKey: "actions.newProduct" } as const;
const NEW_REPOSITORY = { i18nKey: "actions.newRepository" } as const;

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

function SectionHeading({ id, title, children }: { readonly id: string; readonly title: string; readonly children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="text-lg font-semibold">{title}</h2>
      {children}
    </div>
  );
}

const SEARCH_DELAY_MS = 300;

/** Customers list with the server-side `q` search, debounced 300 ms (spec 019 T014). */
function CustomersSection({ product }: { readonly product: CreateSectionState }): ReactElement {
  const { t } = useTranslation();
  const searchId = useId();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const listed = useCustomers(1, q);
  const customers: readonly CustomerView[] = listed.data?.items ?? [];
  return (
    <section aria-labelledby="clients-heading" className="flex flex-col gap-2">
      <SectionHeading id="clients-heading" title={t("clients.title")}>
        <Can I="productos:crear" a="all"><CreateTrigger section={product} label={t(NEW_PRODUCT.i18nKey)} variant="outline" /></Can>
      </SectionHeading>
      <div className="flex max-w-xs flex-col gap-1">
        <Label htmlFor={searchId}>{t("clients.search")}</Label>
        <Input id={searchId} type="search" value={search} onChange={(event) => { setSearch(event.target.value); }} />
      </div>
      <ListState query={listed} isEmpty={customers.length === 0 && q !== ""} empty={<EmptyState message={t("clients.noMatch")} />}>
        <ul>
          {customers.map((customer) => (
            <li key={customer.id}>
              {customer.displayName} ({customer.slug})
            </li>
          ))}
        </ul>
      </ListState>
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
  const customer = useCreateSection("create-customer");
  const product = useCreateSection("create-product");
  const repository = useCreateSection("create-repository");
  return (
    <PageLayout title={t("nav.clientsRepos")} description={t("pages.clients.description")} actions={<Can I="clients:crear" a="all"><CreateTrigger section={customer} label={t(NEW_CLIENT.i18nKey)} /></Can>}>
      <Can I="clients:crear" a="all">
        <CreateSection section={customer} title={t(NEW_CLIENT.i18nKey)}><CustomerForm /></CreateSection>
      </Can>
      <Can I="productos:crear" a="all">
        <CreateSection section={product} title={t(NEW_PRODUCT.i18nKey)}><ProductForm customers={customerItems} /></CreateSection>
      </Can>
      <CustomersSection product={product} />
      <section aria-labelledby="repos-heading" className="flex flex-col gap-2">
        <SectionHeading id="repos-heading" title={t("repos.title")}>
          <Can I="repositorios:crear" a="all"><CreateTrigger section={repository} label={t(NEW_REPOSITORY.i18nKey)} variant="outline" /></Can>
        </SectionHeading>
        <Can I="repositorios:crear" a="all">
          <CreateSection section={repository} title={t(NEW_REPOSITORY.i18nKey)}><RepositoryForm customers={customerItems} /></CreateSection>
        </Can>
        <ListState query={repositories}><RepositoriesTable repositories={repositories.data?.items ?? []} /></ListState>
        <Pager page={page} pageSize={repositories.data?.pageSize ?? 1} total={repositories.data?.total ?? 0} onPage={setPage} />
      </section>
    </PageLayout>
  );
}

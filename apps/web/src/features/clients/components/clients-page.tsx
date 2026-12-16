import type { CustomerView, RepositoryView } from "@agentlab/contracts/clients";
import type { ScanSnapshotView } from "@agentlab/contracts/scanner";
import { Button } from "@agentlab/ui/components/button";
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { AvatarName } from "../../../shared/components/avatar";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { Can, usePermission } from "../../auth/index";
import { useClientsPage } from "../hooks/use-clients-page";
import { useCustomers, useProducts, useRepositories, useScanRepository } from "../api/clients";
import { CustomerForm } from "./customer-form";
import { ProductForm } from "./product-form";
import { RepositoryForm } from "./repository-form";
import { ROLE_LABELS, SCAN_LABELS } from "./labels";
import { PageLayout } from "../../../shared/components/page-layout";
import { CreateSection, CreateTrigger } from "../../../shared/components/create-section";
import { useCreateSection } from "../../../shared/hooks/use-create-section";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useFormDialog } from "../../../shared/hooks/use-form-dialog";
import { useDebouncedValue } from "../../../shared/hooks/use-debounced-value";
import { EmptyState } from "../../../shared/components/empty-state";
import { FilterBar } from "../../../shared/components/filter-bar";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { ListState } from "../../../shared/components/list-state";

const NEW_CLIENT = { i18nKey: "actions.newClient" } as const;
const NEW_PRODUCT = { i18nKey: "actions.newProduct" } as const;
const NEW_REPOSITORY = { i18nKey: "actions.newRepository" } as const;

function ScanSummary({ snapshot }: { readonly snapshot: ScanSnapshotView }): ReactElement {
  const { t } = useTranslation();
  const key = SCAN_LABELS[snapshot.status].i18nKey;
  return (
    <p role="status" className="whitespace-normal text-[13px]">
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
        <Button type="button" size="sm" variant="outline" disabled={scan.isPending} onClick={() => {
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
      { id: "gitUrl", header: () => t("repos.fields.gitUrl"), meta: { isMain: true }, cell: ({ row }) => <span className="block max-w-[160px] truncate md:max-w-[240px]" title={row.original.gitUrl}>{row.original.gitUrl}</span> },
      { id: "role", header: () => t("repos.fields.role"), meta: { priority: "secondary" }, cell: ({ row }) => t(ROLE_LABELS[row.original.repoRole].i18nKey) },
      { id: "productionBranch", header: () => t("repos.fields.productionBranch"), meta: { priority: "wide" }, cell: ({ row }) => row.original.productionBranch },
      { id: "integrationBranch", header: () => t("repos.fields.integrationBranch"), meta: { priority: "wide" }, cell: ({ row }) => row.original.integrationBranch },
      { id: "scannedFiles", header: () => t("repos.fields.scannedFiles"), meta: { priority: "wide" }, cell: ({ row }) => row.original.lastScannedFileCount ?? t("common.none") },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <RepositoryActions repository={row.original} /> },
    ],
    [t],
  );
}

/** Product count of one client; a failed lookup reads as "none" instead of breaking the row. */
function ProductCount({ customerId }: { readonly customerId: string }): ReactElement {
  const { t } = useTranslation();
  const products = useProducts(customerId);
  return <span className="tabular-nums">{products.data === undefined ? t("common.none") : products.data.total}</span>;
}

/** Opens "Nuevo producto" for one client (spec 022 D-5): the row's "Acciones" button is the trigger focus returns to. */
type OpenProduct = (trigger: HTMLElement | null, customerId: string) => void;

function CustomerActions({ customer, openProduct }: { readonly customer: CustomerView; readonly openProduct: OpenProduct }): ReactElement {
  const { t } = useTranslation();
  const canCreateProduct = usePermission("productos:crear");
  const actions: RowAction[] = canCreateProduct ? [{ id: "new-product", label: t(NEW_PRODUCT.i18nKey), shouldMoveFocus: true, onSelect: (trigger) => { openProduct(trigger, customer.id); } }] : [];
  return <RowActions name={customer.displayName} actions={actions} />;
}

/** Depends on the stable `openProduct` callback only: new column functions would remount the row buttons and lose the focus the dialog hands back. */
function useCustomerColumns(openProduct: OpenProduct): readonly DataColumn<CustomerView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "displayName", header: () => t("clients.fields.displayName"), meta: { isMain: true }, cell: ({ row }) => <AvatarName name={row.original.displayName} className="block max-w-[160px] truncate md:max-w-[320px]" /> },
      { id: "slug", header: () => t("clients.fields.slug"), cell: ({ row }) => <code className="font-mono text-[13px]">{row.original.slug}</code> },
      { id: "products", header: () => t("clients.fields.products"), meta: { priority: "secondary" }, cell: ({ row }) => <ProductCount customerId={row.original.id} /> },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <CustomerActions customer={row.original} openProduct={openProduct} /> },
    ],
    [t, openProduct],
  );
}

const SEARCH_DELAY_MS = 300;

/** Customers list with the server-side `q` search, debounced 300 ms (spec 019 T014); "Nuevo producto" is a per-row action (spec 020 FR-013). */
function CustomersSection({ openProduct }: { readonly openProduct: OpenProduct }): ReactElement {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const listed = useCustomers(1, q);
  const customers: readonly CustomerView[] = listed.data?.items ?? [];
  const columns = useCustomerColumns(openProduct);
  return (
    <PageSection title={t("clients.title")}>
      <ListBlock toolbar={<FilterBar fields={[]} search={{ label: t("clients.search"), value: search, onChange: setSearch }} onChange={() => undefined} onClear={() => { setSearch(""); }} />}>
        <ListState query={listed} isEmpty={customers.length === 0} empty={q === "" ? <EmptyState title={t("clients.emptyTitle")} description={t("clients.empty")} /> : <FilteredEmptyState onClear={() => { setSearch(""); }} />}>
          <DataTable columns={columns} data={customers} rowId={(customer) => customer.id} caption={t("clients.title")} />
        </ListState>
      </ListBlock>
    </PageSection>
  );
}

function RepositoriesTable({ repositories }: { readonly repositories: readonly RepositoryView[] }): ReactElement {
  const { t } = useTranslation();
  const columns = useRepositoryColumns();
  return repositories.length === 0 ? (
    <EmptyState title={t("repos.emptyTitle")} description={t("repos.empty")} />
  ) : (
    <DataTable columns={columns} data={repositories} rowId={(repository) => repository.id} caption={t("repos.title")} />
  );
}

export function ClientsPage(): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useClientsPage();
  const customers = useCustomers();
  const repositories = useRepositories(page);
  const customerItems = customers.data?.items ?? [];
  const customer = useFormDialog("customer");
  const product = useFormDialog("product");
  // Kept after close so the select does not flicker during the exit animation (spec 022 plan 5.4).
  const [productCustomerId, setProductCustomerId] = useState("");
  const { open: openProductDialog } = product;
  // Stable on purpose: the customer columns memoize on it, and a new function would remount the row buttons.
  const openProduct = useCallback<OpenProduct>((trigger, customerId) => {
    setProductCustomerId(customerId);
    openProductDialog(trigger);
  }, [openProductDialog]);
  const repository = useCreateSection("create-repository");
  return (
    <PageLayout icon="folder" title={t("nav.clientsRepos")} description={t("pages.clients.description")} actions={<Can I="clients:crear" a="all"><FormDialogTrigger dialog={customer} isFallback>{t(NEW_CLIENT.i18nKey)}</FormDialogTrigger></Can>}>
      <Can I="clients:crear" a="all">
        <FormDialog dialog={customer} title={t(NEW_CLIENT.i18nKey)} size="sm" entity="customer"><CustomerForm /></FormDialog>
      </Can>
      <Can I="productos:crear" a="all">
        <FormDialog dialog={product} title={t(NEW_PRODUCT.i18nKey)} size="sm" entity="product"><ProductForm customers={customerItems} defaultCustomerId={productCustomerId} /></FormDialog>
      </Can>
      <CustomersSection openProduct={openProduct} />
      <PageSection title={t("repos.title")} actions={<Can I="repositorios:crear" a="all"><CreateTrigger section={repository} label={t(NEW_REPOSITORY.i18nKey)} variant="outline" /></Can>}>
        <Can I="repositorios:crear" a="all">
          <CreateSection section={repository} title={t(NEW_REPOSITORY.i18nKey)} entity="repository"><RepositoryForm customers={customerItems} /></CreateSection>
        </Can>
        <ListBlock>
          <ListState query={repositories}><RepositoriesTable repositories={repositories.data?.items ?? []} /></ListState>
          <Pager page={page} pageSize={repositories.data?.pageSize ?? 1} total={repositories.data?.total ?? 0} onPage={setPage} />
        </ListBlock>
      </PageSection>
    </PageLayout>
  );
}

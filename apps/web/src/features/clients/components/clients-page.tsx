import type { CustomerView, RepositoryView } from "@agentlab/contracts/clients";
import { Button } from "@agentlab/ui/components/button";
import { useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { PageLayout } from "../../../shared/components/page-layout";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { Pager } from "../../../shared/components/pager";
import { FilterBar } from "../../../shared/components/filter-bar";
import { ListState } from "../../../shared/components/list-state";
import { EmptyState } from "../../../shared/components/empty-state";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { AvatarName } from "../../../shared/components/avatar";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { FormDialog } from "../../../shared/components/form-dialog";
import { FormDialogTrigger } from "../../../shared/components/form-dialog-trigger";
import { useDebouncedValue } from "../../../shared/hooks/use-debounced-value";
import type { useFormDialog } from "../../../shared/hooks/use-form-dialog";
import { Can, usePermission } from "../../auth/index";
import { useCustomers, useProducts, useRepositories } from "../api/clients";
import { useClientsDialogs, type OpenMcpConfig, type OpenProduct } from "../hooks/use-clients-dialogs";
import { useClientsPage } from "../hooks/use-clients-page";
import { CustomerForm } from "./customer-form";
import { CustomerMcpConfigForm } from "./customer-mcp-config-form";
import { EditRepositoryForm } from "./edit-repository-form";
import { McpProvisioningDialog } from "./mcp-provisioning-dialog";
import { ROLE_LABELS } from "./labels";
import { ProductForm } from "./product-form";
import { ProductsSection, type RepositoryPrefill } from "./products-section";
import { RepositoryActions, type OpenEditRepo } from "./repository-actions";
import { RepositoryForm } from "./repository-form";

const NEW_CLIENT = { i18nKey: "actions.newClient" } as const;
const NEW_PRODUCT = { i18nKey: "actions.newProduct" } as const;
const NEW_REPOSITORY = { i18nKey: "actions.newRepository" } as const;
const CONFIGURE_MCP = { i18nKey: "clients.actions.configureMcp" } as const;
const SEARCH_DELAY_MS = 300;

function useRepositoryColumns(onEdit: OpenEditRepo): readonly DataColumn<RepositoryView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "gitUrl", header: () => t("repos.fields.gitUrl"), meta: { isMain: true }, cell: ({ row }) => <span className="block max-w-[120px] truncate sm:max-w-[160px] md:max-w-[240px]" title={row.original.gitUrl}>{row.original.gitUrl}</span> },
      { id: "role", header: () => t("repos.fields.role"), meta: { priority: "secondary" }, cell: ({ row }) => t(ROLE_LABELS[row.original.repoRole].i18nKey) },
      {
        id: "secret",
        header: () => t("repos.fields.secret"),
        meta: { priority: "primary" },
        cell: ({ row }) =>
          row.original.secretRefId !== null ? (
            <span className="whitespace-nowrap text-[13px]">{t("repos.secret.assigned")}</span>
          ) : (
            <span className="whitespace-nowrap text-[13px] text-muted-foreground">{t("repos.secret.none")}</span>
          ),
      },
      { id: "productionBranch", header: () => t("repos.fields.productionBranch"), meta: { priority: "wide" }, cell: ({ row }) => row.original.productionBranch },
      { id: "integrationBranch", header: () => t("repos.fields.integrationBranch"), meta: { priority: "wide" }, cell: ({ row }) => row.original.integrationBranch },
      { id: "scannedFiles", header: () => t("repos.fields.scannedFiles"), meta: { priority: "wide" }, cell: ({ row }) => row.original.lastScannedFileCount ?? t("common.none") },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <RepositoryActions repository={row.original} onEdit={onEdit} /> },
    ],
    [t, onEdit],
  );
}

function ProductCount({ customerId }: { readonly customerId: string }): ReactElement {
  const { t } = useTranslation();
  const products = useProducts(customerId);
  return <span className="tabular-nums">{products.data === undefined ? t("common.none") : products.data.total}</span>;
}

function CustomerActions({
  customer,
  openProduct,
  openMcpConfig,
}: {
  readonly customer: CustomerView;
  readonly openProduct: OpenProduct;
  readonly openMcpConfig: OpenMcpConfig;
}): ReactElement {
  const { t } = useTranslation();
  const canCreateProduct = usePermission("productos:crear");
  const canEditClient = usePermission("clients:editar");
  const actions: RowAction[] = [];
  if (canCreateProduct) {
    actions.push({
      id: "new-product",
      label: t(NEW_PRODUCT.i18nKey),
      icon: "package-plus",
      shouldMoveFocus: true,
      onSelect: (trigger) => { openProduct(trigger, customer.id); },
    });
  }
  if (canEditClient) {
    actions.push({
      id: "configure-mcp",
      label: t(CONFIGURE_MCP.i18nKey),
      icon: "pencil",
      shouldMoveFocus: true,
      onSelect: (trigger) => { openMcpConfig(trigger, customer); },
    });
  }
  return <RowActions name={customer.displayName} actions={actions} />;
}

/** Depends on stable callbacks only: new column functions would remount the row buttons and lose focus return. */
function useCustomerColumns(openProduct: OpenProduct, openMcpConfig: OpenMcpConfig): readonly DataColumn<CustomerView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      { id: "displayName", header: () => t("clients.fields.displayName"), meta: { isMain: true }, cell: ({ row }) => <AvatarName name={row.original.displayName} className="block max-w-[160px] truncate md:max-w-[320px]" /> },
      { id: "slug", header: () => t("clients.fields.slug"), cell: ({ row }) => <code className="font-mono text-[13px]">{row.original.slug}</code> },
      {
        id: "mcpConfig",
        header: () => t("clients.fields.mcpConfig"),
        meta: { priority: "secondary" },
        cell: ({ row }) =>
          row.original.mcpGithubOwner === null ? (
            <span className="text-[13px] text-muted-foreground">{t("clients.mcpConfig.status.unconfigured")}</span>
          ) : (
            <code className="block max-w-[180px] truncate font-mono text-[13px]" title={row.original.mcpGithubOwner}>
              {row.original.mcpGithubOwner}
            </code>
          ),
      },
      { id: "products", header: () => t("clients.fields.products"), meta: { priority: "secondary" }, cell: ({ row }) => <ProductCount customerId={row.original.id} /> },
      { id: "actions", header: () => t("common.actions"), cell: ({ row }) => <CustomerActions customer={row.original} openProduct={openProduct} openMcpConfig={openMcpConfig} /> },
    ],
    [t, openProduct, openMcpConfig],
  );
}

/** Customers list with server-side `q` search, debounced 300 ms (spec 019 T014). */
function CustomersSection({
  openProduct,
  openMcpConfig,
}: {
  readonly openProduct: OpenProduct;
  readonly openMcpConfig: OpenMcpConfig;
}): ReactElement {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const listed = useCustomers(1, q);
  const customers: readonly CustomerView[] = listed.data?.items ?? [];
  const columns = useCustomerColumns(openProduct, openMcpConfig);
  return (
    <PageSection title={t("clients.title")}>
      <ListBlock
        toolbar={
          <FilterBar
            fields={[]}
            search={{ label: t("clients.search"), value: search, onChange: setSearch }}
            onChange={() => undefined}
            onClear={() => { setSearch(""); }}
          />
        }
      >
        <ListState
          query={listed}
          isEmpty={customers.length === 0}
          empty={q.length > 0 ? <FilteredEmptyState onClear={() => { setSearch(""); }} /> : <EmptyState title={t("clients.emptyTitle")} description={t("clients.empty")} />}
        >
          <DataTable columns={columns} data={customers} rowId={(customer) => customer.id} caption={t("clients.title")} />
        </ListState>
      </ListBlock>
    </PageSection>
  );
}

function RepositoriesTable({
  repositories,
  onEdit,
}: {
  readonly repositories: readonly RepositoryView[];
  readonly onEdit: OpenEditRepo;
}): ReactElement {
  const { t } = useTranslation();
  const columns = useRepositoryColumns(onEdit);
  return repositories.length === 0 ? (
    <EmptyState title={t("repos.emptyTitle")} description={t("repos.empty")} />
  ) : (
    <DataTable columns={columns} data={repositories} rowId={(repository) => repository.id} caption={t("repos.title")} />
  );
}

function RepositoriesSection({
  customers,
  dialog,
  prefill,
  formKey,
  onOpenBlank,
  onEdit,
}: {
  readonly customers: readonly CustomerView[];
  readonly dialog: ReturnType<typeof useFormDialog>;
  readonly prefill: RepositoryPrefill | undefined;
  readonly formKey: number;
  readonly onOpenBlank: (trigger: HTMLElement | null) => void;
  readonly onEdit: OpenEditRepo;
}): ReactElement {
  const { t } = useTranslation();
  const [page, setPage] = useClientsPage();
  const repositories = useRepositories(page);
  return (
    <PageSection
      title={t("repos.title")}
      actions={
        <Can I="repositorios:crear" a="all">
          <Button type="button" variant="outline" aria-haspopup="dialog" onClick={(event) => { onOpenBlank(event.currentTarget); }}>
            {t(NEW_REPOSITORY.i18nKey)}
          </Button>
        </Can>
      }
    >
      <Can I="repositorios:crear" a="all">
        <FormDialog dialog={dialog} title={t(NEW_REPOSITORY.i18nKey)} size="md" entity="repository">
          <RepositoryForm key={formKey} customers={customers} prefill={prefill} />
        </FormDialog>
      </Can>
      <ListBlock>
        <ListState query={repositories}><RepositoriesTable repositories={repositories.data?.items ?? []} onEdit={onEdit} /></ListState>
        <Pager page={page} pageSize={repositories.data?.pageSize ?? 1} total={repositories.data?.total ?? 0} onPage={setPage} />
      </ListBlock>
    </PageSection>
  );
}

export function ClientsPage(): ReactElement {
  const { t } = useTranslation();
  const customers = useCustomers();
  const customerItems = customers.data?.items ?? [];
  const {
    customer, mcpConfig, product, repository, editRepo, mcpProvisioning,
    productCustomerId, configuringCustomer, repoPrefill, repoFormKey, editingRepo, provisioningProduct,
    openProduct, openMcpConfig, connectRepository, openBlankRepository, openEditRepo, openProvisionMcp, getProvisioningTrigger,
  } = useClientsDialogs();

  return (
    <PageLayout
      icon="folder"
      title={t("nav.clientsRepos")}
      description={t("pages.clients.description")}
      actions={<Can I="clients:crear" a="all"><FormDialogTrigger dialog={customer} isFallback>{t(NEW_CLIENT.i18nKey)}</FormDialogTrigger></Can>}
    >
      <Can I="clients:crear" a="all">
        <FormDialog dialog={customer} title={t(NEW_CLIENT.i18nKey)} size="md" entity="customer"><CustomerForm /></FormDialog>
      </Can>
      <Can I="clients:editar" a="all">
        <FormDialog
          dialog={mcpConfig}
          title={configuringCustomer === null ? t(CONFIGURE_MCP.i18nKey) : t("clients.mcpConfig.title", { name: configuringCustomer.displayName })}
          size="md"
          entity="customerMcpConfig"
        >
          {configuringCustomer === null ? null : <CustomerMcpConfigForm key={configuringCustomer.id} customer={configuringCustomer} />}
        </FormDialog>
      </Can>
      <Can I="productos:crear" a="all">
        <FormDialog dialog={product} title={t(NEW_PRODUCT.i18nKey)} size="sm" entity="product"><ProductForm customers={customerItems} defaultCustomerId={productCustomerId} /></FormDialog>
      </Can>
      <Can I="repositorios:editar" a="all">
        <FormDialog dialog={editRepo} title={t("repos.edit.title")} size="sm" entity="repository">
          {editingRepo === null ? null : <EditRepositoryForm key={editingRepo.id} repository={editingRepo} />}
        </FormDialog>
      </Can>
      <CustomersSection openProduct={openProduct} openMcpConfig={openMcpConfig} />
      <McpProvisioningDialog dialog={mcpProvisioning} product={provisioningProduct} customers={customerItems} onConnectExisting={connectRepository} getTrigger={getProvisioningTrigger} />
      <ProductsSection customers={customerItems} onConnectRepository={connectRepository} onProvisionMcpRepository={openProvisionMcp} />
      <RepositoriesSection
        customers={customerItems}
        dialog={repository}
        prefill={repoPrefill}
        formKey={repoFormKey}
        onOpenBlank={openBlankRepository}
        onEdit={openEditRepo}
      />
    </PageLayout>
  );
}

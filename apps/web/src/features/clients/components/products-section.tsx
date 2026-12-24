import type { CustomerView, ProductRepoSlotView, ProductView, RepoRole } from "@agentlab/contracts/clients";
import { useMemo, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DataTable, type DataColumn } from "../../../shared/components/data-table";
import { EmptyState } from "../../../shared/components/empty-state";
import { FilterBar, type FilterField } from "../../../shared/components/filter-bar";
import { FilteredEmptyState } from "../../../shared/components/filtered-empty-state";
import { ListState } from "../../../shared/components/list-state";
import { ListBlock, PageSection } from "../../../shared/components/page-section";
import { Pager } from "../../../shared/components/pager";
import { RowActions, type RowAction } from "../../../shared/components/row-actions";
import { StatusBadge } from "../../../shared/components/status-badge";
import { usePermission } from "../../auth/index";
import { useProductsPage } from "../api/clients";

export interface RepositoryPrefill {
  readonly customerId: string;
  readonly productId: string;
  readonly repoRole: RepoRole;
  readonly gitUrl?: string | undefined;
}

export type ConnectRepositoryHandler = (prefill: RepositoryPrefill, trigger: HTMLElement | null) => void;
export type ProvisionMcpHandler = (product: ProductView, trigger: HTMLElement | null) => void;

const CONNECTED_KEY = { i18nKey: "products.repoStatus.connected" } as const;
const PENDING_KEY = { i18nKey: "products.repoStatus.pending" } as const;

function PairStatusCell({ slot }: { readonly slot: ProductRepoSlotView }): ReactElement {
  const { t } = useTranslation();
  const label = t(slot.isConnected ? CONNECTED_KEY.i18nKey : PENDING_KEY.i18nKey);
  const title = slot.repository?.gitUrl;
  return (
    <span className="inline-flex items-center gap-2" title={title}>
      <StatusBadge tone={slot.isConnected ? "success" : "pending"} label={label} />
    </span>
  );
}

function ProductRowActions({
  product,
  onConnect,
  onProvision,
}: {
  readonly product: ProductView;
  readonly onConnect: ConnectRepositoryHandler;
  readonly onProvision?: ProvisionMcpHandler | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const canCreateRepo = usePermission("repositorios:crear");
  const canProvisionRepo = usePermission("repositorios:provisionar");
  const actions: RowAction[] = [];
  if (canCreateRepo && !product.productRepo.isConnected) {
    actions.push({
      id: "connect-product-repo",
      label: t("products.actions.connectProductRepo"),
      icon: "link",
      shouldMoveFocus: true,
      onSelect: (trigger) => {
        onConnect({ customerId: product.customerId, productId: product.id, repoRole: "product_app" }, trigger);
      },
    });
  }
  if (canProvisionRepo && !product.mcpRepo.isConnected && onProvision !== undefined) {
    actions.push({
      id: "provision-mcp-repo",
      label: t("mcpProvisioning.actions.create"),
      icon: "package-plus",
      shouldMoveFocus: true,
      onSelect: (trigger) => {
        onProvision(product, trigger);
      },
    });
  }
  if (canCreateRepo && !product.mcpRepo.isConnected) {
    actions.push({
      id: "connect-mcp-repo",
      label: t("products.actions.connectMcpRepo"),
      icon: "git-branch",
      shouldMoveFocus: true,
      onSelect: (trigger) => {
        onConnect({ customerId: product.customerId, productId: product.id, repoRole: "mcp_server" }, trigger);
      },
    });
  }
  return <RowActions name={product.displayName} actions={actions} />;
}

function useProductColumns(onConnect: ConnectRepositoryHandler, onProvision?: ProvisionMcpHandler): readonly DataColumn<ProductView>[] {
  const { t } = useTranslation();
  return useMemo(
    () => [
      {
        id: "product",
        header: () => t("products.fields.product"),
        meta: { isMain: true },
        cell: ({ row }) => (
          <span className="block max-w-[200px] truncate" title={row.original.displayName}>
            {row.original.displayName}
          </span>
        ),
      },
      {
        id: "customer",
        header: () => t("products.fields.customer"),
        meta: { priority: "secondary" },
        cell: ({ row }) => (
          <span className="block max-w-[180px] truncate" title={row.original.customerDisplayName}>
            {row.original.customerDisplayName}
          </span>
        ),
      },
      {
        id: "productRepo",
        header: () => t("products.fields.productRepo"),
        cell: ({ row }) => <PairStatusCell slot={row.original.productRepo} />,
      },
      {
        id: "mcpRepo",
        header: () => t("products.fields.mcpRepo"),
        cell: ({ row }) => <PairStatusCell slot={row.original.mcpRepo} />,
      },
      {
        id: "actions",
        header: () => t("common.actions"),
        cell: ({ row }) => <ProductRowActions product={row.original} onConnect={onConnect} onProvision={onProvision} />,
      },
    ],
    [t, onConnect, onProvision],
  );
}

function ProductsEmpty({ customerId, onClear }: { readonly customerId: string; readonly onClear: () => void }): ReactElement {
  const { t } = useTranslation();
  return customerId === "" ? (
    <EmptyState title={t("products.emptyTitle")} description={t("products.empty")} />
  ) : (
    <FilteredEmptyState onClear={onClear} />
  );
}

/** Dedicated Products & Repository Pairs section (spec 024 FR-007). */
export function ProductsSection({
  customers,
  onConnectRepository,
  onProvisionMcpRepository,
}: {
  readonly customers: readonly CustomerView[];
  readonly onConnectRepository: ConnectRepositoryHandler;
  readonly onProvisionMcpRepository?: ProvisionMcpHandler | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const [customerId, setCustomerId] = useState("");
  const [page, setPage] = useState(1);
  const listed = useProductsPage(page, customerId);
  const products = listed.data?.items ?? [];
  const columns = useProductColumns(onConnectRepository, onProvisionMcpRepository);
  const fields: readonly FilterField[] = useMemo(
    () => [
      {
        id: "customerId",
        label: t("products.filterCustomer"),
        value: customerId,
        options: customers.map((customer) => ({ value: customer.id, label: customer.displayName })),
      },
    ],
    [t, customerId, customers],
  );
  const clear = (): void => {
    setCustomerId("");
    setPage(1);
  };
  const onFilter = (id: string, value: string): void => {
    if (id !== "customerId") return;
    setCustomerId(value);
    setPage(1);
  };
  return (
    <PageSection title={t("products.title")}>
      <ListBlock toolbar={<FilterBar fields={fields} onChange={onFilter} onClear={clear} />}>
        <ListState query={listed} isEmpty={products.length === 0} empty={<ProductsEmpty customerId={customerId} onClear={clear} />}>
          <DataTable columns={columns} data={products} rowId={(product) => product.id} caption={t("products.title")} />
        </ListState>
        <Pager page={page} pageSize={listed.data?.pageSize ?? 1} total={listed.data?.total ?? 0} onPage={setPage} />
      </ListBlock>
    </PageSection>
  );
}
